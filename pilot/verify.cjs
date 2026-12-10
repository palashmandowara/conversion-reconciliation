'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('../frontend/node_modules/playwright');
const fixture=(text,name='test.csv')=>({name,mimeType:'text/csv',buffer:Buffer.from(text)});
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try {
    const ctx=await browser.newContext({offline:true,viewport:{width:390,height:830}}), p=await ctx.newPage(), other=await ctx.newPage();
    const outbound=[], errors=[];
    ctx.on('request',r=>{if(!r.url().startsWith('file:')&&!r.url().startsWith('blob:'))outbound.push(r.url());});
    p.on('pageerror',e=>errors.push(e.message));
    const workbench=pathToFileURL(path.join(__dirname,'workbench.html')).href;
    await p.goto(workbench);await other.goto(workbench);
    const catalog=(await p.title()).startsWith('Product Feed Diagnostics');
    const metric=async name=>Number(await p.locator('dl.metrics div').filter({
      has:p.getByText(name,{exact:true})}).locator('dd').innerText());
    const download=async(label)=>{
      const [d]=await Promise.all([p.waitForEvent('download'),p.getByRole('button',{name:label}).click()]);
      assert.equal(await d.failure(),null);
      return fs.readFile(await d.path(),'utf8');
    };
    const run=()=>p.getByRole('button',{name:catalog?'Analyze incident':'Reconcile exports'}).click();
    const set=(id,value,name)=>p.locator('#'+id).setInputFiles(value===null?[]:fixture(value,name));
    await p.getByRole('button',{name:'Try sample data'}).click();
    await p.getByRole('heading',{name:'Sample results'}).waitFor();
    assert.match(await download('Download client report'),/Sample report/);
    assert.equal(await other.getByRole('button',{name:'Download client report'}).count(),0);
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(catalog){
      assert.equal(await metric('Patch candidates'),3);
      assert.equal(await metric('Issues needing review'),2);
      const prior='\uFEFFItem ID\tTitle\tPrice\tAvailability\nAb-1\t"<b>Lamp</b>"\t0012.0 USD\tin stock\nAb-2\tBulb\t3 USD\tin_stock\n';
      const current='id,title,price,availability\nAb-1,,12.0 USD,in_stock\nAb-2,"=Lamp, indoor",3 USD,in_stock\n';
      const flags='\uFEFFProduct ID;Issue Title\r\nAb-1;Missing value [title]\r\nAb-1;Missing value [title]\r\nAB-1;Missing value [title]\r\n;Account review\r\n';
      await set('previous',prior);await set('current',current);await set('issues',flags);
      await run();assert.equal(await metric('Patch candidates'),0);
      await set('storefront',prior);assert.equal(await p.getByRole('button',{name:'Download evidence JSON'}).count(),0);
      await run();assert.equal(await metric('Patch candidates'),1);assert.equal(await metric('Issues needing review'),2);
      const out=JSON.parse(await download('Download evidence JSON'));
      assert.equal(out.mode,'user_supplied');
      assert.deepEqual(out.patches,[{id:'Ab-1',field:'title',before:'',after:'<b>Lamp</b>'}]);
      assert.equal(out.duplicate_issue_rows_removed,1);
      assert.equal(out.changes.length,2);assert.equal(await p.locator('td b').count(),0);
      const spreadsheet=await download('Download review CSV');assert(spreadsheet.includes("'=Lamp, indoor"));
      await set('current',current+'Ab-1,Duplicate,3 USD,in_stock\n');await run();
      await p.getByText(/duplicate ID/).waitFor();
      assert.match(await p.getByRole('status').innerText(),/duplicate ID/);
    }else{
      assert.equal(await metric('Closed deals in CRM'),7);assert.equal(await metric('Known processed records'),3);
      const deals='deal_id,ignored_personal_column\nD1,private-placeholder\nD2,x\nD3,x\nD4,x\nD5,x\nD6,x\n';
      const sends='deal_id,attempt_id,request_id\nD1,a1,r1\nD2,a2,r1\nD3,a3,\nD4,a4,r2\nD4,a5,r3\nD6,a6,r4\n';
      const diag='request_id,status,received_count,processed_count\n"r1",PARTIAL_SUCCESS,2,1\nr2,FAILED,1,0\nr3,SUCCESS,2,2\nr5,SUCCESS,1,1\n';
      await set('crm',deals);await set('submissions',sends);await set('diagnostics',diag);await run();
      assert.equal(await metric('Known processed records'),1);
      const raw=await download('Download evidence JSON');assert(!raw.includes('private-placeholder'));
      const out=JSON.parse(raw);
      assert.deepEqual(out.deals.map(x=>x.status),['partial','partial','missing_request_id','multiple','not_submitted','missing_diagnostic']);
      assert.deepEqual(out.batches.map(x=>x.status),['partial','failed','inconsistent','missing_diagnostic','outside_submission_log']);
      assert.match(await download('Download review CSV'),/inconsistent/);
      const googleRow=(id,state,count,accountId='111')=>({requestId:id,response:{requestStatusPerDestination:[
        {destination:{operatingAccount:{accountType:'GOOGLE_ADS',accountId},productDestinationId:'222'},
         requestStatus:state,eventsIngestionStatus:{recordCount:count}}]}});
      const good=[googleRow('r1','PARTIAL_SUCCESS','2'),googleRow('r2','SUCCESS','1')];
      await set('diagnostics',JSON.stringify(good),'data-manager.json');await run();
      await p.getByRole('heading',{name:'Reconciliation report'}).waitFor();
      assert.equal(await metric('Known processed records'),1);
      const imported=JSON.parse(await download('Download evidence JSON'));
      assert.equal(imported.diagnostics_format,'google_ads_saved_response');
      assert.equal(imported.batches[0].received_count,2);
      assert.equal(imported.batches[0].processed_count,null);
      assert.equal(imported.batches[0].status,'partial');
      await set('diagnostics',JSON.stringify([...good,googleRow('r3','SUCCESS','1','333')]),'data-manager.json');await run();
      await p.getByText(/account or conversion action differs/).waitFor();
      await set('diagnostics',diag+'r1,SUCCESS,2,2\n');await run();
      await p.getByText(/duplicate ID/).waitFor();
      assert.match(await p.getByRole('status').innerText(),/duplicate ID/);
    }
    assert.equal(await p.getByRole('button',{name:'Download evidence JSON'}).count(),0);
    await p.getByRole('button',{name:'Clear session'}).click();
    assert.deepEqual(await p.locator('input[type=file]').evaluateAll(xs=>xs.map(x=>x.files.length)),catalog?[0,0,0,0]:[0,0,0]);
    assert.equal(await p.evaluate(()=>localStorage.length),0);
    assert.equal(await p.evaluate(()=>sessionStorage.length),0);
    assert.deepEqual(outbound,[]);assert.deepEqual(errors,[]);
    console.log((catalog?'Product Feed Diagnostics':'Conversion Reconciliation')+': browser verified offline; sample and files, evidence downloads, error paths, sensitive data minimization, independent tabs, clear, and mobile passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
