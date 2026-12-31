import {chromium} from 'playwright';import {spawn} from 'node:child_process';import {setTimeout as delay} from 'node:timers/promises';import assert from 'node:assert/strict';import fs from 'node:fs';
const server=spawn('python3',['-m','http.server','8771','--bind','127.0.0.1'],{stdio:'ignore'}),shots=process.env.TIQ_SHOTS,exe=process.env.TIQ_CHROME;let browser;
const shot=async(p,n,o={})=>{if(shots){fs.mkdirSync(shots,{recursive:true});await p.screenshot({path:`${shots}/${n}.png`,...o});}};
try{await delay(1200);browser=await chromium.launch({headless:true,...(exe?{executablePath:exe}:{})});
 for(const [name,opts] of [['desktop',{viewport:{width:1440,height:950}}],['phone',{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}]]){
  const ctx=await browser.newContext({...opts,serviceWorkers:'block'}),p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const phone=name==='phone',go=v=>phone?p.locator(`#tabs [data-v="${v}"]`).click():null;
  await p.goto('http://127.0.0.1:8771/',{waitUntil:'networkidle'});await p.locator('#welcomeGo').click();
  await p.evaluate(async()=>{for(let i=0;i<150;i++)document.querySelector('#btnStep').click();});
  await p.locator('#watch .wrow').first().click();
  assert.match(await p.locator('#chartTitle').textContent(),/5 min/);assert.match(await p.locator('#stLegend').textContent(),/EMA 9 [\d,.]+.*VWAP [\d,.]+.*RSI 14 [\d.]+/);
  await shot(p,name+'-studio');
  await p.locator('.st-layers summary').click();for(const l of ['macd','bb','atr'])await p.locator(`#stLayers [data-layer="${l}"]`).check();
  for(const t of ['heikin','ohlc','line','area','candle'])await p.locator('#stType').selectOption(t);
  for(const t of [1,3,15,30,60,5])await p.locator(`#stTf [data-tf="${t}"]`).click();
  await p.locator('#stCompare').selectOption({index:3});assert.match(await p.locator('#stLegend').textContent(),/vs prior close/);
  const cv=p.locator('#studio');await cv.scrollIntoViewIfNeeded();
  const drag=async(tool,a,b)=>{await p.locator(`#stTools [data-tool="${tool}"]`).click();await cv.scrollIntoViewIfNeeded();const r=await cv.boundingBox();await p.mouse.move(r.x+r.width*a[0],r.y+r.height*a[1]);await p.mouse.down();await p.mouse.move(r.x+r.width*b[0],r.y+r.height*b[1],{steps:4});await p.mouse.up();};
  const drawings=()=>p.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('tiq.studio.synthetic.v1')||'{}').demo?.drawings||{}).flat().length);
  await drag('trend',[.2,.3],[.6,.15]);await drag('level',[.4,.25],[.4,.25]);assert.equal(await drawings(),2);await drag('measure',[.3,.1],[.6,.3]);await shot(p,name+'-drawing');assert.equal(await drawings(),2);
  await drag('erase',[.8,.25],[.8,.25]);assert.equal(await drawings(),1);
  await p.locator('#stTools [data-tool="cursor"]').click();await p.locator('#stIn').click();await p.locator('#stFit').click();await p.locator('#stNow').click();await cv.focus();await p.keyboard.press('ArrowLeft');
  // alert: armed above the market it waits, at the market it fires on the next bar, and no order is created
  const last=await p.evaluate(()=>Number(document.querySelector('#stLegend').textContent.match(/C ([\d,.]+)/)[1].replace(/,/g,'')));
  await p.locator('#stAlertPx').fill(String((last*3).toFixed(2)));await p.locator('#stAlertAdd').click();await p.locator('#stAlertPx').fill(String(last));await p.locator('#stAlertAdd').click();
  await p.evaluate(()=>{for(let i=0;i<40;i++)document.querySelector('#btnStep').click();});
  assert.equal(await p.locator('.st-chip').count(),2);assert.equal(await p.locator('.st-chip.hit').count(),1);assert.match(await p.locator('#toast').textContent(),/Price alert/);
  await go('orders');assert.doesNotMatch(await p.locator('#sub-blotter').textContent(),/P-0000/);await go('chart');
  await p.locator('#stFav').click();const dl=p.waitForEvent('download');await p.locator('#stPng').click();assert.match((await dl).suggestedFilename(),/^trading-iq-.*-5m\.png$/);
  await p.locator('#chartMode [data-mode="evidence"]').click();assert.equal(await p.locator('#chart').isVisible(),true);await shot(p,name+'-evidence');await p.locator('#chartMode [data-mode="studio"]').click();
  await go('research');const tab=t=>p.locator(`#researchTabs [data-research="${t}"]`).click();
  await tab('heat');assert.match(await p.locator('#hmStatus').textContent(),/4\d symbols/);await p.locator('#heatmap').scrollIntoViewIfNeeded();await shot(p,name+'-heat');
  await tab('tech');assert.match(await p.locator('#tcStatus').textContent(),/49 of 49/);await p.locator('#tcFilter').selectOption('FAV');assert.match(await p.locator('#tcStatus').textContent(),/^1 of/);await p.locator('#tcFilter').selectOption('ALL');await shot(p,name+'-tech');
  await tab('multi');assert.equal(await p.locator('.mc').count(),6);await shot(p,name+'-multi');
  await p.locator('#btnFind').click();await p.locator('#fdQuery').fill('SYN35');await p.keyboard.press('Enter');assert.match(await p.locator('#chartTitle').textContent(),/SYN35/);
  await p.keyboard.press('/');assert.equal(await p.locator('#finder').isVisible(),true);await p.keyboard.press('Escape');assert.equal(await p.locator('#finder').isVisible(),false);
  await p.reload({waitUntil:'networkidle'});await go('chart');assert.equal(await drawings(),1);assert.equal(await p.locator('.st-chip').count(),2);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'no sideways page scroll');
  const overflow=()=>p.evaluate(()=>[...document.querySelectorAll('#top button,#top select')].filter(b=>b.offsetParent&&(b.getBoundingClientRect().right>innerWidth||b.getBoundingClientRect().left<0)).map(b=>b.id));
  assert.deepEqual(await overflow(),[],'every header control stays on screen');if(phone)for(const width of [320,360,375,430]){await p.setViewportSize({width,height:800});assert.deepEqual(await overflow(),[],'header at '+width);await p.evaluate(()=>{document.querySelector('#top').style.letterSpacing='0.8px';});assert.deepEqual(await overflow(),[],'header with a wide font at '+width);await p.evaluate(()=>{document.querySelector('#top').style.letterSpacing='';});}
  const speed=await p.evaluate(()=>{const t=performance.now();for(let i=0;i<20;i++)document.querySelector('#btnStep').click();return (performance.now()-t)/20;});
  assert.deepEqual(errors,[]);console.log(`${name}: terminal checks passed, ${speed.toFixed(1)} ms per replay step`);await ctx.close();
 }
}finally{await browser?.close();server.kill();}
