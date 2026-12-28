import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRequirements,splitRequirements} from '../site/parser.mjs';

function compare(text){
 return splitRequirements(parseRequirements(text)).comparison.map(r=>[r.key,r.operator,r.value]);
}

test('Korean mixed quantities keep the full scale before suffixes',()=>{
 for(const unit of ['개','CC','세션','건']){
  assert.deepEqual(compare('동시 세션 3천만'+unit+' 이상'),[['concurrent_connections','>=',30_000_000]]);
 }
 assert.deepEqual(compare('L4 CPS 1백만CPS 이상'),[['l4_cps','>=',1_000_000]]);
 assert.deepEqual(compare('초당 신규 연결 수 50만 CPS 초과'),[['l4_cps','>',500_000]]);
 assert.deepEqual(compare('초당 신규 세션 50만 건 이상'),[['l4_cps','>=',500_000]]);
 assert.deepEqual(compare('동시 커넥션 1억 5천만개'),[['concurrent_connections','>=',150_000_000]]);
});

test('Korean shorthand and bit rates preserve the layer and scale',()=>{
 assert.deepEqual(compare('L4 40G 이상, L7 30G 이상'),[['l4_gbps','>=',40],['l7_gbps','>=',30]]);
 assert.deepEqual(compare('L4/L7 40G / 30G 초과'),[['l4_gbps','>',40],['l7_gbps','>',30]]);
 assert.deepEqual(compare('L4 처리성능 40Gb/s, L7 처리 성능 500Mb/s'),[['l4_gbps','>=',40],['l7_gbps','>=',0.5]]);
 assert.ok(compare('L4 처리량 4GB/s 이상').some(([key])=>key==='unparsed'));
 assert.equal(compare('L4 15GB 이상')[0][0],'unparsed');
});

test('common interface counts support GbE, multiplication marks and EA',()=>{
 for(const source of ['10GbE SFP+ 12Port 이상','10GbE SFP+ × 12','12 x 10G SFP+','10G SFP+ 12EA','10G SFP+ 최소 12포트','10G SFP+ x 12포트']){
  assert.deepEqual(compare(source),[['sfp_plus_10g_ports','>=',12]],source);
  assert.equal(parseRequirements(source)[0].source,source);
 }
 assert.deepEqual(compare('4x 25GbE SFP28, 4 × 10GBASE-T'),[['sfp28_25g_ports','>=',4],['copper_10g_ports','>=',4]]);
 assert.deepEqual(compare('10GbE SFP+ 12포트 이하'),[['sfp_plus_10g_ports','<=',12]]);
 assert.equal(compare('L4 Throughput 2 x 10Gbps')[0][0],'unparsed');
 assert.equal(compare('10GbE SFP+ 12~16포트')[0][0],'unparsed');
});

test('unresolved counters and concurrent users do not become connection counts',()=>{
 for(const source of ['동시 세션 3천만대','동시 접속자 500명','동시 접속 500명','동시 세션 3천만명']){
  assert.deepEqual(compare(source),[['unparsed','>=',null]],source);
 }
});

test('multi-speed port modes and adjacent requirements stay distinct',()=>{
 const rows=parseRequirements('1G/10G/25G SFP28 x 4');
 assert.deepEqual(rows[0].portSpeeds,[1,10,25]);
 assert.deepEqual(compare('L4 40Gbps 10GbE SFP+ 포트 12개 이상'),[['sfp_plus_10g_ports','>=',12],['l4_gbps','>=',40]]);
 assert.deepEqual(compare('최대 4 x 10G SFP+'),[['sfp_plus_10g_ports','<=',4]]);
});
