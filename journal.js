// Synthetic-only recovery. Raw licensed bars, provider keys and custom source are never retained here.
import {Engine, VERSION, canon, sha256, verifyRecords} from "./engine.js";
export const JOURNAL_SCHEMA=1;
export const journalKey="tiq.synthetic.session.v1";
const actions=new Set(["order","approve","dismiss","cancel","replace","kill"]);
export function scenarioDigest(sc){return sha256(canon(sc));}
export function makeJournal(engine, scenario, digest=scenarioDigest(scenario)) {
  if(scenario.source!=="synthetic" || engine.signal.custom) throw Error("Recovery is currently limited to built-in synthetic sessions");
  if(!engine.audit.verify().ok)throw Error("Audit chain invalid");
  const body={schema:JOURNAL_SCHEMA,version:VERSION,mode:"PAPER",scenario:scenario.name,digest,tick:engine.tick,closed:engine.closed,inputs:engine.inputs,head:engine.audit.head,account:engine.account(),orders:[...engine.oms.orders.values()].map(o=>({id:o.id,status:o.status,filled:o.filled})),kill:engine.kill_switch};
  return JSON.stringify({body,checksum:sha256(canon(body))});
}
export function readJournal(raw) {
  if(typeof raw!=="string"||raw.length>2000000)throw Error("Invalid recovery journal size");
  const j=JSON.parse(raw),b=j?.body;
  if(!b||j.checksum!==sha256(canon(b))||b.schema!==JOURNAL_SCHEMA||b.version!==VERSION||b.mode!=="PAPER"||!["demo","reference"].includes(b.scenario)||!Number.isInteger(b.tick)||b.tick< -1||typeof b.closed!=="boolean"||!Array.isArray(b.inputs)||b.inputs.length>10000)throw Error("Invalid or incompatible recovery journal");
  return b;
}
export function restoreJournal(raw, scenario) {
  const b=readJournal(raw);
  if(scenario.source!=="synthetic"||scenario.name!==b.scenario||scenarioDigest(scenario)!==b.digest)throw Error("Scenario digest mismatch");
  const e=new Engine(scenario);
  if(b.tick>=e.nTicks)throw Error("Invalid recovery tick");
  let last=-1;const scripted={};
  for(const inp of b.inputs){
    if(!inp||!actions.has(inp.action)||!Number.isInteger(inp.tick)||inp.tick<last||inp.tick>b.tick||inp.tick< -1||inp.user!=="you")throw Error("Invalid recovery input");
    last=inp.tick;const {tick,...rest}=inp;(scripted[tick]||=[]).push(rest);
  }
  const restored=new Engine(scenario,{scripted});restored.runTo(b.tick);if(b.closed)restored.closeSession();
  // Future UI actions must not replay old journal inputs.
  restored.scripted={};
  const orders=[...restored.oms.orders.values()].map(o=>({id:o.id,status:o.status,filled:o.filled}));
  if(restored.tick!==b.tick||restored.closed!==b.closed||restored.kill_switch!==b.kill||restored.audit.head!==b.head||!verifyRecords(restored.audit.records).ok||canon(restored.account())!==canon(b.account)||canon(orders)!==canon(b.orders))throw Error("Recovery reconciliation failed; journal retained");
  return restored;
}
