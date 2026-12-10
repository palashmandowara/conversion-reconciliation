const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try {
  const p=await b.newPage({viewport:{width:1100,height:1060}});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  const root=process.env.BASE_URL||'http://127.0.0.1:8000';
  const metric=(name)=>p.locator('dl.stats > div').filter({has:p.getByText(name,{exact:true})}).locator('dd').innerText();
  const capture=async(name)=>{
   if(process.env.SHOTS) await p.screenshot({path:path.join(process.env.SHOTS,name+'.png'), fullPage:false});
  };
  await p.goto(root);await p.getByRole('heading',{name:'Conversion Reconciliation'}).waitFor();
  await p.getByRole('button',{name:'Load sample batch'}).click();
  await p.getByRole('heading',{name:'Batch ledger'}).waitFor();
  assert.equal(await metric('Source rows'),'120');
  assert.equal(await metric('Duplicates skipped'),'15');
  assert.equal(await metric('Rows to fix'),'5');
  await capture('01-import');
  await p.getByRole('button',{name:'Simulate lost response'}).click();
  await p.getByText(/No acknowledged response/).first().waitFor();
  assert.equal(await metric('Sender confirmed'),'0');
  assert.equal(await metric('Destination counted'),'1');
  await capture('02-uncertain');
  await p.reload();await p.getByText(/No acknowledged response/).first().waitFor();
  await p.getByRole('button',{name:'Reconcile receipts'}).click();
  await p.getByText(/Matched a durable receipt/).first().waitFor();
  assert.equal(await metric('Sender confirmed'),'1');
  assert.equal(await metric('Destination counted'),'1');
  await capture('03-reconciled');
  await p.getByRole('button',{name:'Send remaining ready sales'}).click();
  await p.getByText('Send attempt finished. Held sales were not replayed.').waitFor();
  assert.equal(await metric('Destination counted'),'100');
  assert.equal(await metric('Sender confirmed'),'100');
  await p.getByRole('button',{name:'Load sample batch'}).click();
  await p.getByText('Synthetic CRM export imported.').waitFor();
  await p.getByText('Try the case with no receipt',{exact:true}).click();
  await p.getByRole('button',{name:'Simulate missing receipt'}).click();
  await p.getByRole('heading',{name:'Review workbench'}).waitFor();
  assert.equal(await metric('Destination counted'),'0');
  await p.getByLabel('Reason for review').fill('No receipt after the simulated outage.');
  await p.getByRole('button',{name:'Save review'}).click();
  await p.getByText('Held for review',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Recheck GS-0001'}).click();
  await p.getByText('Receipt rechecked. No delivery was attempted.').waitFor();
  assert.equal(await metric('Destination counted'),'0');
  const reportPath=await p.getByRole('link',{name:'Download evidence for GS-0001'}).getAttribute('href');
  const report=await p.request.get(root+reportPath);
  assert.match(report.headers()['content-disposition'],/attachment/);
  const evidence=await report.json();
  assert.equal(evidence.sale.status,'unknown');
  if(process.env.SHOTS){
    await fs.writeFile(path.join(process.env.SHOTS,'evidence-example.json'),JSON.stringify(evidence,null,2)+'\n');
    await p.getByRole('heading',{name:'Review workbench'}).scrollIntoViewIfNeeded();
    await capture('04-manual-review');
  }
  await p.setViewportSize({width:390,height:844});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.getByText('Use a fictional CSV instead',{exact:true}).click();
  await p.getByLabel('CSV file').setInputFiles({
   name:'check.csv', mimeType:'text/csv', buffer:Buffer.from('sale_id,amount_cents\nQA-1,50\nQA-1,50\n')
  });
  await p.getByRole('button',{name:'Validate CSV'}).click();
  await p.getByText('CSV imported.').waitFor();
  assert.equal(await metric('Duplicates skipped'),'1');
  assert.deepEqual(errors,[]);
  console.log('Browser verified: 120-row import, timeout, reload, verification, 100 total, manual review, evidence export, mobile and CSV.');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exit(1);});
