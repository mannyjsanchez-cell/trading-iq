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
  // portfolio: search by name, ticker and sector; tap, drag, remove, undo, shares, prices, persistence
  await tab('pf');const n=()=>p.evaluate(()=>{const b=JSON.parse(localStorage.getItem('tiq.portfolios.v1')||'{"lists":[{"holdings":[]}],"active":0}');return b.lists[b.active].holdings.length;}),q=s=>p.locator('#pfQuery').fill(s);
  const dragTo=async(from,to)=>{await p.locator(from).scrollIntoViewIfNeeded();const a=await p.locator(from+' .grip').boundingBox();const x=a.x+a.width/2,y=a.y+a.height/2;const cdp=phone?await ctx.newCDPSession(p):null,T=(type,pts)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:pts});
   if(phone)await T('touchStart',[{x,y}]);else{await p.mouse.move(x,y);await p.mouse.down();}
   if(phone)await T('touchMove',[{x:x+12,y:y+12}]);else await p.mouse.move(x+12,y+12);
   const b=await p.locator(to).boundingBox(),X=b.x+b.width/2,Y=b.y+Math.min(b.height/2,60);if(phone)await T('touchMove',[{x:X,y:Y}]);else await p.mouse.move(X,Y,{steps:4});await shot(p,name+'-drag');
   if(phone)await T('touchEnd',[]);else await p.mouse.up();};
  await q('international business');await p.locator('#pfQuery').press('Enter');assert.equal(await n(),1);
  await q('bank of america');await dragTo('#pfFound [data-t="BAC"]',phone?'#pfDock':'#pfMine');assert.equal(await n(),2);
  await q('utilities');await dragTo('#pfFound [data-sector="Utilities"]',phone?'#pfDock':'#pfMine');assert.equal(await n(),16);
  await dragTo('#pfList [data-t="BAC"]',phone?'#pfDock':'#pfFinder');assert.equal(await n(),15);await p.locator('#pfUndo').click();assert.equal(await n(),16);
  await p.locator('#pfList [data-dropgroup="Utilities"]').click();assert.equal(await n(),2);
  await q('ZZTOP');await p.locator('#pfFound [data-add="ZZTOP"]').click();assert.match(await p.locator('#pfList').textContent(),/Other/);
  await q('SYN35');await p.locator('#pfFound [data-add="SYN35"]').click();await p.locator('[data-shares="SYN35"]').fill('10');await p.locator('[data-shares="SYN35"]').press('Tab');assert.match(await p.locator('#pfSummary').textContent(),/Value \(\$\)4\d\d\./);
  await q('');await p.locator('#pfFound [data-open="Energy"]').click();assert.equal(await p.locator('#pfFound [data-t="XOM"]').isVisible(),true);await p.locator('#pfFound [data-addsector="Energy"]').click();assert.equal(await n(),20);await p.locator('#pfFinder').scrollIntoViewIfNeeded();await shot(p,name+'-portfolio');if(phone){await p.locator('#pfMine').scrollIntoViewIfNeeded();await p.evaluate(()=>document.querySelector('#pfMine').scrollIntoView());await p.evaluate(()=>scrollBy(0,-110));await shot(p,name+'-portfolio-list');}
  await p.locator('#pfLoad').click();assert.match(await p.locator('#dSymbols').inputValue(),/^IBM BAC ZZTOP XOM/);await p.locator('#dataModal [data-close]').first().click();
  await tab('tech');await p.locator('#tcFilter').selectOption('PF');assert.match(await p.locator('#tcStatus').textContent(),/^1 of/);assert.equal(await p.evaluate(()=>document.querySelector('#sub-blotter').textContent.includes('P-0000')),false);
  await p.locator('#btnFind').click();await p.locator('#fdQuery').fill('SYN35');await p.keyboard.press('Enter');assert.match(await p.locator('#chartTitle').textContent(),/SYN35/);
  await p.keyboard.press('/');assert.equal(await p.locator('#finder').isVisible(),true);await p.keyboard.press('Escape');assert.equal(await p.locator('#finder').isVisible(),false);
  await p.reload({waitUntil:'networkidle'});await go('chart');assert.equal(await drawings(),1);assert.equal(await p.locator('.st-chip').count(),2);assert.equal(await n(),20,'portfolio survives reload');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'no sideways page scroll');
  const overflow=()=>p.evaluate(()=>[...document.querySelectorAll('#top button,#top select')].filter(b=>b.offsetParent&&(b.getBoundingClientRect().right>innerWidth||b.getBoundingClientRect().left<0)).map(b=>b.id));
  assert.deepEqual(await overflow(),[],'every header control stays on screen');if(phone)for(const width of [320,360,375,430]){await p.setViewportSize({width,height:800});assert.deepEqual(await overflow(),[],'header at '+width);await p.evaluate(()=>{document.querySelector('#top').style.letterSpacing='0.8px';});assert.deepEqual(await overflow(),[],'header with a wide font at '+width);await p.evaluate(()=>{document.querySelector('#top').style.letterSpacing='';});}
  const speed=await p.evaluate(()=>{const t=performance.now();for(let i=0;i<20;i++)document.querySelector('#btnStep').click();return (performance.now()-t)/20;});
  assert.deepEqual(errors,[]);console.log(`${name}: terminal checks passed, ${speed.toFixed(1)} ms per replay step`);await ctx.close();
 }
}finally{await browser?.close();server.kill();}
