// Versioned, allow-listed static app shell only. Never cache provider requests, credentials,
// custom strategy input, or licensed data. Update activates only after old tabs close.
const CACHE="trading-iq-shell-v0.7.0";
const FILES=["./","./index.html","./app.css","./app.js","./engine.js","./data.js","./journal.js","./research.js","./research-ui.js","./indicators.js","./studio.js","./terminal.js","./directory.js","./portfolio.js","./portfolio-ui.js","./backtest-worker.js","./install.js","./manifest.webmanifest","./release.json","./icon.svg","./icons/icon-192.png","./icons/icon-512.png","./data/demo.json","./data/reference.json","./data/demo_history.json","./data/reference_history.json","./pysignal.js","./pysignal-worker.js","./py/contract.py","./py/example_signal.py","./py/rel_cum_volume.py","./py/harness.py","./py/policy.py"];
const paths=new Set(FILES.map(x=>new URL(x,self.registration.scope).pathname));
self.addEventListener("install",event=>event.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(FILES.map(x=>new Request(new URL(x,self.registration.scope),{cache:"reload",credentials:"same-origin"})));})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith("trading-iq-shell-")&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener("fetch",event=>{
 const r=event.request,u=new URL(r.url);
 if(r.method!=="GET"||u.origin!==self.location.origin||!paths.has(u.pathname)||u.search)return;
 // Query parameters are never cached; navigation is served from release-matched shell.
 if(r.mode==="navigate"){event.respondWith(caches.open(CACHE).then(c=>c.match(new URL("./index.html",self.registration.scope)).then(x=>x||fetch(r))));return;}
 event.respondWith(caches.open(CACHE).then(c=>c.match(r).then(x=>x||fetch(r))));
});
