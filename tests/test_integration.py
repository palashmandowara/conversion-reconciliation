import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import httpx

def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]

class Integration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.a,cls.b=port(),port()
        while cls.b==cls.a:
            cls.b=port()
        cls.env={**os.environ,'RECONCILIATION_DATA':cls.tmp.name,'RECONCILIATION_RECEIVER':f'http://127.0.0.1:{cls.b}'}
        cls.client=httpx.Client(timeout=15,trust_env=False,base_url=f'http://127.0.0.1:{cls.a}')
        cls.addClassCleanup(cls.client.close)
        cls.sink=httpx.Client(timeout=15,trust_env=False,base_url=f'http://127.0.0.1:{cls.b}')
        cls.addClassCleanup(cls.sink.close)
        cls.receiver=cls.start('receiver',cls.b,cls.sink,'/health')
        cls.sender=cls.start('sender',cls.a,cls.client,'/api/health')

    @classmethod
    def start(cls,module,p,client,health):
        proc=subprocess.Popen([sys.executable,'-m','uvicorn',f'conversion_reconciliation.{module}:app','--port',str(p)],
            env=cls.env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        cls.addClassCleanup(cls.stop,proc)
        for _ in range(80):
            if proc.poll() is not None:
                raise RuntimeError(f'{module} failed to start.')
            try:
                if client.get(health,timeout=.2).status_code==200:
                    return proc
            except httpx.HTTPError:
                pass
            time.sleep(.05)
        raise RuntimeError(f'{module} health check timed out.')

    @staticmethod
    def stop(p):
        if p.poll() is None:
            p.terminate()
            try: p.wait(timeout=4)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(timeout=4)

    def create(self):
        r=self.client.post('/api/demo')
        self.assertEqual(r.status_code,201)
        return r.json()

    def send(self,batch,**opts):
        r=self.client.post(f'/api/batches/{batch}/send',json=opts)
        self.assertEqual(r.status_code,200)
        return r.json()

    def reconcile(self,batch):
        r=self.client.post(f'/api/batches/{batch}/reconcile')
        self.assertEqual(r.status_code,200)
        return r.json()

    def upload(self,csv):
        return self.client.post('/api/import',content=csv,headers={'Content-Type':'text/csv'})

    def test_sample_totals(self):
        d=self.create()
        self.assertEqual((d['source_rows'],len(d['sales']),d['duplicates'],len(d['problems'])),(120,100,15,5))
        self.assertEqual(d['receiver_count'],0)

    def test_lost_response_sender_restart_and_no_double_count(self):
        batch=self.create()['id']
        d=self.send(batch,lose_response=True,first_only=True)
        self.assertEqual((d['counts']['confirmed'],d['counts']['unknown'],d['receiver_count']),(0,1,1))
        old=self.sink.get(f'/receipts/{batch}/GS-0001').json()['id']
        self.stop(type(self).sender)
        type(self).sender=self.start('sender',self.a,self.client,'/api/health')
        d=self.client.get(f'/api/batches/{batch}').json()
        self.assertEqual(d['sales'][0]['status'],'unknown')
        d=self.reconcile(batch)
        self.assertEqual((d['counts']['confirmed'],d['receiver_count']),(1,1))
        self.assertEqual(d['sales'][0]['receipt'],old)
        d=self.send(batch)
        self.assertEqual((d['counts']['confirmed'],d['receiver_count']),(100,100))
        self.assertEqual(self.send(batch)['receiver_count'],100)
        with sqlite3.connect(Path(self.tmp.name)/'sender.sqlite3') as db:
            sends=db.execute("SELECT count(*) FROM journal WHERE batch=? AND sale='GS-0001' AND kind='sending'",(batch,)).fetchone()[0]
        self.assertEqual(sends,1)

    def test_missing_receipt_stays_held(self):
        batch=self.create()['id']
        with sqlite3.connect(Path(self.tmp.name)/'sender.sqlite3') as db:
            db.execute("UPDATE sales SET status='sending' WHERE batch=? AND sale='GS-0001'",(batch,))
        d=self.reconcile(batch)
        self.assertEqual(d['sales'][0]['status'],'unknown')
        self.assertEqual(d['receiver_count'],0)
        d=self.send(batch,first_only=True)
        self.assertEqual(d['sales'][0]['status'],'unknown')
        self.assertEqual(d['receiver_count'],1)
        self.assertEqual(self.sink.get(f'/receipts/{batch}/GS-0001').status_code,404)

    def test_receiver_dedupe_and_conflicting_payload(self):
        batch=self.create()['id']
        payload={'batch':batch,'sale':'EX-1','amount_cents':1000}
        a=self.sink.post('/receipts',json=payload)
        b=self.sink.post('/receipts',json=payload)
        self.assertEqual(a.json()['id'],b.json()['id'])
        self.assertEqual(self.sink.post('/receipts',json={**payload,'amount_cents':1001}).status_code,409)
        self.assertEqual(self.sink.get(f'/counts/{batch}').json()['count'],1)

    def test_upload_same_sale_across_batches(self):
        csv='sale_id,amount_cents\nCUSTOM-1,500\n'
        d=self.upload(csv).json()
        a=self.send(d['id'])
        d=self.upload(csv).json()
        b=self.send(d['id'])
        self.assertEqual(a['sales'][0]['receipt'],b['sales'][0]['receipt'])
        self.assertEqual(b['receiver_count'],a['receiver_count'])
        different=self.upload(csv.replace('500','999')).json()
        self.assertEqual(self.send(different['id'])['counts']['rejected'],1)

    def test_reimport_during_unknown_does_not_send_again(self):
        csv='sale_id,amount_cents\nUNCERTAIN-REIMPORT,1750\n'
        first=self.upload(csv).json()
        initial=self.send(first['id'],lose_response=True,first_only=True)
        self.assertEqual(initial['counts']['unknown'],1)
        second=self.upload(csv).json()
        reimport=self.send(second['id'])
        self.assertEqual(reimport['counts']['unknown'],1)
        self.assertEqual(reimport['receiver_count'],initial['receiver_count'])
        self.assertNotIn('sending',[e['kind'] for e in reimport['events']])
        confirmed=self.reconcile(second['id'])
        self.assertEqual(confirmed['counts']['confirmed'],1)
        self.assertEqual(confirmed['receiver_count'],initial['receiver_count'])
        self.assertEqual(self.reconcile(first['id'])['sales'][0]['receipt'],confirmed['sales'][0]['receipt'])

    def test_conflicting_csv_duplicates_are_not_chosen(self):
        d=self.upload('sale_id,amount_cents\nD-1,5\nD-1,7\n').json()
        self.assertEqual(d['sales'],[])
        self.assertEqual(len(d['problems']),2)

    def test_invalid_uploads(self):
        for payload,code in [('nope',422),('x'*64001,413),(b'\xff\xfe',422)]:
            self.assertEqual(self.upload(payload).status_code,code)
        self.assertEqual(self.client.post('/api/import',json={}).status_code,415)

    def test_missing_receipt_review_and_evidence_never_send(self):
        self.client.post('/api/demo')
        batch=self.create()['id']
        sale='GS-0001'
        path=f'/api/batches/{batch}/sales/{sale}'
        held=self.send(batch,unavailable_before_receipt=True,first_only=True)
        self.assertEqual((held['receiver_count'],held['counts']['unknown']),(0,1))
        review=self.client.post(path+'/review',json={'reason':'Missing receipt after simulated outage'})
        self.assertEqual(review.status_code,200)
        self.assertEqual(review.json()['reviews'][0]['status'],'unknown')
        again=self.client.post(path+'/review',json={'reason':'Missing receipt after simulated outage'})
        self.assertEqual(again.status_code,200)
        self.assertEqual(self.client.post(path+'/review',json={'reason':'Replace the audit decision now'}).status_code,409)
        recheck=self.client.post(path+'/recheck').json()
        self.assertEqual(recheck['receiver_count'],0)
        report=self.client.get(path+'/evidence')
        self.assertIn('attachment',report.headers['Content-Disposition'])
        payload=report.json()
        self.assertTrue(payload['synthetic_only'])
        self.assertEqual(payload['sale']['status'],'unknown')
        self.assertEqual([e['kind'] for e in payload['history']],['sending','hold','review','hold'])
        self.assertIsNone(payload['sale']['receipt'])

    def test_mismatched_receipt_does_not_resolve_review(self):
        batch=self.create()['id']
        sale='GS-0001'
        path=f'/api/batches/{batch}/sales/{sale}'
        self.send(batch,unavailable_before_receipt=True,first_only=True)
        self.client.post(path+'/review',json={'reason':'Check the original sale amount'}).raise_for_status()
        self.sink.post('/receipts',json={'batch':batch,'sale':sale,'amount_cents':1000}).raise_for_status()
        result=self.client.post(path+'/recheck').json()
        self.assertEqual(result['sales'][0]['status'],'unknown')
        self.assertEqual(result['reviews'][0]['status'],'unknown')

    def test_verified_receipt_resolves_review_without_replay(self):
        batch=self.create()['id']
        sale='GS-0001'
        path=f'/api/batches/{batch}/sales/{sale}'
        self.send(batch,lose_response=True,first_only=True)
        self.client.post(path+'/review',json={'reason':'Verify before doing anything else'}).raise_for_status()
        final=self.client.post(path+'/recheck').json()
        self.assertEqual(final['reviews'][0]['status'],'confirmed')
        self.assertEqual(final['receiver_count'],1)
        payload=self.client.get(path+'/evidence').json()
        self.assertEqual([e['kind'] for e in payload['history']],['sending','hold','review','reconciled'])
        self.assertNotEqual(payload['sale']['receipt'],None)

    def test_unknown_batch(self):
        self.assertEqual(self.client.get('/api/batches/something').status_code,404)

    def test_destination_bound_idempotency_scope(self):
        a,b=self.create(),self.create()
        a,b=self.send(a['id'],first_only=True),self.send(b['id'],first_only=True)
        self.assertNotEqual(a['sales'][0]['receipt'],b['sales'][0]['receipt'])
        self.assertEqual((a['receiver_count'],b['receiver_count']),(1,1))

if __name__=='__main__':
    unittest.main()
