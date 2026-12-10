import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';

const labels={ready:'Ready',sending:'Sending',unknown:'Needs verification',confirmed:'Confirmed',rejected:'Rejected'};
const cash=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const STORAGE='conversion-reconciliation-batch';
function App(){
 const [batch,setBatch]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[filter,setFilter]=useState('all'),[csv,setCsv]=useState(null),[page,setPage]=useState(0),[message,setMessage]=useState(''),[notes,setNotes]=useState({});
 async function fetchBatch(url,options={},notice=''){
  setBusy(true);setError('');setMessage('');
  try{
   const response=await fetch(url,options);
   const payload=await response.json();
   if(!response.ok) throw Error(typeof payload.detail==='string'?payload.detail:'Request failed.');
   setBatch(payload);localStorage.setItem(STORAGE,payload.id);setMessage(notice);
   return payload;
  }catch(e){setError(e.message||'Request failed.');}
  finally{setBusy(false);}
 }
 useEffect(()=>{const id=localStorage.getItem(STORAGE);if(id)fetchBatch('/api/batches/'+encodeURIComponent(id));},[]);
 function action(suffix,body,notice){
   return fetchBatch('/api/batches/'+batch.id+'/'+suffix,{method:'POST',...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})},notice)
 }
 function demo(){
   setFilter('all');setPage(0);setNotes({});
   return fetchBatch('/api/demo',{method:'POST'},'Synthetic CRM export imported.');
 }
 const rows=batch?.sales.filter(r=>filter==='all'||r.status===filter)||[];
 const curPage=Math.min(page,Math.max(0,Math.ceil(rows.length/15)-1));
 const inFlight=batch?(batch.counts.unknown+batch.counts.sending):0;
 const subject=batch?.sales[0];
 const reviewRows=batch?.sales.filter(r=>r.status==='unknown'||batch.reviews.some(v=>v.sale===r.sale))||[];
 const openReviews=batch?.reviews.filter(v=>v.status==='unknown').length||0;
 function saleAction(sale,kind,body,notice) {
   return action('sales/'+encodeURIComponent(sale)+'/'+kind,body,notice);
 }
 return <main>
  <header className="hero"><p className="kicker">RELIABILITY LAB <span>·</span> SYNTHETIC DATA</p><h1>Conversion Reconciliation</h1><p>When a conversion API stops answering, find out what landed before you send anything twice.</p></header>
  <section className="box" aria-labelledby="demo-title"><h2 id="demo-title">Run the lost-response demo</h2>
    <div className="steps">
      <div><span>01 · INTAKE</span><h3>Load the CRM export</h3><p>100 valid sales, 15 identical duplicates, and 5 rows that need a fix.</p><button onClick={demo} disabled={busy}>Load sample batch</button></div>
      <div><span>02 · INTERRUPT</span><h3>Lose the acknowledgment</h3><p>Send one sale. The destination commits it, but the sender times out.</p><button onClick={()=>action('send',{lose_response:true,first_only:true},'Check the sender state against the simulated destination count.')} disabled={busy||!batch?.counts.ready||inFlight>0||batch?.counts.confirmed>0}>Simulate lost response</button></div>
      <div><span>03 · RECOVER</span><h3>Verify before resending</h3><p>Look up the durable receipt. If it cannot be verified, leave the sale on hold.</p><button onClick={()=>action('reconcile',null,'Receipt lookup completed. No delivery replay was attempted.')} disabled={busy||!inFlight}>Reconcile receipts</button></div>
    </div>
    <details><summary>Try the case with no receipt</summary><p>Start a fresh sample batch, then simulate an outage before the destination writes a receipt. The sender must hold the outcome instead of assuming it failed.</p><button disabled={busy||!batch?.counts.ready||inFlight>0||batch?.counts.confirmed>0} onClick={()=>action('send',{unavailable_before_receipt:true,first_only:true},'No receipt was acknowledged. Review the held sale.')}>Simulate missing receipt</button></details>
    <details><summary>Use a fictional CSV instead</summary><form onSubmit={e=>{e.preventDefault();if(!csv)return;if(csv.size>64000){setError('Use a CSV under 64 KB.');return;}setPage(0);setFilter('all');fetchBatch('/api/import',{method:'POST',headers:{'Content-Type':'text/csv'},body:csv},'CSV imported.');}}><p>Use non-identifying sale IDs and positive integer cents. <a href="/api/sample.csv">Download sample format</a>. Do not upload real customer data.</p><label>CSV file <input type="file" accept=".csv,text/csv" onChange={e=>setCsv(e.target.files[0]||null)}/></label> <button type="submit" disabled={busy||!csv}>Validate CSV</button></form></details>
  </section>
  {busy&&<p role="status">Working…</p>}{error&&<p role="alert" className="warning">{error}</p>}{message&&!busy&&<p role="status" className="notice">{message}</p>}
  {batch&&<>
   <section className="box" aria-labelledby="status-title"><div className="row"><h2 id="status-title">Batch ledger</h2><button className="plain" disabled={busy} onClick={()=>fetchBatch('/api/batches/'+batch.id)}>Refresh status</button></div>
    {subject&&<p className="callout">First sale <strong>{subject.sale}</strong>: {labels[subject.status]}. {subject.receipt&&<>Receipt <code>{subject.receipt}</code>.</>}</p>}
    <dl className="stats">{[['Source rows',batch.source_rows],['Valid unique',batch.sales.length],['Duplicates skipped',batch.duplicates],['Rows to fix',batch.problems.length],['Sender confirmed',batch.counts.confirmed],['Destination counted',batch.receiver_count??'Unavailable']].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {inFlight>0&&<p className="warning">{inFlight} sale{inFlight===1?'':'s'} on hold. Sending the remaining ready rows will not replay held sales.</p>}
    <button disabled={busy||!batch.counts.ready} onClick={()=>action('send',{lose_response:false,first_only:false},'Send attempt finished. Held sales were not replayed.')}>Send remaining ready sales</button>
   </section>
   {!!reviewRows.length&&<section className="box" aria-labelledby="review-title">
     <div className="row"><h2 id="review-title">Review workbench</h2><strong>{openReviews} queued</strong></div>
     <p>Keep an unresolved sale off the send queue. Only an exact destination receipt can confirm it.</p>
     {reviewRows.map(r=>{
       const saved=batch.reviews.find(v=>v.sale===r.sale), key=r.sale, formId='reason-'+key;
       return <article className="review" key={key}>
         <h3>{key} <span>{r.status==='confirmed'?'Receipt verified':saved?'Held for review':'Outcome unknown'}</span></h3>
         {saved&&<p><strong>Recorded reason:</strong> {saved.reason}</p>}
         {r.status==='unknown'&&!saved&&<form onSubmit={e=>{e.preventDefault();saleAction(key,'review',{reason:(notes[key]||'').trim()},'Review saved. No delivery was attempted.');}}>
           <label htmlFor={formId}>Reason for review</label><input id={formId} type="text" minLength="12" maxLength="240" placeholder="e.g., Receipt missing after outage" value={notes[key]||''} onChange={e=>setNotes(n=>({...n,[key]:e.target.value}))}/>
           <button disabled={busy||(notes[key]||'').trim().length<12} type="submit">Save review</button>
         </form>}
         <div className="review-actions">
          {r.status==='unknown'&&<button className="plain" disabled={busy} onClick={()=>saleAction(key,'recheck',null,'Receipt rechecked. No delivery was attempted.')}>Recheck {key}</button>}
          <a href={'/api/batches/'+batch.id+'/sales/'+encodeURIComponent(key)+'/evidence'}>Download evidence for {key}</a>
         </div>
       </article>
     })}
   </section>}
   <section className="box" aria-labelledby="journal"><h2 id="journal">Delivery journal</h2><ol className="journal">{batch.events.slice(0,8).map(e=><li key={e.id}><strong>{e.sale||'Batch'}</strong> {e.detail}</li>)}</ol></section>
   <section className="box" aria-labelledby="results"><div className="row"><h2 id="results">Sale results</h2><label>Show <select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="all">All sales</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
    <div className="table" role="region" aria-label="Sale results table" tabIndex="0"><table><thead><tr><th scope="col">Sale ID</th><th scope="col">Amount</th><th scope="col">State</th><th scope="col">Receipt</th></tr></thead><tbody>{rows.slice(curPage*15,(curPage+1)*15).map(r=><tr key={r.sale}><th scope="row">{r.sale}</th><td>{cash.format(r.amount_cents/100)}</td><td>{labels[r.status]}</td><td>{r.receipt||'—'}</td></tr>)}</tbody></table>{!rows.length&&<p>No sales in this view.</p>}</div>
    {rows.length>15&&<div className="pagination"><button className="plain" disabled={!curPage} onClick={()=>setPage(curPage-1)}>Previous</button><span>{curPage*15+1}–{Math.min((curPage+1)*15,rows.length)} of {rows.length}</span><button className="plain" disabled={(curPage+1)*15>=rows.length} onClick={()=>setPage(curPage+1)}>Next</button></div>}
   </section>
   {!!batch.problems.length&&<section className="box"><h2>Rows to fix</h2><details><summary>Show {batch.problems.length} corrections</summary><ul>{batch.problems.map(r=><li key={r.line}>Line {r.line} ({r.sale||'blank'}): {r.reason}</li>)}</ul></details></section>}
  </>}
  <footer>Independent portfolio prototype. No Google Ads or other live advertising services are connected. Keep the app local.</footer>
 </main>
}
createRoot(document.getElementById('root')).render(<App/>);
