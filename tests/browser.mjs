import {chromium} from "playwright";
import {spawn} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import assert from "node:assert/strict";
const server=spawn("python3",["-m","http.server","8765","--bind","127.0.0.1"],{stdio:"ignore"});
let browser;
try{
 await delay(1500);
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true, userAgent:"Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"});
 const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto("http://127.0.0.1:8765/",{waitUntil:"networkidle",timeout:60000});
 await page.locator("#welcomeGo").click();
 await page.locator("#btnStep").click();
 await page.locator("#alerts .alert[data-id=\"TIQ-0035\"]").click();
 await page.locator("#tabs button[data-v=\"ticket\"]").click();
 await page.locator("#tQty").fill("1500");await page.locator("#tApprove").click();
 assert.match(await page.locator("#tResult").textContent(),/P-000001 PARTIAL.*filled 1000/);
 await page.reload({waitUntil:"networkidle",timeout:60000});
 await page.locator("#tabs button[data-v=\"orders\"]").click();
 await page.waitForFunction(()=>document.querySelector("#sub-blotter")?.textContent.includes("P-000001"));
 assert.match(await page.locator("#sub-blotter").textContent(),/PARTIAL.*P-000001.*filled 1,000/s);
 await page.locator("#btnKill").click();assert.match(await page.locator("#sub-blotter").textContent(),/CANCELED/);
 await page.locator("#btnData").click();
 await page.locator("#installApp").click();
 assert.match(await page.locator("#installStatus").textContent(),/install|home screen/i);
 assert.equal(await page.locator("#installApp").isVisible(),true);
 const manifest=await page.evaluate(async()=>await(await fetch("./manifest.webmanifest")).json());
 assert.equal(manifest.display,"standalone");assert.equal(manifest.icons.filter(i=>i.type==="image/png").length,2);
 await page.evaluate(()=>navigator.serviceWorker.ready); 
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 const stored=await page.evaluate(async()=>{const keys=await caches.keys();const cache=await caches.open(keys.find(x=>x.startsWith("trading-iq-shell-")));return (await cache.keys()).map(r=>new URL(r.url).pathname)});
 assert(stored.includes("/data/demo.json"));assert(stored.includes("/icons/icon-512.png"));
 assert(!stored.some(x=>x.includes("api")||x.includes("relay")));
 await context.setOffline(true);await page.reload({waitUntil:"domcontentloaded",timeout:60000});
 await page.locator("#btnStep").waitFor();
 assert.equal(await page.locator("#dataBadge").textContent(),"SYNTHETIC");
 assert.deepEqual(errors,[]);
 await context.setOffline(false);
 const result=await page.evaluate(async()=>{
  const {runPythonSignal}=await import("./pysignal.js"),{Engine}=await import("./engine.js");
  const scenario=await(await fetch("./data/reference.json")).json(),history=(await(await fetch("./data/reference_history.json")).json()).instruments;
  const code=(await(await fetch("./py/rel_cum_volume.py")).text()).replace("from ..contract import","from tradingiq.contract import");
  const r=await runPythonSignal({code,scenario,history});const e=new Engine(scenario,{signal:r.signal});e.runToEnd();
  let denied=false;try{await runPythonSignal({code:"import js",scenario,history})}catch(err){denied=/Import not allowed/.test(err.message)}
  const loop=code.replace("        for c in ctx.corrections:", "        while True:\n            pass\n        for c in ctx.corrections:");
  let stopped=false;try{await runPythonSignal({code:loop,scenario,history})}catch(err){stopped=/stopped responding/.test(err.message)}
  return {alerts:e.summary().alerts,errors:r.errors,denied,stopped};
 });
 assert.deepEqual(result.alerts,[["FCTA",2,2.1,false],["FCTB",3,2,true]]);assert.equal(result.errors,0);assert.equal(result.denied,true);assert.equal(result.stopped,true);
 await context.close();
 const ios=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"});
 const p=await ios.newPage();await p.goto("http://127.0.0.1:8765/",{waitUntil:"networkidle",timeout:60000});
 await p.locator("#welcomeGo").click();await p.locator("#btnData").click();
 assert.match(await p.locator("#installStatus").textContent(),/Safari: Share/);
 await ios.close();
 console.log("Mobile viewport, browser install controls, manifest, cache boundaries, offline and iOS instruction checks passed.");
}finally{await browser?.close();server.kill();}
