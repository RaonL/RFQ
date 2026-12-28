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
const settings={date:'2026-01-01',title:'Test',client:'',fx:1300,fee:3,margin:7,step:1000,plans:[plan]};
test('cost basis, linked service, KRW rounding before quantity, and validation',()=>{
 const calc=window.quoteCalc;
 const p=calc(settings).plans[0];assert.ok(p.valid);
 assert.equal(p.lines[1].list,200);assert.equal(p.lines[1].unit,217000);assert.equal(p.sum,3034000);
 assert.equal(p.profit, p.sum-p.cost-p.extra);
 for (const params of [{fx:0},{fx:null},{margin:97},{fee:-1}])assert.equal(calc({...settings,...params}).plans[0].valid,false);
 const q=structuredClone(settings);
 q.plans[0].lines[0].list=null;assert.equal(calc(q).plans[0].valid,false);
 Object.assign(q,{fx:1000,fee:0,margin:0});
 Object.assign(q.plans[0].lines[0],{list:75,dc:98});
 assert.equal(calc(q).plans[0].lines[0].amount,4000);
});
test('customer workbook is generated independently of editable internal cost formulas',async()=>{
 const input=window.quoteCalc(settings);
 const publicSheet=await window.quoteExcel(input,true).text(),internal=await window.quoteExcel(input).text();
 assert.match(internal,/ROUND\(/);assert.match(internal,/할인율/);
 assert.match(publicSheet,/TEST-SERVICE/);assert.match(publicSheet,/3034000/);
 assert.doesNotMatch(publicSheet,/목표 마진|환율|할인율|내부 원가|부대비용|ROUND\(/);
});
test('public shell has no workbook and disallows network connections',()=>{
 const html=fs.readFileSync('site/quote/index.html','utf8');
 assert.match(html,/id="seed">null<\/script>/);
 assert.match(html,/connect-src 'none'/);
 assert.doesNotMatch(html,/https?:\/\//);
});
