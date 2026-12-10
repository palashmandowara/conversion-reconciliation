const GAP={
  not_submitted:'No entry in the supplied send log.',
  missing_request_id:'No provider request ID recorded. Outcome unknown; do not replay based on this alone.',
  missing_diagnostic:'No matching provider diagnostics in this export.',
  pending:'Provider batch still pending.',
  unknown:'The provider returned an unknown batch status.',
  failed:'Provider reports a failed batch. This does not authorize an automatic retry.',
  partial:'Batch was partly processed. This export cannot identify which deals were processed.',
  full:'Provider reports full batch processing. This is not a per-sale receipt or evidence of ad attribution.',
  inconsistent:'Batch counts or status disagree with the send log. Verify export scope.',
  multiple:'More than one submission for this deal. Reconcile duplicates manually.',
  outside_crm:'Submission ID not present in the supplied closed-deal export.'
};
const LABEL={
  not_submitted:'No submission in supplied log',missing_request_id:'Unknown · request ID missing',missing_diagnostic:'Unknown · diagnostics missing',
  pending:'Provider batch pending',unknown:'Unknown provider status',failed:'Provider batch failed',partial:'Partial batch · deal outcome unknown',
  full:'Full batch reported · no deal receipt',inconsistent:'Count or status mismatch',multiple:'Multiple submissions · review',outside_crm:'Outside supplied CRM export'
};
function counter(raw,label){
  if(!/^\d{1,7}$/.test(raw))fail(label+': use whole counts from 0 to 1,000,000.');
  const n=Number(raw);if(n>1_000_000)fail(label+': count exceeds 1,000,000.');return n;
}
// A saved response does not contain its own request ID; preserve that ID from
// the original request. The documented event recordCount is the total sent,
// not the count processed by Google.
function parseDiagnostics(raw){
  const diag=new Map();
  const states=['SUCCESS','FAILED','PARTIAL_SUCCESS','PROCESSING','PENDING','REQUEST_STATUS_UNKNOWN'];
  if(/^[\s\uFEFF]*[\[{]/.test(raw)){
    let doc;
    try{doc=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{fail('Google diagnostics JSON: invalid JSON.');}
    if(!Array.isArray(doc)||doc.length>MAX_ROWS)fail('Google diagnostics JSON: use an array of {requestId, response} with at most 20,000 entries.');
    let scope=null;
    for(const line of doc){
      const id=key(typeof line?.requestId==='string'?line.requestId.trim():'','Google diagnostics JSON');
      const statuses=line?.response?.requestStatusPerDestination;
      if(!Array.isArray(statuses)||statuses.length!==1)fail('Google diagnostics JSON: keep exactly one selected destination per response.');
      const entry=statuses[0], dst=entry?.destination, account=dst?.operatingAccount;
      if(typeof account?.accountId!=='string'||!account.accountId||typeof dst?.productDestinationId!=='string'||!dst.productDestinationId||
        (account.accountType??account.product)!=='GOOGLE_ADS')fail('Google diagnostics JSON: a Google Ads operating account and conversion action ID are required.');
      const check=JSON.stringify([account.accountId,dst.productDestinationId]);
      if(scope!==null&&scope!==check)fail('Google diagnostics JSON: account or conversion action differs across requests.');
      scope=check;
      const state=entry.requestStatus;
      if(!states.includes(state))fail('Google diagnostics JSON: unrecognized request status.');
      const count=entry.eventsIngestionStatus?.recordCount;
      const n=count===undefined?null:counter(typeof count==='string'||typeof count==='number'?String(count):'','Google diagnostics JSON');
      const p=n===null?null:state==='SUCCESS'?n:state==='FAILED'?0:null;
      unique(diag,id,{state,received:n,processed:p},'Google diagnostics JSON');
    }
    return {diag,format:'google_ads_saved_response'};
  }
  const d=csv(raw,'Provider diagnostics'), rid=col(d,['request_id']), status=col(d,['status','request_status']),
    received=col(d,['received_count']), processed=col(d,['processed_count']);
  for(const r of d.data){
    const q=key(rid(r),d.source), state=status(r).toUpperCase();
    if(!states.includes(state))fail(d.source+': unsupported batch status.');
    const uncertain=['PROCESSING','PENDING','REQUEST_STATUS_UNKNOWN'].includes(state);
    const n=received(r)===''&&uncertain?null:counter(received(r),d.source);
    const p=processed(r)===''&&(uncertain||state==='PARTIAL_SUCCESS')?null:counter(processed(r),d.source);
    if(p!==null&&n!==null&&p>n)fail(d.source+': processed count exceeds received count.');
    unique(diag,q,{state,received:n,processed:p},d.source);
  }
  return {diag,format:'normalized_csv'};
}
function reconcile(raw){
  const source=csv(raw[0],'CRM closed deals'), getid=col(source,['deal_id','sale_id','event_id']);
  if(!source.data.length)fail('CRM closed deals: no deals found.');
  const crm=new Map();
  for(const r of source.data){const id=key(getid(r),source.source);unique(crm,id,true,source.source);}
  const send=csv(raw[1],'Submission log'), deal=col(send,['deal_id','sale_id','event_id']), req=col(send,['request_id']);
  const attempts=col(send,['attempt_id']), byDeal=new Map(), byReq=new Map(), attemptIds=new Map();
  for(const r of send.data){
    const id=key(deal(r),send.source), request=key(req(r),send.source,true), attempt=key(attempts(r),send.source);
    unique(attemptIds,attempt,true,send.source);
    const payload={id,request,attempt};
    if(!byDeal.has(id))byDeal.set(id,[]);byDeal.get(id).push(payload);
    if(request){if(!byReq.has(request))byReq.set(request,[]);byReq.get(request).push(payload);}
  }
  const {diag,format}=parseDiagnostics(raw[2]);
  const batchRows=[], byBatch=new Map();
  for(const id of new Set([...byReq.keys(),...diag.keys()])){
    const rows=byReq.get(id)??[], evidence=diag.get(id);
    const count=rows.length;
    let flag;
    if(!count)flag='outside_submission_log';
    else if(!evidence)flag='missing_diagnostic';
    else if(evidence.state==='PENDING'||evidence.state==='PROCESSING')flag='pending';
    else if(evidence.state==='REQUEST_STATUS_UNKNOWN')flag='unknown';
    else if(evidence.received!==count)flag='inconsistent';
    else if(evidence.state==='SUCCESS'&&evidence.processed===count)flag='full';
    else if(evidence.state==='FAILED'&&evidence.processed===0)flag='failed';
    else if(evidence.state==='PARTIAL_SUCCESS'&&(evidence.processed===null||(evidence.processed>0&&evidence.processed<count)))flag='partial';
    else flag='inconsistent';
    const b={request_id:id,submission_rows:count,provider_status:evidence?.state??null,
      received_count:evidence?.received??null,processed_count:evidence?.processed??null,status:flag};
    batchRows.push(b);byBatch.set(id,b);
  }
  const rows=[];
  for(const id of new Set([...crm.keys(),...byDeal.keys()])){
    const items=byDeal.get(id)??[];
    let status;
    if(!crm.has(id))status='outside_crm';
    else if(items.length===0)status='not_submitted';
    else if(items.length>1)status='multiple';
    else if(!items[0].request)status='missing_request_id';
    else status=byBatch.get(items[0].request).status;
    rows.push({deal_id:id,in_crm:crm.has(id),attempts:items.map(x=>({attempt_id:x.attempt,request_id:x.request||null})),status,reason:GAP[status]});
  }
  const closed=rows.filter(x=>x.in_crm);
  const tally=s=>closed.filter(x=>x.status===s).length;
  const matched=batchRows.filter(x=>['full','partial','failed'].includes(x.status));
  const metrics={'Closed deals in CRM':crm.size,'Closed deals in send log':closed.filter(x=>x.attempts.length).length,
    'No submission logged':tally('not_submitted'),'Known processed records':matched.reduce((a,x)=>a+(x.processed_count??0),0),
    'Closed deals to review':closed.length-tally('full'),'Multiple attempts':tally('multiple'),
    'Logged batches without a count':batchRows.filter(b=>b.submission_rows>0&&(!['full','partial','failed'].includes(b.status)||b.processed_count===null)).length};
  const report='Priority: '+tally('not_submitted')+' deal(s) have no submission in the supplied log; '+tally('missing_request_id')+' have no request ID; '+tally('multiple')+' have multiple attempts. There are '+batchRows.filter(x=>x.status==='inconsistent').length+' batch count/status mismatches and '+rows.filter(x=>!x.in_crm).length+' submission-only deal IDs. Check the relevant time window and destination before interpreting gaps. Use the batch and deal tables to follow up. Do not resend on the basis of this report.';
  return {metrics,report,evidence:{metrics,diagnostics_format:format,deals:rows,batches:batchRows},tables:[
    ['Deal review',['Deal ID','Attempts','Evidence','Explanation'],rows.map(x=>[x.deal_id,x.attempts.length,LABEL[x.status],x.reason])],
    ['Provider batches',['Request ID','Logged rows','Provider status','Received','Processed','Comparison'],batchRows.map(x=>[x.request_id,x.submission_rows,x.provider_status,x.received_count,x.processed_count,LABEL[x.status]??'Outside supplied submission log'])]],
    exportRows:[['record_type','id','attempt_count','request_ids','provider_status','received','processed','status','note'],
      ...rows.map(x=>['deal',x.deal_id,x.attempts.length,JSON.stringify(x.attempts.map(y=>y.request_id)),'','','',x.status,x.reason]),
      ...batchRows.map(x=>['batch',x.request_id,x.submission_rows,'',x.provider_status,x.received_count,x.processed_count,x.status,'Counts are request-level evidence, not attributed deals.'])]};
}
mount({
  slug:'conversion-reconciliation',title:'Conversion Reconciliation',intro:'Reconcile closed deals, logged conversion submissions, and provider batch diagnostics. Find gaps without sending or resending a conversion.',
  scope:'Use the same time window and one account, destination and conversion action per run. Use opaque IDs. Remove emails, click IDs, phone numbers and other personal data before export.',
  inputs:[
    {id:'crm',label:'CRM closed deals',hint:'One row per eligible closed deal.'},
    {id:'submissions',label:'Submission log',hint:'One row per send attempt with its returned request ID (blank if missing).'},
    {id:'diagnostics',label:'Provider batch diagnostics',hint:'Normalized CSV or saved Google Ads Data Manager diagnostics JSON for one destination.',accept:'.csv,.tsv,.txt,.json,application/json,text/csv'}
  ],
  guide:'Closed deals CSV: deal_id\n\nSubmission CSV: deal_id,attempt_id,request_id. Attempt IDs must be unique. Do not invent a request ID for a timeout.\n\nDiagnostics CSV: request_id,status,received_count,processed_count. Accepted statuses: SUCCESS, PARTIAL_SUCCESS, FAILED, PENDING, PROCESSING and REQUEST_STATUS_UNKNOWN. Unsupplied partial counts stay unknown. Enter only provider-reported counts.\n\nGoogle Ads Data Manager JSON: wrap saved requestStatus.retrieve payloads as [{"requestId":"the-original-id","response":{"requestStatusPerDestination":[…]}}]. Keep one Google Ads action per file. Google’s total event count is not used as the processed count for a partial batch. No data is fetched live.\n\nUTF-8 CSV, TSV or semicolon-separated. 5 MiB and 20,000 rows per file. Header-only submission and diagnostics files are allowed when there is no evidence.',
  action:'Reconcile exports',result:'Reconciliation report',
  limit:'Provider processed records counts only consistent final batches; these are records, not unique deals, conversions attributed to ads, or proof of revenue. Pending, unmatched and inconsistent batches are excluded; partial batches without an explicit processed count contribute no records to the total. No conversion is sent or replayed.',
  calculate:reconcile,sample:['deal_id\nA-100\nA-101\nA-102\nA-103\nA-104\nA-105\nA-106\n','deal_id,attempt_id,request_id\nA-100,att-1,req-1\nA-101,att-2,req-1\nA-102,att-3,\nA-103,att-4,req-2\nA-103,att-5,req-3\nA-105,att-6,req-3\nA-106,att-7,req-4\n','request_id,status,received_count,processed_count\nreq-1,SUCCESS,2,2\nreq-2,FAILED,1,0\nreq-3,PARTIAL_SUCCESS,2,1\nreq-4,PROCESSING,,\n']
});
