import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRequirements} from '../site/parser.mjs';
import {normalizeModel,evaluateModel,registeredValue,reportText} from '../site/matching.mjs';

const compact=series=>normalizeModel({model:'Example',series,specs:{'인터페이스':'4x 25G/10G/1G SFP28, 4x 10G/1G Copper'}});
const run=(input,model=compact('R2000'))=>evaluateModel(model,parseRequirements(input));
const report=result=>reportText({name:'테스트'},result);

test('strict lower port limits reserve one more physical slot',()=>{
 const result=run('25G SFP28 2Port 초과\n10G SFP+ 2포트 이상');
 assert.equal(result.numericCandidate,false);
 assert.match(result.checks.at(-1).explanation,/1개 부족/);
 assert.match(report(result),/물리 포트 1개 부족/);
 assert.equal(run('25G SFP28 2Port 초과\n10G SFP+ 1포트 이상').numericCandidate,true);
});

test('compact profile rejects 25G with RJ45 when more than two optical ports are needed',()=>{
 for(const series of ['R2000','R4000']){
  const model=compact(series);
  for(const input of [
   '25G SFP28 4포트\n10G UTP 4포트',
   '25G SFP28 1포트\n10G SFP+ 2포트\n1G UTP 1포트',
   '25G SFP28 2포트 초과\n1G UTP 1포트'
  ]){
   const result=run(input,model);
   assert.equal(result.numericCandidate,false,input);
   assert.equal(result.checks.at(-1).key,'physical_ports');
   assert.equal(registeredValue(result.checks.at(-1)),'동시 할당 불가');
   assert.match(report(result),/RJ45/);
  }
 }
});
test('compact profile supports 8×10G, 4×25G and 2×25G with 4×10G RJ45',()=>{
 for(const input of ['10G SFP+ 4포트\n10G UTP 4포트','25G SFP28 4포트','25G SFP28 2포트\n10G UTP 4포트','1G SFP 4포트\n1G UTP 4포트']){
  const result=run(input);
  assert.equal(result.numericCandidate,true,input);
  assert.equal(result.checks.length,input.split('\n').length);
 }
});

test('multirate capability shows an explicit simultaneous-speed caveat in results and report',()=>{
 const result=run('1G/10G/25G SFP+ 4포트\n1G/10G UTP 4포트');
 assert.equal(result.numericCandidate,true);
 assert.equal(result.allPassed,false);
 assert.equal(result.checks[0].conditionPending,true);
 assert.match(report(result),/25G 동시 사용 여부/);
});

test('GSLB comparisons carry the DNS Express caveat even when mixed with L4 figures',()=>{
 const m=normalizeModel({model:'Example',metrics:{l4_gbps:20},servicePerformance:{dns_qps:590000}});
 const result=run('L4 Throughput 20Gbps\nGSLB QPS 590000',m);
 assert.equal(result.numericCandidate,true);
 assert.equal(result.checks.find(c=>c.key==='gslb_rps').conditionPending,true);
 assert.match(report(result),/DNS Express.*실제 GSLB.*별도 시험/);
});
test('published measurement conditions are available on each evidence row',()=>{
 const e={conditions:'단일 장비 시험값',checked_at:'2026-12-28',url:'https://example.org/',verified:true};
 const m=normalizeModel({model:'Example',metrics:{l4_gbps:100},metric_evidence:{l4_gbps:e}});
 const result=run('L4 Throughput 20Gbps',m);
 assert.match(result.checks[0].evidenceNote,/단일 장비 시험값/);
});
