import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Engine,cal,verifyRecords,sha256,canon,validateSignalOutputs} from "../engine.js";
import {makeJournal,restoreJournal} from "../journal.js";
import {buildScenario} from "../data.js";
const fixture=name=>JSON.parse(readFileSync(new URL("../data/"+name+".json",import.meta.url),"utf8"));
test("independent reference, exact threshold and late alert",()=>{
 const e=new Engine(fixture("reference"));e.runToEnd();
 assert.deepEqual(e.summary().alerts,[["FCTA",2,2.1,false],["FCTB",3,2,true]]);
 assert.equal(e.summary().feed_stats.duplicates,1);assert.equal(e.summary().feed_stats.late,1);
 assert.equal(e.alerts.get("TIQ-0002:3").prefill_allowed,false);
 assert.equal(e.audit.verify().ok,true);
});
test("paper cash, shared liquidity, rejected replace, recovery, kill",()=>{
 const sc=fixture("demo"), e=new Engine(sc);e.step();
 const aid=e.alertOrder.find(k=>e.alerts.get(k).ticker==="SYN35");
 const r=e.submit("approve",{alert_key:aid,edits:{qty:1500}});
 assert.equal(r.ok,true); assert.equal(r.order.status,"PARTIAL");assert.equal(r.order.filled,1000);
 assert.equal(e.account().cash,55036);assert.equal(e.account().reserved,22492.5);
 const id=r.order.id;
 assert.equal(e.submit("replace",{order_id:id,qty:-1}).ok,false);
 assert.equal(e.oms.orders.get(id).status,"PARTIAL");
 const other=e.submit("order",{instrument_id:"TIQ-0035",side:"BUY",type:"LMT",qty:100,limit_price:44.98});
 assert.equal(other.ok,true);assert.equal(other.order.filled,0);
 const saved=makeJournal(e,sc), restored=restoreJournal(saved,sc);
 assert.equal(restored.audit.head,e.audit.head);assert.deepEqual(restored.account(),e.account());
 const edited=JSON.parse(saved);edited.body.account.cash++;assert.throws(()=>restoreJournal(JSON.stringify(edited),sc));
 e.submit("kill",{on:true});assert.equal(e.kill_switch,true);
 assert.equal(e.oms.orders.get(id).status,"CANCELED");assert.equal(e.account().reserved,0);
 assert.equal(e.submit("order",{instrument_id:"TIQ-0035",side:"BUY",type:"MKT",qty:1}).ok,false);
 assert.equal(verifyRecords(e.audit.records).ok,true);
 const tampered=structuredClone(e.audit.records);tampered[0].type="ALTERED";assert.equal(verifyRecords(tampered).ok,false);
});
test("calendar and as-of gaps fail closed",()=>{
 assert.equal(cal.isSession("2025-01-09"),false);assert.equal(cal.regularMinutes("2026-11-27"),210);
 assert.equal(cal.isSession("2027-12-24"),false);assert.equal(cal.isSession("2028-01-03"),false);
 assert.equal(cal.barTimes("2026-03-06",0)[0],"2026-03-06T14:30:00Z");
 assert.equal(cal.barTimes("2026-03-09",0)[0],"2026-03-09T13:30:00Z");
 const date="2026-11-20", prior=cal.previousSessions(date,20), rows=[];
 for(const d of prior)for(let m=0;m<cal.regularMinutes(d);m++)if(d!==prior[0]||m!==1) rows.push([cal.barTimes(d,m)[0],10,10,10,10,100]);
 rows.push([cal.barTimes(date,1)[0],10,10,10,10,200],[cal.barTimes(date,3)[0],10,10,10,10,0]);
 const sc=buildScenario(["TST"],{TST:rows},date);
 assert.equal(sc.arrivals.length,2);assert.deepEqual(sc.quotes["EXT-TST"][0],[0,0,0,0]);
 assert.equal(sc.baseline["EXT-TST"].used[1],19);assert.equal(sc.quotes["EXT-TST"][3][1],0);
 assert.equal(sc.data_quality.provider_identity,"unverified ticker snapshot");
 const e=new Engine(sc);e.step();
 assert.equal(e.submit("order",{instrument_id:"EXT-TST",side:"BUY",type:"MKT",qty:1}).ok,false);
});
test("invalid arrival cannot be silently normalized",()=>{
 const sc=fixture("reference");sc.arrivals[0][0]=-1;assert.throws(()=>new Engine(sc));
});
test("full deterministic replay",()=>{
 const e=new Engine(fixture("demo"));e.runToEnd();
 assert.equal(e.summary().alerts.length,13);
 assert.deepEqual(e.summary().feed_stats,{duplicates:30,corrections:5,late:7,stale_events:7});
 assert.equal(e.audit.verify().ok,true);
});

test("working orders cannot fill on a halt or stale gap; invalid inputs blocked",()=>{
 const sc=fixture("reference"), iid="TIQ-0001";
 sc.halts[iid]=[1,1];sc.arrivals=sc.arrivals.filter(a=>!(a[1]===0&&(a[2]===1||a[2]===2)));
 sc.quotes[iid]=[[10,100,10.01,100],[10,100,10.01,100],[10,100,10.01,100],[10,100,10.01,100]];
 // Construct known-price bars while preserving all chronology.
 for(const a of sc.arrivals)if(a[1]===0){a[4]=a[5]=a[6]=a[7]=10;}
 const e=new Engine(sc);e.step();
 assert.equal(e.submit("order",{instrument_id:iid,side:"BUY",type:"MKT",qty:1.5}).ok,false);
 const r=e.submit("order",{instrument_id:iid,side:"BUY",type:"LMT",qty:200,limit_price:10.05});
 assert.equal(r.ok,true);assert.equal(r.order.filled,100);
 e.step();assert.equal(r.order.filled,100);assert.equal(e.marketView(iid).halted,true);
 e.step();assert.equal(r.order.filled,100);assert.equal(e.marketView(iid).stale,true);
});
test("output provenance and three consecutive errors fail closed",()=>{
 const sc=fixture("reference");
 const signal={name:"bad",version:"1",warmup:()=>null,onBarClose:(_s,b)=>b.length?[{instrument_id:"SPOOF"}]:[]};
 const e=new Engine(sc,{signal});e.runToEnd();
 assert.equal(e.runner.disabled,true);assert.equal(e.alertOrder.length,0);
});

test("Rule 201 restriction persists after rebound and short orders cannot take the bid",()=>{
 const sc=fixture("reference"), iid="TIQ-0001";sc.prior_close[iid]=10.5;
 const closes=[10,9.4,10.2,10.2];
 for(const a of sc.arrivals)if(a[1]===0){a[4]=a[5]=a[6]=a[7]=closes[a[2]];}
 sc.quotes[iid]=closes.map(p=>[p-0.01,100,p+0.01,100]);
 const e=new Engine(sc);e.step();
 const r=e.submit("order",{instrument_id:iid,side:"SELL_SHORT",type:"LMT",qty:10,limit_price:10.05});
 assert.equal(r.ok,true);assert.equal(r.order.filled,0);
 e.step();assert.equal(e.marketView(iid).rule201,true);
 e.step();assert.equal(r.order.filled,0);
 assert.equal(e.submit("order",{instrument_id:iid,side:"SELL_SHORT",type:"MKT",qty:10}).ok,false);
});
