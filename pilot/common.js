'use strict';
const MAX_BYTES=5*1024*1024, MAX_ROWS=20000;
const fail=m=>{throw new Error(m)};
const norm=s=>s.normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
function csv(text,source,first=''){
  text=text.replace(/^\uFEFF/,'');
  const headline=text.split(/\r?\n/,1)[0];
  let delim=first;
  if(!delim){
    const counts=[0,0,0];let quoted=false;
    for(const c of headline){if(c==='"')quoted=!quoted;else if(!quoted){const i=[',','\t',';'].indexOf(c);if(i>=0)counts[i]++;}}
    delim=[',','\t',';'][counts.indexOf(Math.max(...counts))];
  }
  const data=[];let row=[],cell='',state=0;
  const field=()=>{if(cell.length>8192)fail(source+': a field exceeds 8,192 characters.');row.push(cell);cell='';state=0;};
  const finish=()=>{field();if(row.some(v=>v.trim()!==''))data.push(row);row=[];if(data.length>MAX_ROWS+1)fail(source+': maximum 20,000 data rows.');};
  for(let i=0;i<text.length;i++){
    const c=text[i];if(c==='\0')fail(source+': binary data is not supported.');
    if(state===1){
      if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else state=2;}else cell+=c;
    }else if(c===delim)field();
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;finish();}
    else if(state===2)fail(source+': unexpected character after a quoted field.');
    else if(c==='"'){if(cell)fail(source+': unexpected quote in a field.');state=1;}
    else cell+=c;
  }
  if(state===1)fail(source+': an opening quote was not closed.');
  if(cell||row.length||state)finish();
  const head=data.shift()?.map(norm);
  if(!head?.length||head.length>128||head.some(h=>!h)||head.length!==new Set(head).size)fail(source+': use unique, nonempty column headers (up to 128).');
  const wrong=data.findIndex(row=>row.length!==head.length);
  if(wrong!==-1)fail(source+': data row '+(wrong+1)+' has the wrong number of columns.');
  return {source, head, data};
}
function col(doc,aliases,optional=false){
  const found=aliases.map(a=>doc.head.indexOf(a)).filter(i=>i>=0);
  if(found.length>1)fail(doc.source+': multiple columns match '+aliases[0]+'. Keep just one.');
  if(!found.length&&!optional)fail(doc.source+': missing '+aliases[0]+' column.');
  return r=>r[found[0]]?.trim()??'';
}
function key(s,where,optional=false){
  if((!s&&!optional)||s.length>256||/[\x00-\x1F\x7F]/.test(s))fail(where+': missing or invalid identifier.');
  return s;
}
function unique(m,k,v,where){if(m.has(k))fail(where+': a duplicate ID or key was found. Use one account, market or destination per run.');m.set(k,v);}
function spreadsheet(v){const s=String(v??'');return /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(s)?"'"+s:s;}
function csvExport(rows){return '\uFEFF'+rows.map(row=>row.map(v=>'"'+spreadsheet(v).replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';}
function el(tag,text,cl){const x=document.createElement(tag);if(text!==undefined)x.textContent=text;if(cl)x.className=cl;return x;}
function clear(root){root.replaceChildren();}
function download(name,type,content){
  const url=URL.createObjectURL(new Blob([content],{type}));
  const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function table(root,title,header,rows){
  if(!rows.length)return;
  root.append(el('h3',title));
  const wrap=el('div',undefined,'tablewrap'), t=el('table'), head=el('thead'), tr=el('tr');
  for(const c of header){const cell=el('th',c);cell.scope='col';tr.append(cell);}
  head.append(tr);t.append(head);
  const body=el('tbody');
  for(const r of rows.slice(0,50)){const x=el('tr');for(const cell of r)x.append(el('td',cell==null?'':String(cell)));body.append(x);}
  t.append(body);wrap.append(t);root.append(wrap);
  if(rows.length>50)root.append(el('p','Showing first 50 of '+rows.length.toLocaleString()+' rows. Download the CSV or evidence JSON for all rows.','muted'));
}
function mount(app){
  document.title=app.title+' | Agency pilot';
  const root=document.querySelector('main');
  const top=el('header'), mark=el('p','PRIVATE AGENCY PILOT','eyebrow');
  top.append(mark,el('h1',app.title),el('p',app.intro,'lead'));root.append(top);
  const bar=el('aside','Files stay in this browser tab. Nothing is uploaded or sent. Clear the tab when you’re done. Downloads are saved on this device.','privacy');root.append(bar);
  const form=el('form'), fields=el('div',undefined,'fields'), result=el('section'), status=el('p');
  const controls=[];let generation=0;
  form.append(el('h2','Add your exports'),el('p',app.scope,'muted'));
  for(const slot of app.inputs){
    const box=el('div',undefined,'field'), label=el('label',slot.label), f=el('input');
    f.type='file';f.accept=slot.accept??'.csv,.tsv,.txt,text/csv,text/tab-separated-values';f.id=slot.id;label.htmlFor=f.id;
    const hint=el('small',slot.hint);hint.id=f.id+'-hint';f.setAttribute('aria-describedby',hint.id);
    box.append(label,hint,f);fields.append(box);controls.push(f);
    f.addEventListener('change',()=>{generation++;clear(result);status.textContent='';});
  }
  const details=el('details');details.append(el('summary','See export formats and limits'),el('pre',app.guide));
  const actions=el('div',undefined,'actions'), run=el('button',app.action), sample=el('button','Try sample data','secondary'), reset=el('button','Clear session','secondary');
  run.type='submit';sample.type=reset.type='button';actions.append(run,sample,reset);
  status.setAttribute('role','status');status.className='status';result.setAttribute('aria-label','Results');
  form.append(fields,details,actions,status);root.append(form,result);
  reset.addEventListener('click',()=>{generation++;form.reset();clear(result);status.textContent='Session cleared. Previously downloaded files are not deleted.';controls[0].focus();});
  async function runApp(useSample){
    const id=++generation;clear(result);status.className='status';status.textContent='Reading exports…';
    try{
      const raw=useSample?app.sample:await Promise.all(controls.map(async(f,i)=>{
        const file=f.files[0],s=app.inputs[i];if(!file){if(s.optional)return null;fail('Choose a file for '+s.label+'.');}
        if(file.size>MAX_BYTES)fail(s.label+': maximum 5 MiB per file.');
        try{return new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());}catch{fail(s.label+': save the file as UTF-8 and try again.');}
      }));
      if(id!==generation)return;
      const out=app.calculate(raw);
      const title=el('h2',useSample?'Sample results':app.result);title.tabIndex=-1;
      result.append(title,el('p',app.limit,'muted'));
      const metrics=el('dl',undefined,'metrics');
      for(const [name,value] of Object.entries(out.metrics)){
        const box=el('div');box.append(el('dt',name),el('dd',value.toLocaleString()));metrics.append(box);
      }
      result.append(metrics);
      for(const args of out.tables)table(result,...args);
      const tools=el('div',undefined,'actions');
      const mode=useSample?'sample':'user_supplied';
      const report=app.title+' • '+(useSample?'Sample':'Agency')+' report\r\n\r\n'+Object.entries(out.metrics).map(([k,v])=>k+': '+v).join('\r\n')+'\r\n\r\n'+app.limit+'\r\n\r\n'+out.report+'\r\n';
      for(const [label,ext,mime,body] of [
        ['Download client report','txt','text/plain',report],
        ['Download review CSV','csv','text/csv',()=>csvExport(out.exportRows)],
        ['Download evidence JSON','json','application/json',()=>JSON.stringify({schema_version:1,mode,usage_note:app.limit,...out.evidence},null,2)]
      ]){
        const button=el('button',label,'secondary');button.addEventListener('click',()=>download(app.slug+'-'+mode+'.'+ext,mime,typeof body==='function'?body():body));tools.append(button);
      }
      result.append(tools);
      status.textContent=useSample?'Sample analyzed. No customer files were used.':'Analysis complete. Review the evidence before sharing or acting.';title.focus();
    }catch(e){if(id!==generation)return;status.className='status error';status.textContent=e.message;}
  }
  form.addEventListener('submit',e=>{e.preventDefault();runApp(false);});
  sample.addEventListener('click',()=>runApp(true));
}
