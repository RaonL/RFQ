import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const window={};
for (const file of ['core','export'])vm.runInNewContext(fs.readFileSync('site/quote/'+file+'.js','utf8'),{window,TextEncoder,Blob});
const plan={name:'Demo',lines:[
 {kind:'hw',sku:'TEST-DEVICE',desc:'Demo',qty:2,list:1000,dc:10,rate:null},
 {kind:'service',sku:'TEST-SERVICE',desc:'Support',qty:2,list:null,dc:25,rate:20}
]};
const settings={date:'2026-01-01',title:'Test',client:'',fx:1300,margin:10,reseller:20,plans:[plan]};
const calc=window.quoteCalc;
const near=(value,expected)=>assert.ok(Number.isFinite(value)&&Math.abs(value-expected)<1e-7,value+' ≠ '+expected);

test('line totals include quantity and both successive margins keep full precision',()=>{
 const p=calc(settings).plans[0];
 assert.ok(p.valid);
 const [hw,svc]=p.lines;
 assert.equal(hw.net,900);assert.equal(hw.listTotal,2000);
 assert.equal(hw.total,1800);assert.equal(hw.krw,2340000);
 near(hw.distributor,2600000);near(hw.unit,1625000);near(hw.amount,3250000);
 assert.equal(svc.list,200);assert.equal(svc.listTotal,400);
 assert.equal(svc.net,150);assert.equal(svc.total,300);assert.equal(svc.krw,390000);
 near(svc.unit,270833.3333333333);near(svc.amount,541666.6666666666);
 assert.equal(p.listTotal,2400);assert.equal(p.usd,2100);assert.equal(p.cost,2730000);
 near(p.distributor,3033333.3333333335);near(p.sum,3791666.6666666665);
 assert.equal(Math.round(p.sum),3791667);
});
const linkedPlan={name:'Sample',lines:[
 {kind:'hw',sku:'TEST-BASE',desc:'Base',qty:2,list:100.02,dc:28,rate:null},
 {kind:'service',sku:'TEST-LINKED',desc:'Linked',qty:3,list:null,dc:null,rate:19,netRate:13},
 {kind:'power',sku:'TEST-OPTION',desc:'Option',qty:2,list:23.45,dc:10,rate:null}
]};
test('service list and net link to different base prices, rounding only the displayed subtotal',()=>{
 const data={...settings,fx:1222.25,margin:14,reseller:11,plans:[structuredClone(linkedPlan)]};
 const p=calc(data).plans[0],svc=p.lines[1];
 assert.ok(p.valid);
 near(svc.list,19.0038);near(svc.net,9.361872);near(svc.total,28.085616);
 near(svc.dc,(1-9.361872/19.0038)*100);
 near(p.listTotal,303.9514);near(p.usd,214.324416);near(p.cost,261958.017456);
 near(p.distributor,304602.34587906977);near(p.sum,342249.82683041546);
 assert.equal(Math.round(p.sum),342250);
 assert.equal(p.lines.reduce((sum,l)=>sum+Math.round(l.amount),0),342249);
 data.plans[0].lines[0].dc=50;
 const changed=calc(data).plans[0].lines[1];
 near(changed.list,19.0038);near(changed.net,6.5013);
 data.plans[0].lines[1].netRate=101;
 assert.equal(calc(data).plans[0].valid,false);
});
test('independent margin limits, incomplete input and zero-margin quotes',()=>{
 for (const param of ['margin','reseller']){
  for (const value of [null,-1,100,101])assert.equal(calc({...settings,[param]:value}).plans[0].valid,false);
 }
 for (const fx of [0,null,-1])assert.equal(calc({...settings,fx}).plans[0].valid,false);
 const high=calc({...settings,margin:80,reseller:50}).plans[0];
 assert.ok(high.valid);near(high.sum,27300000);
 const q=structuredClone(settings);
 q.plans[0].lines[0].list=null;assert.equal(calc(q).plans[0].valid,false);
 Object.assign(q,{fx:1001,margin:0,reseller:0});
 Object.assign(q.plans[0].lines[0],{list:30.5,dc:98});
 const p=calc(q).plans[0];
 near(p.lines[0].unit,610.61);near(p.lines[0].amount,1221.22);
 near(p.cost,p.distributor);near(p.cost,p.sum);
});
test('customer XLSX omits pricing inputs while internal formulas link to each model separately',async()=>{
 const input=calc({...settings,plans:[plan,linkedPlan]});
 const publicSheet=await window.quoteExcel(input,true).text(),internal=await window.quoteExcel(input).text();
 for(const text of ['총판','리셀러','List Total','Net Total','DC','TEST-LINKED','*$B$5','/(1-$E$5)','/(1-$H$5)'])assert.ok(internal.includes(text),text);
 assert.equal(internal.match(/Sub-Total/g)?.length,2);
 // The second model starts in row 11, not at row 7 of the first group.
 assert.match(internal,/<f>D11\*M12<\/f>/);assert.match(internal,/<f>G11\*N12<\/f>/);
 assert.match(internal,/SUM\(K11:K13\)/);
 assert.doesNotMatch(internal,/부대비용|ROUND\(/);
 assert.match(publicSheet,/TEST-SERVICE/);assert.match(publicSheet,/3791666\.66/);
 assert.doesNotMatch(publicSheet,/마진|환율|할인율|원가|부대비용|ROUND\(|List Price|Net Price|Reseller|총판/);
});
test('public shell has no workbook and disallows network connections',()=>{
 const html=fs.readFileSync('site/quote/index.html','utf8');
 assert.match(html,/id="seed">null<\/script>/);
 assert.match(html,/id="reseller"/);
 assert.doesNotMatch(html,/id="(?:fee|step)"|부대비용/);
 assert.match(html,/connect-src 'none'/);
 assert.doesNotMatch(html,/https?:\/\//);
});

const searchApi={};
for (const file of ['finder','models'])vm.runInNewContext(fs.readFileSync('site/quote/'+file+'.js','utf8'),{window:searchApi});
const models=searchApi.publicModels;
const find=searchApi.createProductFinder(models);
test('public appliance codes contain no pricing and distinguish model numbers',()=>{
 assert.equal(new Set(models.map(x=>x.sku)).size,90);
 assert.ok(models.every(x=>x.rate===null&&x.list===null&&!('dc' in x)));
 assert.equal(find('Ltm').length,15);
 assert.equal(find('dns').length,15);
 assert.equal(find('ltm 2600').length,1);
 assert.equal(find('LTM r2600')[0].item.sku,'F5-BIG-LTM-R2600');
 assert.equal(find('GTM 2600')[0].item.sku,'F5-BIG-DNS-R2600');
 assert.equal(find('dns','r5800')[0].item.sku,'F5-BIG-DNS-R5800');
 assert.equal(find('waf r2600')[0].item.sku,'F5-BIG-AWF-R2600');
 assert.equal(find('apm 12900 ds').length,2);
 assert.equal(find('ltm 9999').length,0);
 for(const product of models)assert.equal(find(product.sku.toLowerCase())[0].item.sku,product.sku);
});
test('match product names ahead of incidental price-list headings',()=>{
 const look=searchApi.createProductFinder([
  {sku:'TEST-ADD',desc:'Other module',sub:'LTM'},
  {sku:'TEST-DNS',desc:'Virtual Edition DNS'},
  {sku:'TEST-OTHER',desc:'Local Traffic Manager'},
  {sku:'TEST-ADN-STK',desc:'Container'},
 ]);
 assert.equal(look('ltm').length,1);assert.equal(look('ltm')[0].item.sku,'TEST-OTHER');
 assert.equal(look('dns').length,1);assert.equal(look('ve dns')[0].item.sku,'TEST-DNS');
});
test('exact characters take precedence over tokenized SKU matches',()=>{
 const pairs=['TEST-SFP-R','TEST-SFP+-R','TEST-AA-BC','TEST-A-ABC'];
 const lookup=searchApi.createProductFinder(pairs.map(sku=>({sku,desc:'test'})));
 for(const code of pairs)assert.equal(lookup(code.toLowerCase())[0].item.sku,code);
 assert.equal(lookup('sfp+').length,1);
});
