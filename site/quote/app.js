(() => {
  'use strict';
  const $ = id=>document.getElementById(id);
  const esc = v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const nf = (v,d=0)=>v==null || !Number.isFinite(v) ? '—' :
    v.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d});
  const money = v=>nf(v)+'원';
  const price = p=>p.valid ? money(p.sum) : '입력 대기';
  const letter = i=>String.fromCharCode(65+i)+'안';
  const kinds = {hw:'기준',service:'유지보수',power:'전원',license:'라이선스',optics:'광모듈',other:'기타'};
  const modes = {one:'단독',as:'Active-Standby',aa:'Active-Active',custom:'직접 구성'};
  const seed = JSON.parse($('seed').textContent);
  const num = s=>{
    const v=String(s).trim().replace(/^[₩$]\s*/,'').replace(/%$/,'');
    if (!/^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(v)) return null;
    const n=Number(v.replaceAll(',',''));
    return Number.isFinite(n) ? n : null;
  };
  const blankLine=(kind='hw',qty=1)=>({kind,sku:'',desc:'',list:null,qty,dc:null,rate:null});
  const blank=(name='새 구성')=>({name,ha:'one',lines:[blankLine()]});
  const byBundle=b=>({...structuredClone(b),ha:b.lines.every(l=>l.qty===1)?'one':'custom'});
  let bundles=[], index=0, state, result, dirty=false;
  let catalog=seed?.catalog||[], effective=seed?.effective||'';
  let skuIndex,finder;
  const findSKU=sku=>skuIndex.get(sku.trim().toUpperCase());
  const labelPrice=x=>x.rate!=null ? '정가의 '+x.rate+'%' : x.list==null ? '가격 확인 필요' : '$'+nf(x.list,2);
  const typeOf=x=>x.rate!=null||/-SVC-/.test(x.sku)?'service':/-UPG-(AC|DC)-/.test(x.sku)?'power':/-ADD-/.test(x.sku)?'license':'other';
  function showBook(){
    const products=catalog.length?catalog:window.publicModels;
    finder=window.createProductFinder(products);
    $('families').innerHTML=['LTM','DNS','APM','WAF','AFM','SSLO','XC','NGINX'].filter(key=>finder(key).length).map(key=>'<button data-term="'+key+'">'+key+'</button>').join('');
    skuIndex=new Map(products.map(x=>[x.sku.toUpperCase(),x]));
    const loaded=catalog.length>0;
    $('searchBook').hidden=$('compareBook').hidden=!loaded;
    $('openBook').textContent=loaded?'가격표 교체':'정가 자동 입력';
    $('openBook').className=loaded?'':'primary';
    if(!loaded)return;
    $('bookTitle').textContent='APAC 가격표 · '+nf(catalog.length)+'개 SKU';
    $('bookInfo').textContent=effective+' 적용 · USD 정가 기준 · 할인율은 거래 조건에 맞게 입력하세요.';
  }
  // The main search, row editor and expanded catalogue share one selection path.
  const destination = target=>{
    if(target!=null)return target;
    const rows=current().lines;
    const available=rows.findIndex(row=>!row.sku.trim()&&row.list==null&&row.rate==null);
    return available<0?rows.length:available;
  };
  const isBlocked = (item,j)=>j>=100 || (!j&&item.rate!=null);
  function choose(x,target=null,typing=false) {
    const p=current(),j=destination(target);
    if(isBlocked(x,j))return;
    const old=p.lines[j],same=old && findSKU(old.sku)===x;
    if(!typing && old?.sku && !same && !confirm('선택한 품목으로 이 행을 교체하고 할인율을 비울까요? 다른 행의 구성과 요율 연동도 확인하세요.'))return;
    if(x.rate!=null && !confirm('기준 품목 '+(p.lines[0].sku||'미입력')+'의 정가에 '+x.rate+'%를 적용할까요? 요율의 적용 대상을 확인하세요.'))return;
    const keepList=same && old.list!=null && old.rate==null && x.rate==null;
    const keepDiscount=same || !old?.sku?.trim() || typing && old?.list==null;
    const line={kind:j===0?'hw':typeOf(x),sku:x.sku,desc:x.desc,qty:old?.qty||p.lines[0].qty||1,
      list:keepList?old.list:x.list,rate:x.rate,dc:keepDiscount?(old?.dc??null):null};
    if(j===0){
      p.model='';
      const template=bundles.find(b=>b.lines[0].sku===x.sku);
      if(template)for(const k of ['model','edition','ccu','sessions','swg'])p[k]=template[k];
      if(!p.name||['새 구성','기본 구성','가져온 구성'].includes(p.name)||/^r\d+(?:-D[FS])?$/i.test(p.name)||p.name===old?.sku||p.autoName)
        {p.name=template?.name||x.sku;p.autoName=true;}
    }
    p.lines[j]=line;
    if($('popup').open)$('popup').close();
    $('quick').value='';closeResults();changed(true);
    const field=line.list==null&&line.rate==null?'list':'dc';
    $('grid').querySelector('[data-row="'+j+'"].'+field).focus();
  }
  function ranked(query,group=''){
    const selected=current().lines[0];
    const model=selected.model||current().model||selected.desc.match(/\br\d{4,5}(?:-D[FS])?\b/i)?.[0]||current().name;
    return finder(query,model,group);
  }
  let activeBox=null, visible=[], cursor=-1, selectedKind='',limit=40;
  function closeResults() {
    if(activeBox){
      activeBox.setAttribute('aria-expanded','false');
      activeBox.removeAttribute('aria-activedescendant');
    }
    activeBox=null;visible=[];cursor=-1;
    $('rowResults').hidden=$('quickResults').hidden=true;
  }
  function placeRow(){
    if(!activeBox||activeBox===$('quick'))return;
    if(!activeBox.isConnected)return closeResults();
    const bounds=activeBox.getBoundingClientRect(),pop=$('rowResults');
    const width=Math.min(window.innerWidth-22,660),height=window.innerHeight;
    if(bounds.bottom<0||bounds.top>height)return closeResults();
    const below=height-bounds.bottom-10,above=bounds.top-10;
    const up=below<260&&above>below;
    pop.style.width=width+'px';
    pop.style.left=Math.max(10,Math.min(bounds.left,window.innerWidth-width-10))+'px';
    $('rowList').style.maxHeight=Math.max(70,Math.min(305,(up?above:below)-55))+'px';
    pop.style.top=(up?Math.max(4,bounds.top-pop.offsetHeight-5):bounds.bottom+5)+'px';
  }
  function suggest(input,reset=true){
    const query=input.value.trim();
    if(!query)return closeResults();
    if(reset){selectedKind='';limit=40;}
    const main=input===$('quick'),prefix=main?'quick':'row';
    const target=main?null:Number(input.dataset.row);
    const j=destination(target);
    if(activeBox!==input)closeResults();
    activeBox=input;cursor=-1;
    input.removeAttribute('aria-activedescendant');input.setAttribute('aria-expanded','true');
    const hits=ranked(query);
    if(main){
      const counts=new Map([['',hits.length]]);
      for(const h of hits)counts.set(h.kind,1+(counts.get(h.kind)||0));
      $('quickFilters').innerHTML=hits.length?[...counts].map(([name,n])=>'<button data-filter="'+esc(name)+'" aria-pressed="'+(selectedKind===name)+'">'+(name||'전체')+' '+nf(n)+'</button>').join(''):'';
    }
    const matches=selectedKind?hits.filter(x=>x.kind===selectedKind):hits;
    visible=matches.slice(0,main?limit:40);
    const list=$(prefix+'List');
    list.innerHTML=visible.map(({item:x,kind},i)=>{
      const blocked=isBlocked(x,j);
      const action=blocked?(j>=100?'수량 제한':'기준 품목 필요'):!j?'기준 품목 선택':main?'품목 추가':'선택';
      return '<div role="option" id="'+prefix+'Opt'+i+'" aria-selected="false" aria-disabled="'+blocked+'" data-result="'+i+'"><div><strong>'+esc(x.sku)+'</strong><small>'+esc(kind)+'</small><div>'+esc(x.desc)+'</div></div><span>'+esc(catalog.length?labelPrice(x):'정가 직접 입력')+'</span><b>'+action+'</b></div>';
    }).join('');
    $(prefix+'Status').textContent=matches.length?(nf(matches.length)+'개 중 '+nf(visible.length)+'개 표시 · ↑↓ 이동 · Enter 선택'+(!main && matches.length>visible.length?' · 모델명으로 좁혀 보세요.':'')):
      (catalog.length?'일치하는 제품이 없습니다. 모델명이나 제품 코드를 확인하세요.':'공개 목록에 없습니다. 다른 제품은 가격표를 불러와 검색하세요.');
    $('moreResults').hidden=!main||visible.length>=matches.length;
    $(prefix+'Results').hidden=false;
    if(reset)list.scrollTop=0;
    if(!main)placeRow();
  }
  function selectResult(i){
    const hit=visible[i];if(!hit||!activeBox)return;
    const main=activeBox===$('quick');
    choose(hit.item,main?null:Number(activeBox.dataset.row),!main);
  }
  function navigate(event){
    if(event.isComposing||event.keyCode===229)return;
    if(event.key==='Escape'){event.preventDefault();closeResults();return;}
    if(event.key==='Tab'){closeResults();return;}
    if(!['ArrowDown','ArrowUp','Enter'].includes(event.key))return;
    if(!activeBox && event.key!=='Enter')suggest(event.target);
    if(!activeBox||activeBox!==event.target||!visible.length)return;
    event.preventDefault();
    if(event.key==='Enter'){selectResult(cursor===-1?0:cursor);return;}
    const list=activeBox===$('quick')?$('quickList'):$('rowList');
    const next=event.key==='ArrowDown'?1:-1;
    if(cursor>=0)list.children[cursor].setAttribute('aria-selected','false');
    cursor=cursor<0?(next===1?0:visible.length-1):(cursor+next+visible.length)%visible.length;
    const option=list.children[cursor];
    option.setAttribute('aria-selected','true');
    activeBox.setAttribute('aria-activedescendant',option.id);
    option.scrollIntoView({block:'nearest'});
  }
  for(const box of [$('quickList'),$('rowList')]){
    box.onclick=e=>{
      const node=e.target.closest('[data-result]');
      if(node)selectResult(Number(node.dataset.result));
    };
    box.onmousedown=e=>{if(e.target.closest('[data-result]'))e.preventDefault();};
  }
  $('quick').oninput=e=>suggest(e.target);
  $('quick').onkeydown=navigate;
  $('quick').onfocus=e=>{if(e.target.value)suggest(e.target);};
  $('quickFilters').onclick=e=>{
    if(e.target.hasAttribute('data-filter')){
      selectedKind=e.target.dataset.filter;limit=40;
      suggest($('quick'),false);$('quickList').scrollTop=0;
    }
  };
  $('moreResults').onclick=()=>{limit+=60;suggest($('quick'),false);};
  $('families').onclick=e=>{
    if(!e.target.dataset.term)return;
    const box=$('quick');box.value=e.target.dataset.term;box.focus();box.select();suggest(box);
  };
  $('grid').onkeydown=e=>{if(e.target.dataset.key==='sku')navigate(e);};
  document.addEventListener('pointerdown',e=>{
    if(activeBox && activeBox!==e.target && !e.target.closest('.quickPanel,#rowResults'))closeResults();
  });
  document.addEventListener('scroll',placeRow,true);
  window.addEventListener('resize',placeRow);
  function lookup(target=null) {
    const p=current(),groups=[...new Set(catalog.map(x=>x.group))];
    popup('SKU 검색', '<p>제품 코드, 모델명, 영문 설명으로 찾으세요. 품목 간 호환성, 계약 기간과 과금 단위는 별도로 확인하세요.</p>'+
     '<div class="query"><input id="q" type="search" aria-label="검색어" placeholder="모델명, SKU, 영문 설명"><select id="category" aria-label="제품군"><option value="">전체 제품군</option>'+
     groups.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select></div><p id="matches"></p><div id="hits"></div>');
    const query=$('q');
    query.value=target==null?'':p.lines[target].sku;
    function search(){
      const hits=ranked(query.value,$('category').value).map(x=>x.item);
      const limit=60;
      $('matches').textContent=nf(hits.length)+'개 일치'+(hits.length>limit?' · 처음 '+limit+'개 표시, 검색어를 추가하면 범위를 좁힐 수 있습니다.':'');
      $('hits').innerHTML=hits.slice(0,limit).map((x,i)=>{
        const replace=destination(target)===0;
        const disabled=isBlocked(x,destination(target));
        const action=replace?'기준 품목 선택':target==null?'품목 추가':'행 교체';
        return '<div class="hit"><div><b>'+esc(x.sku)+'</b><small>할인 분류 '+esc(x.category)+'</small><div>'+esc(x.desc)+'</div></div><strong>'+esc(labelPrice(x))+'</strong><button data-pick="'+i+'" '+(disabled?'disabled':'')+'>'+(disabled&&replace?'기준 품목 필요':action)+'</button></div>';
      }).join('');
      $('hits').scrollTop=0;
      $('hits').onclick=e=>{
        if(!e.target.hasAttribute('data-pick'))return;
        choose(hits[+e.target.dataset.pick],target);
      };
    }
    query.oninput=$('category').onchange=search;search();query.select();
  }
  // The offline file is treated as text. Only its data block is read, never executed.
  function readLocalPrices(text) {
    const marker='<script type="application/json" id="seed">';
    const start=text.indexOf(marker),end=text.indexOf('<'+'/script>',start+marker.length);
    const fail=()=>{throw Error('내부용 견적 HTML 또는 APAC 가격표 XLSX 파일을 선택하세요.');};
    if(start<0||end<0)fail();
    const data=JSON.parse(text.slice(start+marker.length,end));
    if(!Array.isArray(data?.catalog)||!data.catalog.length||data.catalog.length>25000||
       typeof data.effective!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(data.effective))fail();
    const seen=new Set();
    const rows=data.catalog.map(x=>{
      if(!x||typeof x.sku!=='string'||!/^[A-Z0-9][A-Z0-9_.+-]{0,99}$/i.test(x.sku)||
         seen.has(x.sku.toUpperCase())||![x.desc,x.group,x.sub,x.category].every(v=>typeof v==='string'&&v.length>0&&v.length<=1000)||
         !(x.list===null||Number.isFinite(x.list)&&x.list>0&&x.list<=1e9)||
         !(x.rate===null||Number.isFinite(x.rate)&&x.rate>0&&x.rate<=100&&x.list===null))fail();
      seen.add(x.sku.toUpperCase());
      const {sku,desc,list,rate,group,sub,category}=x;
      return {sku,desc,list,rate,group,sub,category};
    });
    return {effective:data.effective,catalog:rows};
  }
  function fillMissingPrice(line){
    if(!catalog.length||line.list!=null||line.rate!=null)return false;
    const source=findSKU(line.sku);
    if(!source || source.rate!=null || !(source.list>0))return false;
    line.list=source.list;
    if(!line.desc.trim() || /^BIG-IP r\d+(?:-D[FS])?$/i.test(line.desc))line.desc=source.desc;
    return true;
  }
  function fillPlans(){
    let filled=0,unpriced=0;
    for(const p of state.plans)for(const l of p.lines){
      if(fillMissingPrice(l))filled++;
      if(l.sku.trim() && l.list==null && l.rate==null)unpriced++;
    }
    $('priceInfo').textContent=(filled?'전체 구성안의 빈 정가 '+filled+'건을 채웠습니다. 수량과 할인율은 유지했습니다.':'')+
      (unpriced?' 정가나 적용 요율을 확인할 품목이 '+unpriced+'건 있습니다.':'');
    if(filled)dirty=true;
  }
  function connectPrices(data){
    catalog=data.catalog;effective=data.effective;showBook();
    fillPlans();draw();
    const mismatch=current().lines.some(l=>{
      const x=findSKU(l.sku);
      if(!x)return false;
      return l.rate==null?l.list!=null&&x.list!=null&&x.list!==l.list:
        x.rate!=null&&x.rate!==l.rate;
    });
    if(mismatch)compareBook();
    else if(!current().lines.some(l=>l.sku))$('quick').focus();
  }
  function compareBook(){
    const plan=current(), updates=[];
    const rows=plan.lines.map((l,i)=>{
      const item=findSKU(l.sku),old=l.rate!=null?'정가의 '+l.rate+'%':l.list!=null?'$'+nf(l.list,2):'미입력';
      let note='일치',eligible=false;
      if(!item)note='미등록';
      else if(item.rate==null && item.list==null)note='가격 확인 필요';
      else if((l.rate!=null)!==(item.rate!=null))note='요율 기준 확인';
      else if(l.rate!=null?l.rate!==item.rate:l.list!==item.list){note='갱신 가능';eligible=true;}
      if(eligible)updates.push([l,item]);
      return '<tr><td>'+esc(l.sku||'미입력')+'</td><td>'+esc(old)+'</td><td>'+esc(item?labelPrice(item):'—')+'</td><td>'+note+'</td></tr>';
    });
    popup('현재 구성안 정가 대조','<p>정가를 갱신하면 해당 품목과 연동된 유지보수 금액도 다시 계산합니다. 수량과 할인율은 유지합니다.</p><div class="scroll"><table><thead><tr><th>SKU</th><th>입력값</th><th>가격표</th><th>상태</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></div>',updates.length?[[updates.length+'개 정가 갱신',()=>{
      for(const [l,item] of updates){l.list=item.list;l.rate=item.rate;}
      $('popup').close();changed(true);
    }]]:[]);
  }
  $('compareBook').onclick=compareBook;
  $('searchBook').onclick=()=>lookup();
  $('openBook').onclick=$('linkPrices').onclick=()=>$('file').click();
  showBook();
  function fromWorkbook(source) {
    bundles=source.bundles;
    return {title:'BIG-IP APM 도입',client:'',fx:source.fx,fee:source.fee,margin:source.margin,step:1000,
      plans:bundles.slice(0,2).map(byBundle)};
  }
  if(seed) {
    $('back').hidden=true;
    document.title='F5 견적 구성 | 내부용';
    $('mode').textContent='내부용 · SKU와 매입 조건이 포함된 파일입니다. 외부에 공유하지 마세요.';
    state=fromWorkbook(seed);state.title='';state.plans=[blank('기본 구성')];
  } else {
    const m=location.hash.slice(1).match(/^r\d{4,5}(?:-(?:DF|DS))?$/i)?.[0];
    state={title:'',client:'',fx:null,fee:null,margin:null,step:1000,plans:[blank(m||'기본 구성')]};
    if(m)state.plans[0].lines[0].desc='BIG-IP '+m;
  }
  const current = ()=>state.plans[index];
  const chosen = ()=> $('scope').value==='all' ? result.plans : [result.plans[index]];
  function popup(title,body,buttons=[]) {
    $('heading').textContent=title;
    $('body').innerHTML=body;
    $('buttons').replaceChildren();
    for(const [text,fn] of buttons){
      const b=document.createElement('button'); b.textContent=text; b.onclick=fn;
      if(text===buttons.at(-1)[0])b.className='primary';
      $('buttons').append(b);
    }
    $('popup').showModal();
  }
  $('close').onclick=()=>$('popup').close();
  function draw() {
    closeResults();
    const p=current();
    for(const id of ['client','title','fx','fee','margin','step'])$(id).value=state[id]??'';
    $('name').value=p.name;
    $('templates').hidden=!bundles.length;
    $('template').innerHTML='<option value="">표준 구성 선택</option>'+bundles.map((b,i)=>'<option value="'+i+'">'+esc(b.name)+'</option>').join('');
    $('template').value=String(bundles.findIndex(b=>b.lines[0].sku===p.lines[0].sku));
    if($('template').selectedIndex<0)$('template').value='';
    $('ha').value=p.ha;
    $('remove').disabled=state.plans.length===1;
    $('add').disabled=$('clone').disabled=state.plans.length>=12;
    $('insert').disabled=p.lines.length>=100;
    const cols=[['품목 / SKU','제품 설명'],['수량','Qty'],['정가','USD'],['할인율','D/C %'],['매입단가','Net USD'],['매입합계','Total USD'],['환산단가','원'],['제안단가','원'],['제안금액','원'],['','']];
    const head=cols.map(([k,v])=>'<th>'+k+'<small>'+v+'</small></th>').join('');
    const body=p.lines.map((line,i)=>{
      const field=(k,label,hint='',max=20)=>'<input '+(k==='sku'?'role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="rowList" spellcheck="false" autocomplete="off"':'')+' data-row="'+i+'" data-key="'+k+'" class="'+k+'" maxlength="'+max+'" aria-label="'+(i+1)+'행 '+label+'" placeholder="'+hint+'" '+(['sku','desc'].includes(k)?'':'inputmode="decimal"')+' value="'+esc(line[k])+'">';
      const service=line.kind==='service';
      const linked=service && line.rate!=null;
      const calc=k=>'<span id="'+k+i+'">—</span>';
      let product='<div class="product"><span>'+kinds[line.kind]+'</span>'+field('sku','제품 코드','LTM, DNS 또는 SKU',100)+(catalog.length?'<button data-find="'+i+'" aria-label="'+(i+1)+'행 SKU 검색">검색</button>':'')+'</div>'+field('desc','제품 설명','제품 설명 입력',1000);
      if(service)product+='<div class="service"><label class="flex"><input type="checkbox" data-link="'+i+'" '+(linked?'checked':'')+'>기준 품목 정가 연동</label>'+(linked?field('rate','유지보수 요율')+' %':'')+'</div>';
      const cells=[product,field('qty','수량'),linked?calc('list'):field('list','정가','USD'),field('dc','할인율','%'),...['net','total','krw','unit','amount'].map(calc),
        i?'<button class="delete" data-del="'+i+'" aria-label="'+(i+1)+'행 삭제">×</button>':''];
      return '<tr>'+cells.map((c,j)=>'<td data-label="'+(j&&j<9?cols[j][0]+' '+cols[j][1]:'')+'">'+c+'</td>').join('')+'</tr>';
    }).join('');
    $('grid').innerHTML='<table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table>';
    update();
  }
  function update() {
    result=window.quoteCalc(state);
    const p=result.plans[index], a=result.plans[0];
    const diff=q=>q.valid && a.valid ? (q.sum>a.sum?'+':'')+money(q.sum-a.sum) : '—';
    $('active').textContent=letter(index);
    $('heroPrice').textContent=price(p);
    const next=result.plans[1];
    $('diff').textContent=index?'A안 대비 '+diff(p):next?'B안 − A안　'+diff(next):p.valid?p.lines.length+'개 품목 · '+nf(p.lines[0].qty)+'대':'수량과 단가를 입력하세요';
    const missing=['fx','fee','margin'].some(k=>state[k]==null);
    $('notice').textContent=result.ok ? '' : missing?'환율과 두 비율을 모두 입력하세요. 적용하지 않는 비율은 0으로 입력합니다.':'환율은 0보다 커야 하며 부대비용률과 마진율의 합은 100% 미만이어야 합니다.';
    $('notice').className=missing?'':'error';
    $('tabs').innerHTML=result.plans.map((q,i)=>'<button data-plan="'+i+'" aria-pressed="'+(index===i)+'">'+letter(i)+' · '+esc(q.name)+'<span>'+price(q)+'</span></button>').join('');
    const cap=n=>n==null?'미기재':nf(n);
    $('capacity').innerHTML=(p.model?'<strong>'+esc(p.model)+' · 1대 기준</strong><span>'+esc(p.edition)+' CCU　'+cap(p.ccu)+'</span><span>Max Access Sessions　'+cap(p.sessions)+'</span><span>Max SWG　'+cap(p.swg)+'</span>':'<span>제품 코드 칸에서도 제품명으로 검색할 수 있습니다. 할인 없는 품목은 0%로 입력하세요.</span>')+
      (p.ha==='as'||p.ha==='aa'?'<strong>이중화 · CCU와 세션은 단순 합산하지 않습니다.</strong>':'');
    p.lines.forEach((l,i)=>{
      for(const k of ['list','net','total','krw','unit','amount'])if($(k+i))$(k+i).textContent=nf(l[k],['list','net','total'].includes(k)?2:0);
    });
    const blankPrices=p.lines.filter(l=>l.sku.trim()&&l.list==null&&l.rate==null);
    $('needPrices').hidden=catalog.length>0||!blankPrices.length;
    if(!$('needPrices').hidden)$('needText').textContent='정가가 비어 있는 품목 '+blankPrices.length+'개 · 가격표를 선택하면 일치하는 SKU의 USD 정가를 채웁니다.';
    const bad=p.lines.map((l,i)=>l.valid?null:i+1).filter(Boolean);
    $('warning').className='error';
    $('warning').textContent=!p.name.trim()?'구성안 이름을 입력하세요.':!result.ok?'':bad.length?bad.join(', ')+'행의 SKU, 수량, 정가와 할인율을 확인하세요.':!p.valid?'계산 가능한 금액 범위를 초과했습니다.':p.lines.some(l=>!l.unit)?'제안단가가 0원인 품목이 있습니다.':p.profit<0?'예상 이익이 음수입니다. 반올림 단위를 확인하세요.':'';
    const deviations=catalog.length?p.lines.filter(l=>{
      if(!l.sku)return false;
      const x=findSKU(l.sku);
      return !x||(x.rate==null?x.list==null||l.rate!=null||l.list!==x.list:l.rate!==x.rate);
    }).length:0;
    if(deviations)$('warning').textContent+='　가격표와 대조가 필요한 품목 '+deviations+'개';
    const usdReady=p.lines.length>0 && p.lines.every(l=>l.sku.trim() && l.list!=null && l.list>=0 && l.dc!=null && l.dc>=0 && l.dc<=100 && Number.isInteger(l.qty) && l.qty>0 && Number.isFinite(l.total));
    const metrics=[['매입합계 (USD)','$'+nf(p.usd,2),usdReady],['환산 원가',money(p.cost),usdReady&&state.fx>0],['부대비용',money(p.extra),p.valid],['예상 이익',money(p.profit),p.valid],['실제 마진율',p.actual==null?'—':nf(p.actual,2)+'%',p.valid]];
    $('metrics').innerHTML=metrics.map(([label,value,ready])=>'<div><span>'+label+'</span><strong>'+(ready?value:'—')+'</strong></div>').join('');
    $('comparison').innerHTML='<table><thead><tr><th>구성안</th><th>구성</th><th>기준 수량</th><th>환산 원가</th><th>예상 이익</th><th>제안금액</th><th>A안 대비</th></tr></thead><tbody>'+result.plans.map((q,i)=>'<tr class="'+(i===index?'selected':'')+'"><td><button class="link" data-plan="'+i+'">'+letter(i)+' · '+esc(q.name)+'</button></td><td>'+modes[q.ha]+'</td><td>'+nf(q.lines[0].qty)+'</td><td>'+(q.valid?money(q.cost):'—')+'</td><td>'+(q.valid?money(q.profit):'—')+'</td><td class="money">'+price(q)+'</td><td>'+(i?diff(q):'기준')+'</td></tr>').join('')+'</tbody></table>';
    for(const id of ['email','preview','internal','customer'])$(id).disabled=!chosen().every(q=>q.valid);
    $('print').innerHTML=chosen().every(q=>q.valid)?paper(output()):'입력 항목을 확인한 뒤 인쇄하세요.';
  }
  function changed(redraw=false){$('priceInfo').textContent='';dirty=true;redraw?draw():update();}
  for(const id of ['client','title','fx','fee','margin','name','step']){
    $(id).oninput=e=>{
      const s=e.target.value;
      if(id==='name'){current().name=s;current().autoName=false;}
      else state[id]=['client','title'].includes(id)?s:num(s);
      changed();
    };
  }
  $('scope').onchange=update;
  for(const id of ['tabs','comparison'])$(id).onclick=e=>{
    const b=e.target.closest('[data-plan]');if(!b)return;
    index=Number(b.dataset.plan);draw();
    if(id==='comparison')$('tabs').scrollIntoView({block:'center'});
  };
  $('template').onchange=e=>{
    if(!e.target.value)return;
    const b=bundles[Number(e.target.value)],p=current();
    if(p.lines.some(l=>l.sku||l.list!=null)&&!confirm('현재 안의 품목을 선택한 표준 구성으로 교체할까요? 다른 구성안은 유지됩니다.'))return draw();
    const q=byBundle(b);q.autoName=true;
    if(['as','aa'].includes(p.ha)){
      q.ha=p.ha;
      for(const l of q.lines)l.qty=2;
    }
    state.plans[index]=q;changed(true);
  };
  $('ha').onchange=e=>{
    const p=current(),mode=e.target.value;
    if(mode!=='custom'){
      const n=mode==='one'?1:2;
      if((p.ha==='custom'||p.lines.some(l=>!['hw','power','service'].includes(l.kind)))&&!confirm('모든 품목을 각각 '+n+'개로 바꿀까요? 별도 수량이 필요한 품목은 변경 후 조정하세요.'))return draw();
      p.lines.forEach(l=>l.qty=n);
    }
    p.ha=mode;changed(true);
  };
  $('grid').oninput=e=>{
    const {row,key}=e.target.dataset;
    if(!key)return;
    const p=current(),l=p.lines[Number(row)];
    if(key==='sku' && findSKU(l.sku) && l.sku.trim().toUpperCase()!==e.target.value.trim().toUpperCase()){
      const pos=e.target.selectionStart;
      l.list=null;l.dc=null;l.rate=null;l.desc='';l.sku=e.target.value;
      fillMissingPrice(l);
      if(+row===0)p.model='';
      changed(true);
      const box=$('grid').querySelector('[data-row="'+row+'"].sku');
      box.focus();box.setSelectionRange(pos,pos);suggest(box);return;
    }
    l[key]=['sku','desc'].includes(key)?e.target.value:num(e.target.value);
    if(key==='sku' && fillMissingPrice(l)){
      const tr=e.target.closest('tr');
      tr.querySelector('.list').value=l.list;
      tr.querySelector('.desc').value=l.desc;
    }
    if(key==='rate' && l.rate==null)l.rate='';
    if(key==='qty' && Number(row)===0){p.ha='custom';$('ha').value='custom';}
    if(key==='sku' && Number(row)===0){p.model='';$('template').value='';}
    changed();
    if(key==='sku')suggest(e.target);
  };
  $('grid').onchange=e=>{
    const k=e.target.dataset.link;
    if(k==null)return;
    const l=current().lines[k];
    if(e.target.checked){l.rate='';l.list=null;}
    else {l.list=result.plans[index].lines[k].list;l.rate=null;}
    changed(true);
    if(e.target.checked)$('grid').querySelector('[data-row="'+k+'"].rate').focus();
  };
  $('grid').onclick=e=>{
    if(e.target.dataset.key==='sku' && !activeBox && e.target.value && !findSKU(e.target.value))suggest(e.target);
    if(e.target.hasAttribute('data-find'))return lookup(+e.target.dataset.find);
    if(e.target.dataset.del) {current().lines.splice(Number(e.target.dataset.del),1);changed(true);}
  };
  $('insert').onclick=()=>{
    const p=current();p.lines.push(blankLine($('kind').value,p.lines[0].qty||1));changed(true);
    $('grid').querySelector('tr:last-child .sku').focus();
  };
  $('add').onclick=()=>{state.plans.push(blank());index=state.plans.length-1;changed(true);$('name').select();};
  $('clone').onclick=()=>{
    const copy=structuredClone(current());copy.name=copy.name.slice(0,55)+' 복사';
    state.plans.push(copy);index=state.plans.length-1;changed(true);$('name').select();
  };
  $('remove').onclick=()=>{
    if(!confirm(letter(index)+'을 삭제할까요?'))return;
    state.plans.splice(index,1);index=Math.max(0,index-1);changed(true);
  };
  $('explain').onclick=()=>popup('계산 기준','<p><b>매입단가</b> = 달러 정가 × (1 − 품목 할인율)</p><p><b>환산단가</b> = 매입단가 × 환율</p><p><b>제안단가</b> = 환산단가 ÷ (1 − 부대비용률 − 목표 마진율)</p><p><b>제안금액</b> = 반올림한 제안단가 × 품목 수량</p><p><b>예상 이익</b> = 제안금액 합계 − 환산 원가 − 제안금액 합계 × 부대비용률</p><p>유지보수 정가는 기준 품목 정가에 요율을 곱하거나 직접 입력합니다. 기간별 과금과 추가 라이선스는 별도 품목으로 확인하세요.</p><p>달러는 소수 둘째 자리까지, 원화는 원 단위로 표시합니다. 중간값은 그대로 계산하고 제안단가에서 한 번만 반올림하므로 실제 마진율은 목표와 조금 다를 수 있습니다.</p>');
  $('paste').onclick=()=>{
    popup('엑셀에서 품목 가져오기','<p>Product · Desc. · Qty · List Price (USD) · D/C 순으로 다섯 열을 복사하세요. 할인율은 10 또는 10%처럼 입력하세요.</p><p>첫 행을 기준 품목으로 지정합니다. 붙여넣은 단가는 고정되며 유지보수는 기준 품목 연동으로 바꿀 수 있습니다.</p><textarea id="rows" aria-label="붙여넣을 품목" spellcheck="false" placeholder="SKU　제품 설명　수량　정가　할인율"></textarea><p class="negative" role="alert" id="error"></p>',[
      ['새 구성안에 적용',()=>{
        try{
          const lines=$('rows').value.split(/\r?\n/).filter(s=>s.trim()).map(s=>s.split('\t').map(t=>t.trim()));
          if(/^(product|sku|제품 코드)$/i.test(lines[0]?.[0]))lines.shift();
          if(!lines.length||lines.length>100||state.plans.length>=12)throw Error('구성안은 최대 12개, 품목은 안별로 1~100개까지 입력하세요.');
          const p=blank('가져온 구성');
          p.lines=lines.map(([sku,desc,qty,list,dc],i)=>{
            const kind=!i?'hw':/-SVC-|유지보수|support|service/i.test(sku+' '+desc)?'service':/-UPG-(AC|DC)-/i.test(sku)?'power':'other';
            const line={kind,sku,desc,qty:num(qty),list:num(list),dc:num(dc),rate:null};
            if(!sku||sku.length>100||desc?.length>1000||line.qty<1||!Number.isInteger(line.qty)||line.list==null||line.dc==null||line.dc>100)throw Error((i+1)+'번째 품목의 제품 코드, 수량, 달러 정가, 할인율을 확인하세요.');
            return line;
          });
          p.ha='custom';
          const target=current().lines;
          if(target.length===1 && !target[0].sku && target[0].list==null)state.plans[index]=p;
          else{state.plans.push(p);index=state.plans.length-1;}
          $('popup').close();changed(true);
        }catch(e){$('error').textContent=e.message;}
      }]
    ]);
  };
  function output(){
    const date=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
    const plans=chosen().map(p=>({...p,name:letter(result.plans.indexOf(p))+' · '+p.name+' ('+modes[p.ha]+')'}));
    return {title:state.title.trim()||'F5 제품 견적',client:state.client,date,fx:state.fx,margin:state.margin,fee:state.fee,step:state.step,plans};
  }
  function paper(info){
    return '<div class="paper"><h2>'+esc(info.title)+'</h2><p>'+esc(info.client?info.client+' 귀중　':'')+info.date+'　|　원화 · 부가세 별도</p>'+info.plans.map(p=>
      '<h3>'+esc(p.name)+'</h3><table><thead><tr><th>제품 코드</th><th>제품 설명</th><th>수량</th><th>제안단가</th><th>제안금액</th></tr></thead><tbody>'+
      p.lines.map(l=>'<tr><td>'+esc(l.sku)+'</td><td>'+esc(l.desc)+'</td><td>'+nf(l.qty)+'</td><td>'+nf(l.unit)+'</td><td>'+nf(l.amount)+'</td></tr>').join('')+
      '<tr><td colspan="4">구성 합계</td><td>'+money(p.sum)+'</td></tr></tbody></table>').join('')+'</div>';
  }
  $('preview').onclick=()=>popup('고객용 견적서',paper(output()),[['인쇄 / PDF 저장',()=>{$('popup').close();window.print();}]]);
  $('email').onclick=()=>{
    const info=output();
    const msg=['제목  [견적] '+info.title,'','안녕하세요.','','문의하신 '+info.title+' 관련 견적을 안내드립니다.','금액은 원화 기준이며 부가세는 별도입니다.',''];
    for(const p of info.plans){
      msg.push('■ '+p.name);
      for(const l of p.lines)msg.push('· '+l.sku+'  '+l.desc+'\n  '+money(l.unit)+' × '+nf(l.qty)+'개 = '+money(l.amount));
      msg.push('합계  '+money(p.sum),'');
    }
    msg.push('구성이나 수량 조정이 필요하시면 말씀 부탁드립니다.','','감사합니다.');
    popup('고객 안내 메일','<p>외부에 전달할 문구를 확인한 뒤 복사하세요. 메일이 자동 발송되지는 않습니다.</p><textarea id="draft" aria-label="고객 안내 메일 초안"></textarea><p id="copyStatus" role="status"></p>',[
      ['본문 복사',async()=>{
        $('draft').select();
        try{await navigator.clipboard.writeText($('draft').value);$('copyStatus').textContent='복사했습니다.';}
        catch{$('copyStatus').textContent='선택한 내용을 Ctrl+C로 복사하세요.';}
      }]
    ]);
    $('draft').value=msg.join('\n');
  };
  function download(blob,name){
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  for(const key of ['internal','customer'])$(key).onclick=()=>{
    const info=output(),customer=key==='customer';
    download(window.quoteExcel(info,customer),'F5-'+(customer?'고객용-견적':'내부용-원가')+'-'+info.date+'.xlsx');
  };
  $('save').onclick=()=>{
    const file={format:'f5-bom-v1',state};
    download(new Blob([JSON.stringify(file,null,2)],{type:'application/json'}),'F5-내부용-작업-'+output().date+'.json');
    dirty=false;
  };
  function validate(d) {
    const check=b=>{if(!b)throw Error('이 계산기에서 저장한 작업 JSON 파일인지 확인하세요.');};
    const str=(v,n)=>typeof v==='string' && v.length<=n;
    const value=v=>v===null || (typeof v==='number' && v>=0 && Number.isFinite(v));
    check(d?.format==='f5-bom-v1' && d.state);
    const s=d.state;
    check(str(s.title,90)&&str(s.client,60)&&[s.fx,s.fee,s.margin].every(value)&&[1,10,100,1000,10000].includes(s.step));
    check(Array.isArray(s.plans)&&s.plans.length&&s.plans.length<=12);
    for(const p of s.plans){
      check(str(p?.name,60)&&Object.hasOwn(modes,p.ha)&&typeof p.ha==='string'&&Array.isArray(p.lines)&&p.lines.length&&p.lines.length<=100);
      check(!p.model||str(p.model,40)&&str(p.edition,40)&&[p.ccu,p.sessions,p.swg].every(value));
      p.lines.forEach((l,i)=>{
        check(typeof l?.kind==='string'&&Object.hasOwn(kinds,l.kind)&&(i===0)===(l.kind==='hw'));
        check(str(l.sku,100)&&str(l.desc,1000)&&[l.qty,l.list,l.dc].every(value));
        check(l.rate===null || (l.kind==='service'&&(l.rate===''||value(l.rate))));
      });
    }
    return s;
  }
  $('load').onclick=()=>$('file').click();
  $('file').onchange=async()=>{
    const file=$('file').files[0];if(!file)return;
    $('file').value='';$('load').disabled=$('linkPrices').disabled=$('openBook').disabled=true;
    try {
      if(file.size>8*1024*1024)throw Error('8 MB 이하 파일만 지원합니다.');
      const xlsx=/\.xlsx$/i.test(file.name);
      const html=/\.html?$/i.test(file.name);
      const data=xlsx?await window.readQuoteXlsx(file):html?readLocalPrices(await file.text()):validate(JSON.parse(await file.text()));
      if((xlsx||html) && data.catalog){connectPrices(data);return;}
      if(xlsx && (data.bundles.length>500 || data.bundles.some(b=>b.lines.length>100)))throw Error('표준 구성 수 또는 품목 수가 너무 많습니다.');
      if(!confirm((xlsx?'표준 구성 '+data.bundles.length+'개를 불러옵니다. 처음 두 구성을 열고 나머지는 표준 구성에서 선택합니다. ':'')+'현재 작업 전체를 바꿀까요?'))return;
      state=xlsx?fromWorkbook(data):data;index=0;$('scope').value='one';dirty=false;
      if(catalog.length)fillPlans();
      draw();
    }catch(e){alert(e instanceof SyntaxError?'지원하는 견적 JSON, 가격표 XLSX 또는 내부용 HTML을 선택하세요.':e.message);}
    finally{$('load').disabled=$('linkPrices').disabled=$('openBook').disabled=false;}
  };
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  draw();
})();
