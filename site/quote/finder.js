(() => {
  'use strict';
  const normalize = value => String(value||'').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9가-힣]+/g,' ').trim();
  const compact = value => normalize(value).replaceAll(' ','');
  const aliases=[
    ['LTM','LOCAL TRAFFIC MANAGER','로컬 트래픽 매니저','엘티엠'],
    ['DNS','GTM','GSLB','GLOBAL TRAFFIC MANAGER','GLOBAL SERVER LOAD BALANCING','디엔에스'],
    ['APM','ACCESS POLICY MANAGER','제로 트러스트 액세스','에이피엠'],
    ['WAF','AWF','AWAF','ADVANCED WEB APPLICATION FIREWALL','WEB APPLICATION FIREWALL','웹방화벽'],
    ['AFM','ADVANCED FIREWALL MANAGER'],['SSLO','SSL ORCHESTRATOR'],
    ['PEM','POLICY ENFORCEMENT MANAGER'],['NGINX','NGX','엔진엑스'],
    ['XC','DISTRIBUTED CLOUD'],['VE','VIRTUAL EDITION','가상 에디션'],
    ['유지보수','PREMIUM SERVICE','STANDARD SERVICE','SUPPORT','SVC'],
    ['전원','POWER SUPPLY','파워'],['라이선스','LICENSE'],['구독','SUBSCRIPTION']
  ];
  const terms=new Map(aliases.flatMap(words=>words.map(word=>[compact(word),words])));
  function indexProduct(x) {
    const code=normalize(x.sku), description=normalize(x.desc);
    const direct=code+' '+description;
    const model=(description.match(/\bR(\d{4,5})(?:\s?(DS|DF))?\b/)||code.match(/\bR(\d{4,5})(?:\s?(DS|DF))?[BM]?\b/));
    const hardware=/^F5 BIG /.test(code)&&!!model&&!/\b(ADD ON|UPGRADE|SUBSCRIPTION)\b/.test(description);
    const kind=hardware?'rSeries':/^F5 (ADD|UPG)/.test(code)?'옵션·추가':/\b(VE|VIRTUAL EDITION)\b/.test(direct)?'VE':
      /^F5 XC /.test(code)?'XC':/^F5 VEL /.test(code)?'VELOS':/^F5 VPR /.test(code)?'VIPRION':/\bSUBSCRIPTION\b/.test(description)?'구독':x.rate!=null?'서비스':'기타';
    const flat=compact(direct),detail=normalize(x.sub+' '+x.group);
    return {item:x,code:compact(code),direct:' '+direct+' ',flat,detail,kind,model:model?.[1]||'',suffix:model?.[2]||''};
  }
  function queryTerms(q){
    return normalize(q)
      .replace(/\b(LTM|APM|DNS|GTM|GSLB|WAF|AWF|AWAF|AFM|SSLO|PEM)(R?\d{4,5})\b/g,'$1 $2')
      .split(' ').filter(Boolean).map(key=>{
        const model=key.match(/^R?(\d{4,5})(DS|DF)?$/);
        return {key,model,words:terms.get(key)};
      });
  }
  function match(item,part) {
    const {key,model,words}=part;
    if(model && (item.model || key.startsWith('R') || /[IR]\d{4,5}/.test(item.direct)))return item.model===model[1] && (!model[2]||model[2]===item.suffix)?0:-1;
    if(words){
      // A module mentioned only in a price-list section can be unrelated to the SKU.
      if(key==='VE' && item.kind==='VELOS')return -1;
      if(words.some(v=>item.direct.includes(' '+v+' ')))return 0;
      if(words.some(v=>v.length>=3 && item.direct.includes(' '+v)))return 1;
      if(words.some(v=>v.length>4&&item.flat.includes(compact(v))))return 1;
      return -1;
    }
    if(item.direct.includes(' '+key+' '))return 0;
    if(item.flat.includes(key))return 1;
    if(item.detail.includes(key))return 3;
    return -1;
  }
  const order=['rSeries','VE','XC','VELOS','VIPRION','구독','서비스','옵션·추가','기타'];
  const sortKey=new Intl.Collator('en',{numeric:true,sensitivity:'base'});
  window.createProductFinder=items=>{
    const records=items.map(indexProduct);
    return (query,preferred='',group='')=>{
      const literal=query.trim().toUpperCase(),exact=compact(query),hint=compact(preferred),parts=queryTerms(query);
      const found=[];
      const plusTerms=literal.match(/[A-Z0-9]+\+/g)||[];
      for(const record of records){
        const {item,kind,model,code,suffix}=record;
        if(group && item.group!==group)continue;
        const sku=item.sku.toUpperCase();
        if(plusTerms.length && !plusTerms.every(v=>sku.includes(v)||item.desc.toUpperCase().includes(v)))continue;
        const full=exact && exact===code;
        const byCode=exact.length>=5 && code.includes(exact);
        let penalty=0;
        if(!full && !byCode){
          let missing=false;
          for(const part of parts){
            const cost=match(record,part);
            if(cost<0){missing=true;break;}
            penalty+=cost;
          }
          if(missing)continue;
        }
        const preferredModel=hint && model && hint==='R'+model+suffix;
        const rank=literal===sku?-200:full?-100:byCode&&code.startsWith(exact)?-50:(preferredModel?-20:0)+order.indexOf(kind)*2+penalty;
        found.push({item,kind,rank,model:+model||0});
      }
      return found.sort((a,b)=>a.rank-b.rank||a.model-b.model||sortKey.compare(a.item.sku,b.item.sku));
    };
  };
})();
