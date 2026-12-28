import {parseGroups,LABELS} from './parser.mjs';
import {normalizeCatalogue,rankModels,formatNumber,registeredValue,reportText,interpretations,interpret,materialQuestions} from './matching.mjs';
import {extractFile} from './files.mjs';
const $=id=>document.getElementById(id);
const state={reference:null,groups:[],evaluations:[],fileGeneration:0};
const example='[L4 장비]\nL4 Throughput 20Gbps 이상\nL7 Throughput 13Gbps 이상\nSSL TPS (RSA 2048bit) 7000 이상\nConcurrent Connection 19M 이상\nMemory 32GB 이상\n25G SFP28 2Port 이상\n10G Copper 4Port 이상\nSSD 480GB 이상';
const presets={
 standard:example,
 multi:'[외부망]\n10GbE SFP+ 12Port 이상\nL4 40G 이상\n동시 세션 3천만개 이상\n\n[내부망]\nL4/L7 40G / 30G 이상\n초당 신규 연결 수 50만 CPS 이상',
 tls:'[웹 서비스]\nSSL TPS (RSA 2048bit) 60000 이상\nECDSA P-256 TPS 30000 이상\nSSD 1TB 이상',
 conflict:'[포트 동시 사용]\n25G SFP28 4Port 이상\n10G Copper 4Port 이상'
};
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function message(text){$('messages').textContent=text;}
function syncProgress(){
 const current=$('draft').hidden?'input-panel':$('results').hidden?'draft':'results';
 for(const step of $('progress').children){
  const target=$(step.getAttribute('aria-controls'));
  step.disabled=target.hidden;
  if(target.id===current)step.setAttribute('aria-current','step');
  else step.removeAttribute('aria-current');
 }
}
function showSection(section){
 section.querySelector('h2').focus({preventScroll:true});
 section.scrollIntoView({block:'start'});
}
for(const step of $('progress').children){
 step.addEventListener('click',()=>showSection($(step.getAttribute('aria-controls'))));
}
function invalidateResults(){state.evaluations=[];$('results').hidden=true;syncProgress();refreshQuestions();}
function invalidateDraft(){state.fileGeneration++;state.groups=[];$('draft').hidden=true;invalidateResults();}
function fieldSelect(options,value,fn,afterChange=invalidateResults){const s=el('select');for(const [key,label] of options){const opt=el('option',label);opt.value=key;s.append(opt);}s.value=value;s.addEventListener('change',()=>{fn(s.value);afterChange();});return s;}
function contextEditor(r,onChange=invalidateResults,redraw=renderDraft){
 if(r.ambiguity||r.originalAmbiguity){
  const type=r.originalAmbiguity??r.ambiguity,choices=interpretations[type];
  const selected=r.deferred?'unknown':r.ambiguity?'':r.key;
  return fieldSelect([['','기준 미지정'],...choices.map(c=>[c.key,c.name]),['unknown','모름 · 다른 조건만 비교']],selected,v=>{
   const choice=choices.find(c=>c.key===v);
   if(choice)Object.assign(r,interpret(r,choice));
   else {
    r.ambiguity=type;r.deferred=v==='unknown';r.key=type==='ssl'?'ssl_tps':'generic_gbps';
    Object.assign(r,LABELS[r.key]);if(type==='ssl')r.label='SSL TPS';r.algorithm='unspecified';
   }
   r.originalAmbiguity=type;r.userEdited=true;redraw();
  },onChange);
 }
 if(r.key==='ssl_tps')return fieldSelect([['unspecified','RSA 기준 확인 필요'],['rsa2048','RSA 2048'],['rsa4096','RSA 4096']],r.algorithm??'unspecified',v=>{r.algorithm=v;r.userEdited=true;},onChange);
 if(r.key==='ecdsa_tps')return fieldSelect([['unspecified','곡선 미지정 · 수치 우선 비교'],['ecdsa_p256','ECDSA P-256'],['ecdsa_p384','ECDSA P-384']],r.algorithm??'unspecified',v=>{r.algorithm=v;r.userEdited=true;},onChange);
 if(r.key==='cpu_cores')return fieldSelect([['unspecified','코어 기준 확인 필요'],['physical','물리 코어']],r.context??'unspecified',v=>{r.context=v;r.userEdited=true;},onChange);
 if(r.key==='dns_qps')return fieldSelect([['unspecified','DNS 기준 미지정 · 수치 우선 비교'],['dns_express','DNS Express 권한 DNS'],['gslb','GSLB']],r.context??'unspecified',v=>{r.context=v;r.userEdited=true;},onChange);
 return null;
}
function renderReview(requirements,editable=false){
 if(!requirements.length)return null;
 const detail=el('details',undefined,'review-details');detail.append(el('summary',`기능·문구 별도 검토 ${requirements.length}개`));
 detail.append(el('p','아래 내용은 수치 충족·미충족 집계에 포함하지 않습니다. 기능 지원과 시험조건은 따로 확인하세요.','hint'));
 const list=el('ul',undefined,'review-list');
 for(const r of requirements){const row=el('li');row.append(el('strong',r.kind==='boolean'?r.label:'검토 문구'),el('p',r.source));if(r.note)row.append(el('small',r.note));
  if(editable){const select=fieldSelect([['','필요하면 수치 항목으로 지정'],...Object.entries(LABELS).map(([k,d])=>[k,d.label])],'',v=>{if(!v)return;Object.assign(r,LABELS[v],{key:v,kind:'numeric',value:null,algorithm:'unspecified',context:'unspecified',userEdited:true});renderDraft();});select.setAttribute('aria-label','별도 검토를 수치 항목으로 지정');row.append(select);}
  list.append(row);
 }
 detail.append(list);return detail;
}
function labelNarrowCell(cell, text){
 const label=el('span',text,'cell-label');
 label.setAttribute('aria-hidden','true');
 cell.prepend(label);
}
const prompts=new Map();
function refreshQuestions(){
 let count=0;
 const models=state.groups.some(g=>g.requirements.some(r=>r.ambiguity&&!r.deferred))
  ?normalizeCatalogue(state.reference,$('include-excluded').checked).models:[];
 for(const group of state.groups){
  const needed=group.kind==='log'?new Set():materialQuestions(models,group.requirements);
  for(const r of group.requirements){
   const prompt=prompts.get(r);if(prompt)prompt.hidden=!needed.has(r);
  }
  count+=needed.size;
 }
 $('question-count').textContent=count?`후보가 달라지는 조건 ${count}개를 선택하세요.`:'';
 $('compare').disabled=!state.groups.length||count>0;
}
function renderDraft(){
 prompts.clear();
 const host=$('draft-groups');host.replaceChildren();let count=0,reviewCount=0;
 for(const group of state.groups){
  host.append(el('h3',group.name+(group.quantity?' · '+group.quantity:'')));
  const table=el('table',undefined,'draft-table'),head=el('tr');for(const title of ['원문','해석 항목 / 시험 기준','조건','요구값','단위'])head.append(el('th',title));table.append(head);
  const comparison=group.requirements.filter(r=>r.kind==='numeric'||r.blocksNumeric);
  const review=group.requirements.filter(r=>r.kind!=='numeric'&&!r.blocksNumeric);reviewCount+=review.length+comparison.filter(r=>r.deferred).length;
  for(const r of comparison){if(!r.deferred)count++;const tr=el('tr'),name=el('td');
   const opts=[['','수동 확인 / 미해석'],...Object.entries(LABELS).map(([k,d])=>[k,d.label])];
   if(r.ambiguity==='ssl')opts.find(o=>o[0]==='ssl_tps')[1]='SSL TPS';
   const select=fieldSelect(opts,LABELS[r.key]?r.key:'',v=>{
    if(!v){Object.assign(r,{key:'unparsed',kind:'unknown',blocksNumeric:true,label:'수동 확인',unit:'',value:null,ambiguity:null,originalAmbiguity:null,deferred:false,userEdited:true,note:'비교할 항목과 요구값을 지정하세요.'});renderDraft();return;}
    if(v){if(r.unit!==LABELS[v].unit)r.value=null;r.key=v;Object.assign(r,LABELS[v]);r.kind='numeric';r.algorithm='unspecified';r.context='unspecified';r.ambiguity=null;r.originalAmbiguity=null;r.deferred=false;r.userEdited=true;renderDraft();}});select.setAttribute('aria-label','해석 항목');name.append(select);
   if(r.ambiguity){const prompt=el('small',r.ambiguity==='ssl'?'어떤 SSL 시험 기준인가요?':'어느 계층의 처리량인가요?','clarification');name.append(prompt);prompts.set(r,prompt);}
   const ctx=contextEditor(r);if(ctx){ctx.setAttribute('aria-label',r.key+' 시험 기준');name.append(ctx);}
   const op=el('td'),value=el('td'),unit=el('td',r.unit),src=el('td');
   const opInput=fieldSelect([...(r.operator?[]:[['','선택']]),['>=','이상'],['<=','이하'],['>','초과'],['<','미만'],['=','같음']],r.operator,v=>{r.operator=v;r.userEdited=true;});opInput.disabled=r.kind!=='numeric';opInput.setAttribute('aria-label',r.label+' 비교 조건');op.append(opInput);
   if(r.kind==='numeric'){const num=el('input');num.type='number';num.step='any';num.min='0';num.value=r.value??'';num.setAttribute('aria-label',r.label+' 요구값');num.addEventListener('input',()=>{r.value=num.valueAsNumber;r.userEdited=true;invalidateResults();});value.append(num);}else value.textContent=r.kind==='boolean'?'필수':'확인 필요';
   src.textContent=r.source;src.className='source-clause';
   labelNarrowCell(src,'원문');
   if(r.note)src.title=r.note;
   labelNarrowCell(op,'조건');labelNarrowCell(value,'요구값');labelNarrowCell(unit,'단위');
   tr.append(src,name,op,value,unit);table.append(tr);
  }
  if(comparison.length){const scroll=el('div',undefined,'scroll');scroll.append(table);host.append(scroll);}else host.append(el('p','비교할 수치가 없습니다. 별도 검토에서 항목을 지정하거나 요구 수치를 입력하세요.','hint'));
  const reviewDetail=renderReview(review,true);if(reviewDetail)host.append(reviewDetail);
 }
 $('draft-count').textContent=`${state.groups.length}개 그룹 · 수치 ${count}개 · 별도 검토 ${reviewCount}개`;$('draft').hidden=false;syncProgress();refreshQuestions();
}
function badge(status){return el('span',status==='pass'?'수치상 충족':status==='fail'?'미충족':'확인 필요','badge '+status);}
function requiredValue(check){
 if(check.key==='physical_ports')return '모든 포트 동시 사용';
 const operator=check.kind==='numeric'?({'<=':'≤','>=':'≥'}[check.operator]??check.operator??''):'';
 return `${operator} ${formatNumber(check.value,check.unit)}`.trim();
}
function registrationBasis(check){
 return check.comparisonBasis||(check.key==='dns_qps'&&check.actual!=null?'DNS Express 기준':'');
}
// Parsed groups own their comparison history. Replacing the RFQ starts a new comparison.
const candidateHistory=new WeakMap();
function differenceFigure(figures,label,value,note){
 const cell=el('div'),dd=el('dd',value);
 if(note)dd.append(el('small',note));
 cell.append(el('dt',label),dd);figures.append(cell);
 return dd;
}
function candidateDifference(group,evaluations){
 const best=evaluations[0];
 const previous=candidateHistory.get(group);
 candidateHistory.set(group,evaluations);
 if(best.failed||!best.passed)return null;
 const former=previous?.[0];
 const fromHistory=former&&former.model.model!==best.model.model;
 const other=fromHistory?evaluations.find(e=>e.model.model===former.model.model):
  evaluations.filter(e=>!e.numericCandidate&&e.model.tier<best.model.tier)
   .sort((a,b)=>b.model.tier-a.model.tier)[0];
 if(!other)return null;
 const oldWinnerChecks=fromHistory?former.checks:[];
 const oldBestChecks=fromHistory?previous.find(e=>e.model.model===best.model.model)?.checks:[];
 const section=el('section',undefined,'candidate-difference');
 section.append(el('h4',fromHistory?'후보가 바뀐 이유':'우선 검토 모델 비교'));
 for(const check of other.checks){
  if(check.key==='physical_ports'){
   const allocation=el('div');allocation.append(el('p',other.model.model+' · '+check.explanation));
   appendCheckEditors(allocation,group,check);section.append(allocation);
   continue;
  }
  const current=best.checks.find(c=>c.id===check.id);
  if(current?.status!=='pass')continue;
  const oldBest=oldBestChecks?.find(c=>c.id===check.id);
  const old=oldWinnerChecks.find(c=>c.id===check.id);
  const newlyEligible=oldBest&&oldBest.status!=='pass';
  if(fromHistory){
   if(!(old?.status==='pass'&&check.status!=='pass')&&!newlyEligible)continue;
  }else if(check.status==='pass')continue;
  const row=el('div',undefined,'difference-row');
  const clause=el('div',undefined,'difference-source');
  clause.append(el('small','RFQ 원문'),el('p',check.source,'source-clause'));
  appendCheckEditors(clause,group,check);
  const figures=el('dl',undefined,'difference-values');
  differenceFigure(figures,'요구값',requiredValue(current),old&&requiredValue(old)!==requiredValue(current)?'이전 '+requiredValue(old):'');
  for(const [model,c] of [[other.model,check],[best.model,current]]){
   const value=differenceFigure(figures,model.model.replace(/^F5 /,'')+' 등록값',registeredValue(c),registrationBasis(c));
   value.append(badge(c.status));
   if(c.explanation)value.append(el('small',c.explanation,'verdict-explanation'));
   if(c===current&&newlyEligible)value.append(el('small',oldBest.status==='fail'?'이전 조건 미충족':'이전 조건 확인 필요'));
  }
  row.append(clause,figures);section.append(row);
 }
 return section.childElementCount>1?section:null;
}
function appendCheckEditors(host,group,check){
 const ids=check.requirementIds??[check.id];
 for(const r of group.requirements.filter(r=>ids.includes(r.id))){
  host.append(inlineEditor(group,r,check.requirementIds?r.source+' · 수정':'조건 수정'));
 }
}
function inlineEditor(group,requirement,action){
 const editor=el('details',undefined,'inline-editor');
 editor.append(el('summary',action));
 editor.addEventListener('toggle',()=>{
  if(!editor.open)return;
  const draft={...requirement};
  const form=el('form'),basis=el('div'),questions=el('div');
  function field(text,control){
   if(text)control.setAttribute('aria-label',text);
   const label=el('label',text);label.append(control);return label;
  }
  const noop=()=>{};
  function showBasis(){
   basis.replaceChildren();
   const select=contextEditor(draft,noop,noop);
   if(select)basis.append(field('시험 기준',select));
  }
  const number=el('input');number.type='number';number.required=true;number.min='0';number.max=String(Number.MAX_SAFE_INTEGER);
  number.value=Number.isFinite(draft.value)?String(draft.value):'';
  const amount=field('',number);
  function showUnit(){
   number.step=/ports$/.test(draft.key)||['cpu_cores','tenant_vcpus','concurrent_connections','arp_table'].includes(draft.key)?'1':'any';
   amount.replaceChildren('요구값'+(draft.unit?' ('+draft.unit+')':''),number);
  }
  if(!LABELS[draft.key]||draft.kind!=='numeric'){
   const metric=fieldSelect([['','항목 선택'],...Object.entries(LABELS).map(([k,d])=>[k,d.label])],'',key=>{
    Object.assign(draft,LABELS[key],{key,kind:'numeric',note:'',algorithm:'unspecified',context:'unspecified'});
    showBasis();showUnit();
   },noop);
   metric.required=true;form.append(field('해석 항목',metric));
  }
  showBasis();showUnit();
  const op=fieldSelect([['>=','이상'],['>','초과'],['<=','이하'],['<','미만'],['=','같음']],draft.operator,v=>{draft.operator=v;},noop);
  op.required=true;
  const submit=el('button','수정하고 다시 비교');submit.type='submit';
  form.append(basis,field('비교 조건',op),amount,questions,submit);
  // A changed threshold can make another previously immaterial ambiguity relevant.
  const edits=new Map([[requirement,draft]]);
  form.addEventListener('submit',event=>{
   event.preventDefault();draft.value=number.valueAsNumber;
   const models=normalizeCatalogue(state.reference,$('include-excluded').checked).models;
   const proposed=group.requirements.map(r=>edits.get(r)??r);
   const needed=materialQuestions(models,proposed);
   if(needed.size){
    questions.replaceChildren(el('p','후보가 달라지는 시험 기준을 선택하세요.'));
    for(const pending of needed){
     const original=group.requirements[proposed.indexOf(pending)];
     const copy=edits.get(original)??{...original};edits.set(original,copy);
     if(original===requirement){basis.querySelector('select')?.focus();continue;}
     questions.append(field(original.source,contextEditor(copy,noop,noop)));
    }
    questions.querySelector('select')?.focus();return;
   }
   for(const [original,copy] of edits)Object.assign(original,copy,{userEdited:true});
   const entry=state.evaluations.find(item=>item.group===group);
   const previous=entry.evaluations[0].model.model;
   entry.evaluations=rankModels(models,group.requirements);
   const oldCard=editor.closest('.result-card');
   const filter=oldCard.querySelector('.result-stat[aria-pressed=true]')?.dataset.status;
   renderDraft();
   const card=renderGroupResult(group,entry.evaluations,{requirement,previous,filter});
   oldCard.replaceWith(card);renderResultIndex();
   const feedback=card.querySelector('.inline-outcome');
   feedback.focus({preventScroll:true});feedback.scrollIntoView({block:'nearest'});
  });
  editor.querySelector('form')?.remove();editor.append(form);
 });
 return editor;
}
function inlineOutcome(best,{requirement,previous}){
 const box=el('section',undefined,'inline-outcome');box.tabIndex=-1;
 box.setAttribute('aria-label','다시 비교한 결과');
 const check=best.checks.find(c=>c.id===requirement.id);
 const name=best.model.model;
 box.append(el('h4','다시 비교한 결과'),el('strong',best.checks.length?(previous===name?'검토 모델 유지 · '+name:previous+' → '+name):'비교할 수치 없음'));
 box.append(el('p',requirement.source,'source-clause'));
 if(check){
  const figures=el('dl',undefined,'inline-figures');
  const context=contextEditor(requirement,()=>{},()=>{});
  const appliedBasis=context?.selectedOptions[0]?.textContent;
  differenceFigure(figures,'수정한 요구값',requiredValue(check),appliedBasis||check.label);
  differenceFigure(figures,'장비 등록값',registeredValue(check),registrationBasis(check));
  box.append(figures,badge(check.status));
  if(check.explanation)box.append(el('p',check.explanation));
 }else box.append(el('p','별도 검토로 이동한 항목입니다.'));
 box.append(el('p',`전체 수치상 충족 ${best.passed} · 미충족 ${best.failed} · 확인 필요 ${best.unknown}`,'hint'));
 return box;
}
function renderChecks(ev,group){
 const table=el('table',undefined,'numeric-table'),head=el('tr');
 for(const title of ['RFQ 원문 / 해석 항목','요구값','장비 등록값','판정 / 근거']){
  const th=el('th',title);th.scope='col';head.append(th);
 }
 table.createTHead().append(head);
 const body=table.createTBody();
 for(const c of ev.checks){const tr=el('tr',undefined,c.status),status=el('td');status.append(badge(c.status));
  if(c.explanation)status.append(el('p',c.explanation,'verdict-explanation'));
  if(c.conditionPending&&c.status!=='unknown')status.append(el('small','시험조건 별도 확인','condition-note unknown'));
  const detail=el('details');detail.append(el('summary',c.conditionPending?'시험조건 확인':'근거 보기'),el('small',c.evidenceNote??''));if(c.reason)detail.append(el('p',c.reason));
  if(/^https:\/\//.test(c.sourceUrl??'')){const a=el('a','등록 원문 링크');a.href=c.sourceUrl;a.target='_blank';a.rel='noopener noreferrer';detail.append(a);}
  const required=el('td',requiredValue(c)),actual=el('td',registeredValue(c),'registered-value');
  const basis=registrationBasis(c);
  if(basis)actual.append(el('small',basis));
  labelNarrowCell(required,'요구값');labelNarrowCell(actual,'장비 등록값');
  const source=el('td',undefined,'requirement-source');
  source.append(el('span',c.source,'source-clause'),el('small',c.userEdited?`${c.label} · 직접 수정`:c.label));
  appendCheckEditors(source,group,c);
  status.append(detail);
  tr.append(source,required,actual,status);body.append(tr);
 }
 const wrap=el('div',undefined,'scroll');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',ev.model.model+' 요구값과 등록값 비교표');wrap.append(table);return wrap;
}
function createCheckFilters(card,evaluation,checks){
 const stats=el('div',undefined,'result-stats');
 stats.setAttribute('role','group');
 stats.setAttribute('aria-label',evaluation.model.model+' 판정별 항목 보기');
 const heading=el('div',undefined,'checks-heading');
 const title=el('h4','요구 수치와 등록값');
 title.setAttribute('aria-live','polite');
 const reset=el('button','전체 보기','subtle');
 reset.type='button';
 reset.hidden=true;
 reset.setAttribute('aria-controls',checks.id);
 heading.append(title,reset);
 const rows=checks.querySelectorAll('tbody tr');
 let active=null;
 function select(button){
  active=button;
  for(const item of stats.children)item.setAttribute('aria-pressed',String(item===active));
  for(const row of rows)row.hidden=Boolean(active)&&!row.classList.contains(active.dataset.status);
  card.classList.toggle('filtered',Boolean(active));
  reset.hidden=!active;
  title.textContent=active?active.getAttribute('aria-label'):'요구 수치와 등록값';
 }
 for(const [status,label,count] of [['pass','수치상 충족',evaluation.passed],['fail','미충족',evaluation.failed],['unknown','확인 필요',evaluation.unknown]]){
  const button=el('button',undefined,'result-stat subtle '+status);
  button.type='button';
  button.dataset.status=status;
  button.disabled=count===0;
  button.setAttribute('aria-label',label+' '+count+'건');
  button.setAttribute('aria-controls',checks.id);
  button.setAttribute('aria-pressed','false');
  button.append(el('strong',String(count)),el('span',label));
  button.addEventListener('click',()=>select(active===button?null:button));
  stats.append(button);
 }
 reset.addEventListener('click',()=>{
  const previous=active;
  select(null);
  previous.focus();
 });
 return {stats,heading};
}
// Photos follow the chassis, while all displayed values come from the selected model.
const chassis=new Map([
 ['R2000','r2000'],['R4000','r4000'],['R5000','r5000'],
 ['R10000','r10000'],['R12000','r12000-DS']
]);
function modelPhoto(model,lazy=false){
 const family=chassis.get(model.series);
 if(!family)return null;
 const image=el('img',undefined,'device-image');
 if(lazy)image.loading='lazy';
 image.alt=model.model+' · '+family+' 시리즈 전면';
 image.src='./platforms/'+model.series.toLowerCase()+'.png';
 image.decoding='async';
 image.addEventListener('error',()=>{
  if(!image.isConnected||!image.currentSrc)return;
  image.replaceWith(el('span','장비 사진을 불러올 수 없습니다.','hint'));
 },{once:true});
 return image;
}
function hardwareLink(model){
 const link=el('a','장비 상세 사양 ↗','hardware-link');
 link.href='https://raonl.github.io/f5-solutions-pages/#hardware/'+encodeURIComponent(model.model.replace(/^F5 /,''));
 link.target='_blank';link.rel='noopener noreferrer';return link;
}
function specStrip(model){
 const strip=el('dl',undefined,'quick-specs');
 for(const [label,key,unit] of [['L4 처리량','l4_gbps','Gbps'],['L7 처리량','l7_gbps','Gbps'],['SSL · RSA 2K','ssl_tps','TPS']]){
  const cell=el('div');cell.append(el('dt',label),el('dd',formatNumber(model.metrics[key],unit)));strip.append(cell);
 }
 return strip;
}
function portSummary(model){
 const p=el('p',undefined,'device-ports');
 p.append(el('strong','포트 구성'),el('span',(model.rawSpecs['인터페이스']||'등록 자료 없음').replace(/(\d+)x /g,'$1 × ').replaceAll(', ','  ·  ')));
 return p;
}
const viewer=$('device-view');
$('device-close').addEventListener('click',()=>viewer.close());
viewer.addEventListener('click',e=>{
 if(e.target!==viewer)return;
 const r=viewer.getBoundingClientRect();
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)viewer.close();
});
function showDevice(model,context){
 const body=$('device-body'),family=chassis.get(model.series);
 $('device-title').textContent=model.model;
 $('device-context').textContent=context+'  ·  '+family+' 시리즈';
 const stage=el('div',undefined,'device-stage'),image=modelPhoto(model);
 const bar=el('div',undefined,'device-toolbar');
 const full=el('button','전면 확대','subtle');full.type='button';full.setAttribute('aria-pressed','false');
 full.addEventListener('click',()=>{
  const zoom=stage.classList.toggle('zoom');
  full.setAttribute('aria-pressed',String(zoom));full.textContent=zoom?'화면에 맞추기':'전면 확대';
  stage.scrollLeft=0;stage.focus({preventScroll:true});
 });
 stage.tabIndex=0;stage.setAttribute('role','region');stage.setAttribute('aria-label',model.model+' 전면 사진');
 bar.append(full,hardwareLink(model));stage.append(image);
 body.replaceChildren(bar,stage,portSummary(model),specStrip(model));
 const ports=el('details',undefined,'port-map'),map=el('img');
 map.alt=family+' 포트 및 전면 구성 안내';
 map.addEventListener('error',()=>map.replaceWith(el('p','포트 안내도를 불러올 수 없습니다.','hint')),{once:true});
 map.loading='lazy';
 map.src='./platforms/'+model.series.toLowerCase()+'-front-view.png';
 ports.append(el('summary',model.series==='R12000'?'r10000 · r12000-DS 공통 포트 배치 보기':'전면 포트 위치와 명칭 보기'),map);
 body.append(ports);
 const source=el('a','F5 rSeries Appliances ↗');
 source.href='https://clouddocs.f5.com/training/community/rseries-training/html/rseries_appliances.html';
 source.rel='noopener noreferrer';source.target='_blank';
 const note=el('p',undefined,'hint');note.append('같은 시리즈는 전면 이미지를 공유합니다. ',source);
 body.append(note);viewer.showModal();viewer.scrollTop=0;
}
function deviceButton(model,context,compact=false){
 const button=el('button',undefined,compact?'model-thumb subtle':'device-photo subtle');
 button.type='button';
 const image=modelPhoto(model,compact||context==='장비 사양');
 if(!image)return el('span',model.model);
 button.append(image);
 button.setAttribute('aria-label',model.model+' 장비 사진과 포트 구성 보기');
 button.setAttribute('aria-haspopup','dialog');
 if(compact)button.append(el('span',model.model));
 else{
  const caption=el('span',undefined,'photo-caption');
  caption.append(el('span',chassis.get(model.series)+' 시리즈 전면'),el('span','크게 보기','enlarge'));
  button.append(caption);
 }
 button.addEventListener('click',()=>showDevice(model,context));
 return button;
}
function renderCatalogue(){
 const models=normalizeCatalogue(state.reference,true).models,picker=$('model-picker');picker.replaceChildren();
 for(const m of models){const o=el('option',m.model);o.value=m.model;picker.append(o);}
 const show=()=>{const m=models.find(m=>m.model===picker.value),host=$('model-details');host.replaceChildren();if(!m)return;
  host.append(deviceButton(m,'장비 사양'));
  const specs={...m.rawSpecs};
  for(const [key,label,unit] of [['l4_rps','L4 HTTP RPS','RPS'],['ecdsa_tps','ECDHE-ECDSA P-256','TPS'],['ssl_gbps','SSL Bulk','Gbps'],['cpu_cores','물리 CPU 코어','Core']]){
   if(m.metrics[key]!=null)specs[label]=formatNumber(m.metrics[key],unit);
  }
  const table=el('table');for(const [label,value] of Object.entries(specs)){const row=el('tr');row.append(el('th',label),el('td',String(value)));table.append(row);}const wrap=el('div',undefined,'scroll');wrap.append(table);host.append(wrap);
  if(/^R[24]000$/i.test(m.series))host.append(el('p','25G 광 포트 4개 사용 시 RJ45는 비활성화됩니다. RJ45와 함께 쓸 수 있는 25G 포트는 최대 2개입니다.','condition-note unknown'));
  if(m.evidence.l4_rps?.url){const link=el('a','F5 공식 사양서 ↗');link.href=m.evidence.l4_rps.url;link.target='_blank';link.rel='noopener noreferrer';host.append(link);}
  if(m.servicePerformance.dns_qps)host.append(el('p','DNS Express 최대 Query RPS · '+formatNumber(m.servicePerformance.dns_qps,'RPS')+' (GSLB 검토 참고값)'));
 };picker.addEventListener('change',show);show();
}
function competitorTable(modelName){
 const c=(state.reference.comparisons??[]).find(c=>c.f5_model===modelName);if(!c)return null;
 const detail=el('details');detail.append(el('summary','경쟁 모델 비교 · 등록 자료 참고'),el('p','제품별 개정·라이선스·시험 기준이 다를 수 있습니다. 이 표는 자동 충족 판정에 사용하지 않습니다.','hint'));
 const products=[c.f5_model,...(c.competitors??[])],table=el('table'),head=el('tr');head.append(el('th','항목'));for(const name of products)head.append(el('th',name));table.append(head);
 for(const r of c.rows??[]){const row=el('tr');row.append(el('td',r.metric));for(const name of products)row.append(el('td',String(r.values?.[name]??'-')));table.append(row);}const scroll=el('div',undefined,'scroll');scroll.append(table);detail.append(scroll);return detail;
}
function renderGslbCandidates(evaluations){
 const rows=evaluations.map(e=>({evaluation:e,checks:e.checks.filter(c=>c.comparisonBasis)}));
 const criteria=rows[0].checks;
 if(!criteria.length)return null;
 const matches=[],others=[];
 for(const row of rows)(row.checks.every(c=>c.status==='pass')?matches:others).push(row);
 const section=el('section',undefined,'gslb-candidates');
 const heading=el('div',undefined,'gslb-heading');
 heading.append(el('h4',`DNS Express 수치상 후보 · ${matches.length}개`));
 const operators={'>=':'이상','<=':'이하','>':'초과','<':'미만','=':'동일'};
 heading.append(el('p',criteria.map(c=>`${formatNumber(c.value,'RPS')} ${operators[c.operator]??''}`).join(' · '),'gslb-threshold'));
 heading.append(el('p','실제 GSLB 처리량은 별도 시험이 필요합니다.','hint'));section.append(heading);
 function modelList(items){
  const list=el('ul',undefined,'gslb-list');
  for(const {evaluation,checks} of items){
   const entry=el('li'),model=el('div');
   model.append(el('strong',evaluation.model.model));
   if(evaluation.checks.length>checks.length)model.append(el('small',evaluation.numericCandidate?'전체 수치 충족':'다른 요구조건 검토'));
   const value=el('div',formatNumber(checks[0].actual,'RPS'),'gslb-value');
   if(checks[0].actual!==null)value.append(el('small',checks[0].comparisonBasis));
   const status=checks.some(c=>c.status==='fail')?'fail':checks.some(c=>c.status==='unknown')?'unknown':'pass';
   value.append(badge(status));
   entry.append(model,value);list.append(entry);
  }
  return list;
 }
 if(matches.length)section.append(modelList(matches));
 else section.append(el('p','등록된 표에서 이 요구 조건을 충족하는 장비가 없습니다.'));
 if(others.length){
  const details=el('details');
  details.append(el('summary',`미충족·자료 미등록 장비 ${others.length}개`),modelList(others));section.append(details);
 }
 return section;
}
function renderGroupResult(group,evaluations,update=null){
  const card=el('section',undefined,'result-card');card.append(el('h3',group.name));
  if(group.kind==='log'){card.append(el('p','로그서버 조건은 rSeries ADC 후보 추천에서 제외합니다. 보존 기간·수집량·스토리지는 별도 검토하세요.'));return card;}

  const best=evaluations[0];if(!best){card.append(el('p','비교 가능한 등록 모델이 없습니다.'));return card;}
  if(!best.checks.length){if(update)card.append(inlineOutcome(best,update));card.append(el('p','비교할 수치 요구조건이 없습니다.','summary'));const review=renderReview(best.reviewRequirements);if(review)card.append(review);return card;}
  const difference=candidateDifference(group,evaluations);
  const gslbList=renderGslbCandidates(evaluations);
  const overview=el('div',undefined,'candidate-overview'),intro=el('div',undefined,'device-summary');
  const pending=best.checks.some(c=>c.conditionPending);
  const eligible=evaluations.filter(e=>e.numericCandidate);
  const verdict=summaryVerdict(best);
  overview.classList.add(verdict.tone);
  const role=!best.numericCandidate?'비교용 모델':verdict.tone==='pass'?'수치상 후보':'조건부 후보';
  const title=el('div',undefined,'device-heading');
  title.append(el('p',best.model.model,'candidate-name'),el('span',role,'device-badge'));
  intro.append(title,deviceButton(best.model,role),specStrip(best.model),portSummary(best.model));
  const finding=el('div',undefined,'result-finding');
  finding.append(el('p',verdict.label,'summary'));
  if(group.quantity)finding.append(el('p','요청 수량 '+group.quantity+' · 1대 기준으로 비교','hint'));
  const checks=renderChecks(best,group);
  checks.id='result-checks-'+state.groups.indexOf(group);
  const {stats,heading}=createCheckFilters(card,best,checks);
  finding.append(stats);
  const note=el('div',undefined,'result-actions');
  note.append(el('p','건수를 눌러 해당 항목만 보기','filter-hint'),hardwareLink(best.model));
  if(best.numericCandidate){
   const quote=el('a','이 모델로 견적 작성 ↗','hardware-link quote-link');
   quote.href='./quote/#'+encodeURIComponent(best.model.model.replace(/^F5 /,''));
   quote.target='_blank';quote.rel='noopener noreferrer';note.append(quote);
  }
  finding.append(note);
  const message=best.numericCandidate?
   (eligible.length===1?'수치상 후보는 1개입니다.':eligible.length+'개 후보 중 등록 등급이 가장 낮은 모델입니다.')+
   (pending?' 시험 기준과 동시 사용 조건을 확인하세요.':' 기능과 시험 조건은 별도로 확인하세요.'):
   '전체 수치 조건을 확인한 모델이 없습니다. 표시한 장비는 요구값과 비교하기 위한 모델입니다.';
  finding.append(el('p',message,'result-note'));
  if(best.checks.some(c=>c.key==='physical_ports'))finding.append(el('p','포트 수량과 동시 사용 가능 여부를 나누어 판정했습니다.','hint'));
  overview.append(intro,finding);card.append(overview);
  const issues=best.checks.filter(c=>c.status!=='pass'||c.conditionPending);
  if(issues.length||best.reviewRequirements.length){
    const summary=el('section',undefined,'review-flags');
    summary.append(el('h4',best.failed?'충족하지 못한 조건과 확인 사항':'제안 전 확인 사항'));
    const list=el('ul');
    for(const c of issues.slice(0,5))list.append(el('li',c.label+' · '+(c.comparisonBasis?'DNS Express 참고값으로 비교했습니다. 실제 GSLB 성능은 별도로 확인하세요.':c.explanation||c.reason||'시험 조건을 확인하세요.')));
    if(issues.length>5)list.append(el('li','나머지 '+(issues.length-5)+'개 조건은 아래 비교표에서 확인하세요.'));
    if(best.reviewRequirements.length)list.append(el('li','수치 비교에서 제외한 기능·문구 '+best.reviewRequirements.length+'건도 검토하세요.'));
    summary.append(list);card.append(summary);
  }
  if(difference)card.append(difference);
  if(gslbList)card.append(gslbList);
  if(update){
   const previousFilter=[...stats.children].find(button=>button.dataset.status===update.filter);
   if(previousFilter&&!previousFilter.disabled)previousFilter.click();
   card.append(inlineOutcome(best,update));
  }
  card.append(heading,checks);
  const review=renderReview(best.reviewRequirements);if(review)card.append(review);
  const allModels=el('details',undefined,'model-comparison');allModels.append(el('summary',`전체 모델 ${evaluations.length}개 비교`));
  const table=el('table'),head=el('tr');for(const title of ['모델','구분','수치상 충족','미충족','수치 확인'])head.append(el('th',title));table.append(head);
  for(const e of evaluations){const tr=el('tr');const device=el('td');
   device.append(deviceButton(e.model,e.numericCandidate?'수치상 후보':'비교용 모델',true));
   tr.append(device,el('td',e.numericCandidate?(e.checks.some(c=>c.conditionPending)?'조건부 후보':'수치상 후보'):e.failed?'미충족':'추가 검토'),el('td',String(e.passed)),el('td',String(e.failed)),el('td',String(e.unknown)));table.append(tr);}
  const scroll=el('div',undefined,'scroll');scroll.append(table);allModels.append(scroll);
  for(const e of evaluations.slice(1)){
   const d=el('details');d.append(el('summary',e.model.model+' · 항목별 비교'));
   d.addEventListener('toggle',()=>{if(d.open&&d.childElementCount===1)d.append(renderChecks(e,group));});
   allModels.append(d);
  }card.append(allModels);
  const competition=competitorTable(best.model.model);if(competition)card.append(competition);
  const report=el('textarea');report.className='report';report.readOnly=true;report.value=reportText(group,best);report.setAttribute('aria-label',group.name+' 검토 문구');
  const reportDetail=el('details',undefined,'report-details');reportDetail.append(el('summary','검토 문구 내보내기'));
  const copy=el('button','검토 문구 복사','subtle');copy.type='button';copy.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(report.value);copy.textContent='복사됨';}catch{report.focus();report.select();copy.textContent='선택된 문구를 Ctrl+C로 복사하세요';}});reportDetail.append(copy,report);card.append(reportDetail);return card;
}
function summaryVerdict(best){
 if(!best?.checks.length)return {tone:'unknown',label:'비교할 수치 없음'};
 if(!best.numericCandidate)return best.failed
  ?{tone:'fail',label:'전체 수치 충족 모델 없음'}
  :{tone:'unknown',label:'충족 여부 확인 필요'};
 if(best.checks.some(c=>c.conditionPending)||best.reviewRequirements.length)
  return {tone:'unknown',label:'수치상 후보 · 추가 확인 필요'};
 return {tone:'pass',label:'수치상 우선 검토 후보'};
}
function renderResultIndex(){
 const index=$('result-index'),cards=$('result-groups').children;
 index.replaceChildren();index.hidden=state.groups.length<2;
 if(index.hidden)return;
 const byGroup=new Map(state.evaluations.map(({group,evaluations})=>[group,evaluations[0]]));
 state.groups.forEach((group,i)=>{
  const best=byGroup.get(group);
  const verdict=group.kind==='log'?{tone:'unknown',label:'로그서버 별도 검토'}:summaryVerdict(best);
  const button=el('button',undefined,'group-jump subtle '+verdict.tone);
  button.type='button';
  button.append(el('span',group.name),el('strong',best?.numericCandidate&&best.checks.length?best.model.model:verdict.label));
  if(best?.numericCandidate&&best.checks.length)button.append(el('small',verdict.label));
  else if(best?.checks.length)button.append(el('small','비교 모델 기준 미충족 '+best.failed+'건 · 확인 필요 '+best.unknown+'건'));
  button.addEventListener('click',()=>{
   const title=cards[i].querySelector('h3');
   title.tabIndex=-1;title.focus({preventScroll:true});cards[i].scrollIntoView({block:'start'});
  });
  if(best?.numericCandidate){
   const preview=modelPhoto(best.model,true);
   if(preview){preview.alt='';button.append(preview);}
  }
  index.append(button);
 });
}
function compare(){
 if($('compare').disabled)return;
 if(!$('results').hidden){showSection($('results'));return;}
 const catalogue=normalizeCatalogue(state.reference,$('include-excluded').checked),host=$('result-groups');host.replaceChildren();state.evaluations=[];
 for(const group of state.groups){
  const evaluations=group.kind==='log'?[]:rankModels(catalogue.models,group.requirements);
  if(group.kind!=='log')state.evaluations.push({group,evaluations});
  host.append(renderGroupResult(group,evaluations));
 }
 renderResultIndex();$('results').hidden=false;syncProgress();showSection($('results'));
}
$('requirements').addEventListener('input',()=>{invalidateDraft();message('입력이 변경되었습니다. 다시 추출해 주세요.');});
function replaceInput(value){
 const input=$('requirements');
 if(input.value.trim()&&input.value!==value&&!confirm(value?'입력한 내용을 예시로 바꿀까요?':'입력한 내용과 비교 결과를 지울까요?'))return;
 input.value=value;invalidateDraft();prompts.clear();$('draft-groups').replaceChildren();$('result-groups').replaceChildren();
 message(value?'예시를 입력했습니다. 요구 수치 추출을 눌러 주세요.':'');input.focus();
}
$('example').addEventListener('click',()=>replaceInput(presets[$('preset').value]));
$('clear').addEventListener('click',()=>replaceInput(''));
for(const a of document.querySelectorAll('nav a')){
 a.addEventListener('click',()=>{const target=$(a.hash.slice(1));if(target?.tagName==='DETAILS')target.open=true;});
}
if(['#criteria','#reference-panel'].includes(location.hash))$(location.hash.slice(1)).open=true;
$('include-excluded').addEventListener('change',invalidateResults);
$('parse').addEventListener('click',()=>{try{invalidateResults();state.groups=parseGroups($('requirements').value);if(state.groups.reduce((n,g)=>n+g.requirements.length,0)>600)throw new Error('한 번에 최대 600개 항목까지 비교할 수 있습니다. 장비별로 나눠 주세요.');if(!state.groups.length)throw new Error('추출할 요구조건이 없습니다.');renderDraft();message('수치 요구조건을 추출했습니다.');showSection($('draft'));}catch(e){state.groups=[];$('draft').hidden=true;syncProgress();message(e.message);}});
$('compare').addEventListener('click',()=>{try{compare();}catch(e){message(e.message);}});
$('file').addEventListener('change',async()=>{
 const file=$('file').files[0];if(!file)return;$('file').disabled=true;invalidateDraft();const generation=state.fileGeneration;message('브라우저에서 파일을 읽는 중입니다…');$('parse').disabled=true;
 try{const result=await extractFile(file,{encoding:$('encoding').value});if(generation!==state.fileGeneration){message('원문이 변경되어 파일 자동 반영을 취소했습니다. 다시 선택해 주세요.');return;}
  if(!result.text.trim())throw new Error('요구사항 텍스트가 없습니다.');const text=[$('requirements').value,result.text].filter(Boolean).join('\n');if(text.length>250000)throw new Error('추출 텍스트가 너무 많습니다. 필요한 페이지만 분리하세요.');$('requirements').value=text;invalidateDraft();message(['기존 입력 뒤에 파일 내용을 추가했습니다. 원문을 확인한 뒤 추출하세요.',...result.warnings].join('\n'));
 }catch(e){message(e.message);}finally{$('file').value='';$('file').disabled=false;$('parse').disabled=!state.reference;}
});
$('export').addEventListener('click',()=>{
 const data={format:'f5-rfq-review-v2',createdAt:new Date().toISOString(),notice:'등록수치 비교이며 최종 제품 적합성 확정 아님',input:$('requirements').value,results:state.evaluations};
 const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})),a=el('a');a.href=url;a.download='rfq-review.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
try{
 const response=await fetch('./data/catalogue.json',{cache:'no-cache'});if(!response.ok)throw new Error(`HTTP ${response.status}`);state.reference=await response.json();const c=normalizeCatalogue(state.reference);
 $('catalogue-status').textContent=`등록 ${c.models.length+c.excluded.length}개 모델 · 기본 비교 ${c.models.length}개 · 장비 1대 기준`;
 $('source-status').textContent=`기준 파일: ${(c.sources??[]).map(s=>s.name??s.type).join(' / ')||'data/reference_data.json'}. rSeries 성능표 대조일 2026-12-28 · DNS와 타사 수치는 기존 등록 자료입니다.`;
 if(state.reference.fixture)$('catalogue-status').textContent='시험용 샘플 데이터입니다. 실제 제안에 사용하지 마세요.';
 renderCatalogue();$('parse').disabled=false;
}catch(e){state.reference=null;$('catalogue-status').textContent='장비 기준 데이터를 불러오지 못했습니다.';message(`빌드 결과의 data/catalogue.json을 확인하세요 (${e.message}).`);}
