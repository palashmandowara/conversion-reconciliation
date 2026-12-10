const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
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
  await p.goto(root);await p.getByRole('heading',{name:'Ghost Sale'}).waitFor();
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
  console.log('Browser verified: 120-row import, timeout, reload, verification, 100 total, mobile and CSV.');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exit(1);});
