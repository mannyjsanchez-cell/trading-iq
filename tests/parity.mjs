import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {Engine,RelCumVolume,validateSignalOutputs} from "../engine.js";
import {Recorder} from "../pysignal.js";
const get=n=>JSON.parse(readFileSync(new URL("../data/"+n+".json",import.meta.url),"utf8"));
for(const name of ["reference","demo"]){
 const sc=get(name),rec=new Recorder(sc.session_date);
 new Engine(sc,{signal:rec}).runToEnd();
 const history=get(name+"_history").instruments, universe=sc.instruments.map(i=>i.id);
 const run=spawnSync("python3",["tests/python_eval.py"],{input:JSON.stringify({history,universe,date:sc.session_date,qty:sc.order_qty||100,batches:rec.batches}),encoding:"utf8",maxBuffer:64*1024*1024,timeout:180000});
 assert.equal(run.status,0,run.stderr||String(run.error));
 const python=run.stdout.trim().split("\n").map(JSON.parse);
 assert.equal(python.length,rec.batches.length);
 const jsSignal=new RelCumVolume({order_qty:sc.order_qty||100}),engine=new Engine(sc),state=jsSignal.warmup(engine.sc);
 const normalize=o=>[o.instrument_id,o.minute_index,o.status,o.score,o.alert,o.late_data,o.suggested_order?[o.suggested_order.side,o.suggested_order.qty,o.suggested_order.order_type,o.suggested_order.limit_price]:null];
 let count=0;
 for(let i=0;i<python.length;i++){
   const b=JSON.parse(rec.batches[i]);const ctx={...b.ctx,late:new Set(b.ctx.late),stale:new Set(b.ctx.stale),halted:new Set(b.ctx.halted)};
   assert(!python[i].error,python[i].error);
   const js=validateSignalOutputs(jsSignal.onBarClose(state,b.bars,ctx),b.bars,ctx,jsSignal);
   const py=validateSignalOutputs(python[i].outputs,b.bars,ctx,jsSignal);
   assert.deepEqual(py.map(normalize),js.map(normalize),name+" batch "+i);count+=js.length;
 }
 console.log(name+": "+rec.batches.length+" batches, "+count+" outputs, JS/Python parity");
}
