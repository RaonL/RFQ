/** Dependency-free static build. Only allowlisted browser assets are published. */
import {readFile,writeFile,mkdir,rm,cp,lstat,access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';import {dirname,join} from 'node:path';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const fixture=process.argv.includes('--fixture');
if(process.argv.slice(2).some(a=>a!=='--fixture'))throw new Error('지원 옵션: --fixture');
const source=join(root,fixture?'tests/fixtures/reference.json':'data/reference_data.json');
let reference;
try{reference=JSON.parse(await readFile(source,'utf8'));}catch(e){throw new Error(`기존 저장소의 data/reference_data.json이 필요합니다. 변경 파일을 원본 RFQ 저장소에 추가한 뒤 빌드하세요. (${e.message})`);}
if(!Array.isArray(reference.f5_models)||!reference.f5_models.length)throw new Error('등록 장비가 없거나 기준 JSON 형식이 잘못되었습니다.');
if(!fixture&&reference.fixture)throw new Error('시험용 사양은 실제 배포에 사용할 수 없습니다.');
const allowed=new Set(['L4/L7 Throughput','L4 CPS','L7 RPS (HTTP)','SSL TPS (RSA 2K)','SSL TPS RSA 2K','SSL Bulk','동시 커넥션','인터페이스','Memory','Storage','CPU / Tenancy','CPU (Total)']);
const servicePerformance=fixture?{}:JSON.parse(await readFile(join(root,'data/service_performance.json'),'utf8'));
// Keep the legacy Flask catalogue independent of the Pages data review.
const review=fixture?null:JSON.parse(await readFile(join(root,'data/rseries-static.json'),'utf8'));
if(review)for(const m of reference.f5_models){
 const extra=review.models[m.model];
 if(!extra)continue;
 Object.assign(m.specs,extra.specs);
 m.metrics={...m.metrics,...extra.metrics};
 m.datasheet_page=extra.page;
}
function evidence(m){
 const records={...m.metric_evidence};
 if(!m.datasheet_page)return records;
 const url=review.url+'#page='+m.datasheet_page;
 const notes={
  l4_rps:'L4 HTTP 요청 수',l7_rps:'L7 HTTP 요청 수',l4_cps:'L4 신규 연결 수',
  l4_gbps:'L4 처리량',l7_gbps:'L7 처리량',concurrent_connections:'L4 최대 동시 연결',
  ssl_gbps:'암호화 처리량(Bulk)',ssl_tps:'RSA 2K',ecdsa_tps:'ECDHE-ECDSA P-256',
  ssd_gb:'SSD 1개 기준 명목 용량 · RAID 1은 합산하지 않음',memory_gb:'장비 메모리'
 };
 if(m.metrics?.cpu_cores)notes.cpu_cores='프로세서 물리 코어 수';
 for(const [key,note] of Object.entries(notes)){
  records[key]??={url,verified:true,checked_at:review.checked_at,conditions:note+' · F5 rSeries DS-GTM-1355475524 · 성능은 LTM 단독 기준'};
 }
 return records;
}
const catalogue={schema_version:2,fixture,source_note:'rSeries 데이터시트 및 등록값 기준. 라이선스와 실측 조건 별도 확인.',sources:(reference.sources??[]).map(s=>({type:s.type,name:s.type==='xlsx'?'기존 모델 비교표 (참고용)':s.name})),
 f5_models:reference.f5_models.map(m=>({model:m.model,tier:m.tier,series:m.series,specs:Object.fromEntries(Object.entries(m.specs??{}).filter(([k])=>allowed.has(k))),metrics:m.metrics??{},metric_evidence:evidence(m),servicePerformance:servicePerformance[m.model]})),
 comparisons:(reference.comparisons??[]).map(c=>({f5_model:c.f5_model,competitors:c.competitors??[],rows:(c.rows??[]).filter(r=>allowed.has(r.metric)).map(r=>{
   const base=reference.f5_models.find(m=>m.model===c.f5_model)?.specs[r.metric];
   return {metric:r.metric,values:Object.fromEntries([c.f5_model,...c.competitors].map(k=>[k,k===c.f5_model?base:r.values?.[k]]))};
 })}))};
const output=join(root,fixture?'dist-fixture':'dist');
try{if((await lstat(output)).isSymbolicLink())throw new Error('배포 폴더 심볼릭 링크는 허용하지 않습니다.');}catch(e){if(e.code!=='ENOENT')throw e;}
await rm(output,{recursive:true,force:true});await mkdir(join(output,'data'),{recursive:true});
for(const name of ['index.html','brand.png','geist.woff2','credits.txt','styles.css','app.mjs','parser.mjs','matching.mjs','files.mjs'])await cp(join(root,'site',name),join(output,name));
// The calculator opens empty. Never include workbooks, local drafts or price data.
const quoteAssets=['index.html','style.css','app.js','core.js','import.js','export.js','models.js','finder.js'];
const quoteShell=await readFile(join(root,'site','quote','index.html'),'utf8');
if(!quoteShell.includes('<script type="application/json" id="seed">null</script>'))throw new Error('Only an empty quote page may be published');
await mkdir(join(output,'quote'),{recursive:true});
for(const name of quoteAssets)await cp(join(root,'site','quote',name),join(output,'quote',name));
await writeFile(join(output,'data/catalogue.json'),JSON.stringify(catalogue,null,2)+'\n');
try{await access(join(root,'static/platforms'));await cp(join(root,'static/platforms'),join(output,'platforms'),{recursive:true});}catch(e){if(e.code!=='ENOENT')throw e;}
console.log(`${fixture?'시험용':'배포용'} 정적 파일 생성: ${fixture?'dist-fixture':'dist'} / 모델 ${catalogue.f5_models.length}개`);
