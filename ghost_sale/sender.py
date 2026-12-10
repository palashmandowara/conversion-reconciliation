"""CRM intake, durable delivery ledger and no-blind-replay reconciliation."""
import csv
import io
import os
import re
from pathlib import Path
from uuid import uuid4
import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from .store import db,record

app=FastAPI(title='Ghost Sale')
DEST=os.getenv('GHOST_RECEIVER','http://127.0.0.1:8777').rstrip('/')
SALE=re.compile(r'[A-Z0-9][A-Z0-9_-]{0,31}',re.ASCII)

def demo_csv():
    rows=['sale_id,amount_cents']
    rows += [f'GS-{i:04d},{2500+i*125}' for i in range(1,101)]
    rows += [f'GS-{i:04d},{2500+i*125}' for i in range(1,16)]
    rows += ['bad space,2500','GS-0201,-500','GS-0202,2.50','GS-0203,','GS-0204,0']
    return '\n'.join(rows)+'\n'

def intake(content,scope=None):
    reader=csv.reader(io.StringIO(content,newline=''),strict=True)
    try:
        if next(reader,None)!=['sale_id','amount_cents']:
            raise ValueError('Expected two CSV columns: sale_id,amount_cents.')
        parsed=[]
        for row in reader:
            if len(parsed)==500:
                raise ValueError('Limit is 500 rows.')
            sale=row[0].strip()[:64] if row else ''
            if len(row)!=2:
                parsed.append((reader.line_num,sale,None,'Expected exactly two fields.'))
                continue
            amt=row[1].strip()
            if not SALE.fullmatch(sale):
                parsed.append((reader.line_num,sale,None,'Use a short non-identifying sale ID.'))
            elif not re.fullmatch('[0-9]{1,9}',amt) or not 0<int(amt)<=100_000_000:
                parsed.append((reader.line_num,sale,None,'Use positive integer cents, up to 100,000,000.'))
            else:
                parsed.append((reader.line_num,sale,int(amt),None))
    except csv.Error as e:
        raise ValueError('Malformed CSV.') from e
    if not parsed:
        raise ValueError('Include at least one data row.')
    groups={}
    for _,key,amt,reason in parsed:
        if reason is None:
            groups.setdefault(key,set()).add(amt)
    clean={}
    problems=[]
    duplicates=0
    for line,key,amt,reason in parsed:
        if reason is None and len(groups[key])>1:
            reason='This sale ID has conflicting amounts; neither version was queued.'
        if reason:
            problems.append((line,key,reason))
        elif key in clean:
            duplicates+=1
        else:
            clean[key]=amt
    batch=uuid4().hex
    with db() as c:
        c.execute('INSERT INTO batches(id,scope,source_rows,duplicates) VALUES(?,?,?,?)',(batch,scope or batch,len(parsed),duplicates))
        c.executemany("INSERT INTO sales(batch,sale,amount_cents,status) VALUES(?,?,?,'ready')",[(batch,k,v) for k,v in clean.items()])
        c.executemany('INSERT INTO problems VALUES(?,?,?,?)',[(batch,*p) for p in problems])
        record(c,batch,None,'import',f'{len(clean)} ready, {duplicates} identical duplicates skipped, {len(problems)} need a fix.')
    return batch

def require(c,batch):
    row=c.execute('SELECT * FROM batches WHERE id=?',(batch,)).fetchone()
    if not row:
        raise HTTPException(404,'Unknown batch.')
    return row

def snapshot(batch):
    with db() as c:
        b=dict(require(c,batch))
        b['events']=[dict(r) for r in c.execute('SELECT * FROM journal WHERE batch=? ORDER BY id DESC LIMIT 30',(batch,))]
        b['sales']=[dict(r) for r in c.execute('SELECT sale,amount_cents,status,receipt FROM sales WHERE batch=? ORDER BY sale',(batch,))]
        b['problems']=[dict(r) for r in c.execute('SELECT line,sale,reason FROM problems WHERE batch=? ORDER BY line',(batch,))]
    b['counts']={s:sum(r['status']==s for r in b['sales']) for s in ('ready','sending','unknown','confirmed','rejected')}
    try:
        with httpx.Client(timeout=.35,trust_env=False) as client:
            r=client.get(f"{DEST}/counts/{b['scope']}")
            r.raise_for_status()
            b['receiver_count']=r.json()['count']
    except (httpx.HTTPError, ValueError, KeyError):
        b['receiver_count']=None
    return b

def settle(batch,key,status,kind,detail,receipt=None):
    with db() as c:
        # Only unresolved attempts may change state; a concurrent, verified receipt cannot be overwritten.
        n=c.execute("UPDATE sales SET status=?,receipt=? WHERE batch=? AND sale=? AND status IN ('sending','unknown')",
                    (status,receipt,batch,key)).rowcount
        if n:
            record(c,batch,key,kind,detail)

def lookup(batch):
    with db() as c:
        scope=require(c,batch)['scope']
        keys=[dict(r) for r in c.execute("SELECT sale,amount_cents FROM sales WHERE batch=? AND status IN ('sending','unknown')",(batch,))]
    with httpx.Client(timeout=.5,trust_env=False) as client:
        for row in keys:
            key=row['sale']
            try:
                r=client.get(f'{DEST}/receipts/{scope}/{key}')
                r.raise_for_status()
                payload=r.json()
                if payload.get('sale')!=key or payload.get('amount_cents')!=row['amount_cents'] or not payload.get('id'):
                    raise ValueError('Receipt mismatch.')
            except (httpx.HTTPError,ValueError,KeyError):
                settle(batch,key,'unknown','hold','No matching receipt was verified. No resend was attempted.')
                continue
            settle(batch,key,'confirmed','reconciled','Matched a durable receipt without resending.',payload['id'])
    return snapshot(batch)

class Delivery(BaseModel):
    lose_response: bool = False
    first_only: bool = False

@app.get('/api/health')
def health():
    return {'local_simulation':True}

@app.get('/api/sample.csv',response_class=PlainTextResponse)
def download():
    return PlainTextResponse(demo_csv(),media_type='text/csv',headers={'Content-Disposition':'attachment; filename=ghost-sale-sample.csv'})

@app.post('/api/demo',status_code=201)
def demo():
    return snapshot(intake(demo_csv()))

@app.post('/api/import',status_code=201)
async def upload(request: Request):
    if request.headers.get('content-type','').split(';')[0].strip().lower()!='text/csv':
        raise HTTPException(415,'Upload as text/csv.')
    data=bytearray()
    async for chunk in request.stream():
        if len(data)+len(chunk)>64_000:
            raise HTTPException(413,'CSV exceeds 64 KB.')
        data.extend(chunk)
    try:
        batch=intake(data.decode('utf-8-sig'),scope='00000000000000000000000000000000')
    except UnicodeDecodeError:
        raise HTTPException(422,'Use UTF-8 CSV.') from None
    except ValueError as e:
        raise HTTPException(422,str(e)) from None
    return snapshot(batch)

@app.get('/api/batches/{batch}')
def inspect(batch: str):
    return snapshot(batch)

@app.post('/api/batches/{batch}/send')
def send(batch: str,options: Delivery):
    with db() as c:
        scope=require(c,batch)['scope']
        rows=[dict(r) for r in c.execute("SELECT sale,amount_cents FROM sales WHERE batch=? AND status='ready' ORDER BY sale",(batch,))]
    if options.first_only:
        rows=rows[:1]
    injected=False
    with httpx.Client(timeout=.6,trust_env=False) as client:
        for row in rows:
            key=row['sale']
            with db() as c:
                c.execute('BEGIN IMMEDIATE')
                current=c.execute('SELECT status FROM sales WHERE batch=? AND sale=?',(batch,key)).fetchone()
                if not current or current['status']!='ready':
                    continue
                # A re-import is not permission to send the same sale again. Scope
                # and check prior attempts in the same transaction as this claim.
                previous=c.execute('''SELECT s.amount_cents,s.status,s.receipt
                    FROM sales s JOIN batches b ON b.id=s.batch
                    WHERE b.scope=? AND s.sale=? AND s.batch<>?
                      AND s.status IN ('sending','unknown','confirmed')
                    ORDER BY CASE s.status WHEN 'confirmed' THEN 0 ELSE 1 END,
                             b.created,b.id LIMIT 1''',(scope,key,batch)).fetchone()
                if previous:
                    if previous['amount_cents']!=row['amount_cents']:
                        state,receipt,kind,detail='rejected',None,'rejected','A prior attempt used a different amount; no request sent.'
                    elif previous['status']=='confirmed':
                        state,receipt,kind,detail='confirmed',previous['receipt'],'reused','Reused a verified receipt from an earlier import; no request sent.'
                    else:
                        state,receipt,kind,detail='unknown',None,'hold','This sale is unresolved in an earlier import. No request sent.'
                    c.execute('UPDATE sales SET status=?,receipt=? WHERE batch=? AND sale=?',
                              (state,receipt,batch,key))
                    record(c,batch,key,kind,detail)
                    continue
                c.execute("UPDATE sales SET status='sending' WHERE batch=? AND sale=?",(batch,key))
                record(c,batch,key,'sending','Committed the send attempt before calling the destination.')
            broken=options.lose_response and not injected
            injected=injected or broken
            try:
                r=client.post(f'{DEST}/receipts',json={'batch':scope,**row,'lose_response':broken})
                if r.status_code in (409,422):
                    settle(batch,key,'rejected','rejected','Destination rejected the sale. Review the source record.')
                    continue
                r.raise_for_status()
                receipt=r.json()
                rid=receipt['id']
                if receipt.get('sale')!=key or receipt.get('amount_cents')!=row['amount_cents'] or not rid:
                    raise ValueError('Unverified receipt.')
            except (httpx.HTTPError,ValueError,KeyError):
                settle(batch,key,'unknown','hold','No acknowledged response. Held for reconciliation, not automatic retry.')
                # Pause the queue rather than turn a destination outage into 500 ambiguous sends.
                break
            settle(batch,key,'confirmed','confirmed','Destination returned a receipt.',rid)
    return snapshot(batch)

@app.post('/api/batches/{batch}/reconcile')
def reconcile(batch: str):
    return lookup(batch)

UI=Path(__file__).resolve().parent.parent/'frontend'/'dist'
if UI.is_dir():
    app.mount('/',StaticFiles(directory=UI,html=True),name='ui')
