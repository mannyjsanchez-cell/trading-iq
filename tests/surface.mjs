import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {loadMarket,keys} from '../data.js';
import {cal} from '../engine.js';

const files=fs.readFileSync('sw.js','utf8');
const origin='https://preview.example', scope=origin+'/';
const cachesData=new Map(), listeners={};
const normalize=r=>typeof r==='string'?r:(r.url??String(r));
const caches={
 async open(key){if(!cachesData.has(key))cachesData.set(key,new Map());const c=cachesData.get(key);return {
   async addAll(requests){for(const r of requests){const u=new URL(r.url);assert.equal(u.origin,origin);let path=u.pathname==='/'?'index.html':u.pathname.slice(1);assert(fs.existsSync(path),path);c.set(r.url,'cached:'+path);}},
   async match(req){return c.get(normalize(req))}
 };},
 async keys(){return [...cachesData.keys()]},
 async delete(n){return cachesData.delete(n)}
};
let claimed=0;let network=0;
const self={registration:{scope},location:{origin},clients:{claim:async()=>{claimed++}},addEventListener(n,fn){listeners[n]=fn}};
const sandbox={self,caches,URL,Request,fetch:async()=>{
 network++;return 'network';
}};
vm.runInNewContext(files,sandbox);
await caches.open('trading-iq-shell-old');await caches.open('unrelated-cache');
async function lifecycle(name){let pending;listeners[name]({waitUntil(p){pending=p}});assert(pending);await pending;}
await lifecycle('install');await lifecycle('activate');
assert.deepEqual(await caches.keys(),['unrelated-cache','trading-iq-shell-v0.6.0']);assert.equal(claimed,1);
async function request(url,method='GET',mode='cors'){let result;listeners.fetch({request:{url,method,mode},respondWith(p){result=p}});return result===undefined?undefined:await result;}
assert.equal(await request(origin+'/data/demo.json'),'cached:data/demo.json');
assert.equal(await request(origin+'/','GET','navigate'),'cached:index.html');
assert.equal(await request('https://data.alpaca.markets/v2/stocks/AAPL/bars'),undefined);
assert.equal(await request(origin+'/api/market'),undefined);
assert.equal(await request(origin+'/app.js?secret=sample'),undefined);
assert.equal(await request(origin+'/app.js','POST'),undefined);
assert.equal(network,0);
console.log('PASS service-worker mocked lifecycle, allowlist, offline navigation, cache population, and provider/POST/query boundary.');

for(const [device,ua] of [['iPhone','iPhone Safari'],['Android','Linux Android Chrome']]){
 const handlers={}, elements={installApp:{hidden:false,addEventListener(n,f){this[n]=f}},installStatus:{textContent:''}};
 const window={matchMedia:()=>({matches:false}),addEventListener(n,f){handlers[n]=f}};
 const navigator={userAgent:ua,platform:'',maxTouchPoints:1,serviceWorker:{register:async(url,opts)=>{assert.equal(url,'./sw.js');assert.equal(opts.updateViaCache,'none');return{}},ready:Promise.resolve({})}};
 vm.runInNewContext(fs.readFileSync('install.js','utf8'),{document:{getElementById:id=>elements[id]},navigator,window});
 assert.match(elements.installStatus.textContent,device==='iPhone'?/Safari: Share/:/Android/);
 await elements.installApp.click();
 assert.match(elements.installStatus.textContent,device==='iPhone'?/Add to Home Screen/:/Chrome\/Android/);
 if(device==='Android'){
  let prevented=false,prompted=false;
  handlers.beforeinstallprompt({preventDefault(){prevented=true},async prompt(){prompted=true},userChoice:Promise.resolve({outcome:'accepted'})});
  await elements.installApp.click();assert(prevented&&prompted);assert.match(elements.installStatus.textContent,/Install accepted/);
  handlers.appinstalled();assert.equal(elements.installApp.hidden,true);
 }
}
console.log('PASS mocked iPhone instructions and Android install prompt/accepted/appinstalled state.');
const date='2026-11-20';const prior=cal.previousSessions(date,1)[0];
const bar=(d,m)=>({t:cal.barTimes(d,m)[0],o:100,h:101,l:99,c:100,v:100});
const samples=[...Array.from({length:cal.regularMinutes(prior)},(_,m)=>bar(prior,m)),bar(date,0)];
keys.set('alpaca',{key_id:'test-key',secret:'test-secret'},false);
keys.set('massive',{api_key:'test-key'},false);
let calls=[];
globalThis.fetch=async(u,o)=>{
 const url=new URL(u);calls.push({url,options:o});assert.equal(o.cache,'no-store');assert.equal(o.redirect,'error');assert.equal(o.credentials,'omit');assert.equal(o.referrerPolicy,'no-referrer');
 const sym=url.pathname.split('/')[3],feed=url.searchParams.get('feed');
 if(url.hostname==='data.alpaca.markets'){
   if(sym==='MSFT'&&feed==='sip')return new Response('subscription does not permit sip',{status:403});
   return new Response(JSON.stringify({bars:samples,next_page_token:null}),{status:200});
 }
 throw Error('Unexpected origin');
};
const replay=await loadMarket({provider:'alpaca',symbols:'AAPL MSFT',date,lookback:1,extra:0});
assert.equal(replay.market.feed,'iex');assert.equal(replay.instruments.length,2);assert.deepEqual(calls.map(c=>[c.url.pathname.split('/')[3],c.url.searchParams.get('feed')]),[['AAPL','sip'],['MSFT','sip'],['AAPL','iex'],['MSFT','iex']]);assert(replay.notes.some(n=>n.includes('No mixed-feed')));
console.log('PASS mock provider entitlement fallback: all symbols refetched on IEX with no mixed-feed baseline, no-store/no-redirect/omit credentials.');
globalThis.fetch=async(u,o)=>{const url=new URL(u);assert.equal(url.origin,'https://api.massive.com');return new Response(JSON.stringify({results:[],next_url:'https://evil.invalid/v2/aggs/ticker/AAPL?apiKey=bad'}),{status:200});};
await assert.rejects(loadMarket({provider:'massive',symbols:'AAPL',date,lookback:1,extra:0}),/Invalid provider pagination origin/);
console.log('PASS mock provider cross-origin next page rejected before credentials dispatch.');
