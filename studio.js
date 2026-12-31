// Chart Studio: original canvas chart for the replay. Reads the engine; never submits orders.
import {resample,heikin,sma,ema,bollinger,rsi,macd,atr,vwap,alertHit,TIMEFRAMES} from './indicators.js';
const $=id=>document.getElementById(id);
const C={grid:'#1e2835',text:'#8392a6',bright:'#d7dee8',up:'#3ecf8e',down:'#ff6b6b',blue:'#4cc2ff',gold:'#f2b84b',violet:'#b18cff',pink:'#ff9fd2',orange:'#ff9f5a',bg:'#131a23'};
const PREF='tiq.studio.v1',WORK='tiq.studio.synthetic.v1';
const load=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},save=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
const num=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const short=v=>v>=1e6?(v/1e6).toFixed(1)+'M':v>=1e3?(v/1e3).toFixed(0)+'k':String(Math.round(v));
const LAYERS=['ema','sma','vwap','bb','vol','rsi','macd','atr'],TYPES=['candle','heikin','ohlc','line','area'];
export function initStudio({getEngine,getScenario,getSelected,label,select,toast}){
 const cv=$('studio'),raw=load(PREF,{})||{};
 const pref={mode:raw.mode==='evidence'?'evidence':'studio',tf:TIMEFRAMES.includes(raw.tf)?raw.tf:5,type:TYPES.includes(raw.type)?raw.type:'candle',on:Object.fromEntries(LAYERS.map(k=>[k,typeof raw.on?.[k]==='boolean'?raw.on[k]:['ema','vwap','vol','rsi'].includes(k)])),pct:raw.pct===true};
 let view=null,tool='cursor',cross=null,draft=null,geo=null,compare='',scenario=null,work={drawings:{},alerts:[],favs:[]},announced=new Set(),pointers=new Map(),gesture=null;
 const savePref=()=>save(PREF,pref);
 // Drawings, alerts and favourites persist only for the fictional sessions. Anything derived from licensed prices stays in memory.
 const saveWork=()=>{if(scenario?.source==='synthetic'){const all=load(WORK,{})||{};all[scenario.name]=work;save(WORK,all);}};
 const tickOf=e=>Math.min(e.tick,e.sc.n_minutes-1);
 function bind(){
  const sc=getScenario();if(sc===scenario)return;
  scenario=sc;view=null;cross=null;draft=null;compare='';announced=new Set();
  const w=sc?.source==='synthetic'?(load(WORK,{})||{})[sc.name]:null,ids=new Set(sc.instruments.map(i=>i.id));
  work={drawings:{},alerts:[],favs:[]};
  if(w&&typeof w==='object'){
   for(const [id,list] of Object.entries(w.drawings||{}))if(ids.has(id)&&Array.isArray(list))work.drawings[id]=list.filter(d=>['trend','level'].includes(d?.type)&&[d.m1,d.p1,d.m2,d.p2].every(Number.isFinite)).slice(0,50);
   if(Array.isArray(w.alerts))work.alerts=w.alerts.filter(a=>ids.has(a?.id)&&Number.isFinite(a.price)&&a.price>0&&Number.isInteger(a.after)).slice(0,30);
   if(Array.isArray(w.favs))work.favs=w.favs.filter(i=>ids.has(i));
  }
  // A reset session restarts the clock, so alerts set later in the previous run are re-armed from now.
  const e=getEngine();for(const a of work.alerts)if(a.after>e.tick){a.after=e.tick;a.ref=null;}
  for(const a of work.alerts)if(hit(a)!==null)announced.add(key(a));
  $('stCompare').replaceChildren(new Option('Compare…',''),...sc.instruments.slice().sort((a,b)=>a.ticker<b.ticker?-1:1).map(i=>new Option(i.ticker,i.id)));
 }
 const key=a=>a.id+'|'+a.price+'|'+a.after;
 const hit=a=>alertHit(a,getEngine().instrument(a.id).bars);
 function checkAlerts(){for(const a of work.alerts){const k=key(a);if(announced.has(k))continue;const m=hit(a);if(m!==null){announced.add(k);toast(`Price alert: ${getEngine().tickers[a.id]} reached ${num(a.price)} at ${label(m+1)} ET`);}}}
 function renderAlerts(){
  const e=getEngine();
  $('stAlerts').replaceChildren(...work.alerts.map((a,i)=>{const m=hit(a),s=document.createElement('span');s.className='st-chip'+(m!==null?' hit':'');
   const go=document.createElement('button');go.type='button';go.textContent=`${e.tickers[a.id]} ${num(a.price)} · ${m===null?'waiting':'hit '+label(m+1)}`;go.onclick=()=>select(a.id);
   const x=document.createElement('button');x.type='button';x.textContent='✕';x.setAttribute('aria-label','Remove alert '+go.textContent);x.onclick=()=>{work.alerts.splice(i,1);saveWork();render();};
   s.append(go,x);return s;}));
 }
 function sync(){
  document.querySelectorAll('#chartMode button').forEach(b=>b.classList.toggle('on',b.dataset.mode===pref.mode));
  $('studioPane').classList.toggle('hidden',pref.mode!=='studio');$('evidencePane').classList.toggle('hidden',pref.mode!=='evidence');
  document.querySelectorAll('#stTf button').forEach(b=>{b.classList.toggle('on',Number(b.dataset.tf)===pref.tf);b.setAttribute('aria-pressed',Number(b.dataset.tf)===pref.tf);});
  document.querySelectorAll('#stTools [data-tool]').forEach(b=>{b.classList.toggle('on',b.dataset.tool===tool);b.setAttribute('aria-pressed',b.dataset.tool===tool);});
  document.querySelectorAll('#stLayers input').forEach(b=>{b.checked=b.dataset.layer==='pct'?pref.pct:pref.on[b.dataset.layer];});
  $('stType').value=pref.type;$('stCompare').value=compare;cv.classList.toggle('drawing',tool!=='cursor');
  const fav=work.favs.includes(getSelected());$('stFav').textContent=fav?'★':'☆';$('stFav').setAttribute('aria-pressed',fav);
 }
 function render(){const e=getEngine();if(!e)return;bind();sync();checkAlerts();renderAlerts();if(pref.mode==='studio')draw();}
 function draw(){
  const e=getEngine(),iid=getSelected(),W=cv.clientWidth,H=cv.clientHeight;if(!e||!iid||!W||!H)return;
  const d=Math.min(devicePixelRatio||1,2);cv.width=Math.round(W*d);cv.height=Math.round(H*d);
  const x=cv.getContext('2d');x.setTransform(d,0,0,d,0,0);x.fillStyle=C.bg;x.fillRect(0,0,W,H);x.font='11px system-ui';x.lineWidth=1;
  const I=e.instrument(iid),tf=pref.tf,bars=resample(I.bars,tf,tickOf(e)),slots=Math.ceil(e.sc.n_minutes/tf);
  $('chartTitle').textContent=`${I.ticker} · ${tf} min`;$('chartSub').textContent=`${I.name!==I.ticker?I.name+' · ':''}prior close ${num(I.prior_close)}`;
  if(!bars.length){geo=null;x.fillStyle=C.text;x.fillText('Waiting for bars. Press Play or +1m.',14,26);$('stLegend').textContent='';return;}
  const lastSlot=bars.at(-1).slot;
  if(!view||view.tf!==tf){const n=Math.min(slots+2,Math.max(24,Math.min(90,lastSlot+6)));view={tf,n,from:Math.max(0,lastSlot+4-n),follow:true};}
  if(view.follow){view.n=Math.max(view.n,Math.min(24,slots+2));view.from=Math.max(0,lastSlot+4-view.n);}
  const L=8,R=58,T=10,B=22,plotW=W-L-R,panes=['vol','rsi','macd','atr'].filter(k=>pref.on[k]),avail=H-T-B,ph=panes.length?Math.min(78,avail*0.48/panes.length):0,mainH=avail-ph*panes.length;
  const X=s=>L+(s-view.from+0.5)*plotW/view.n,bw=Math.max(1,Math.min(18,plotW/view.n*0.68)),vis=b=>b.slot>=view.from-1&&b.slot<=view.from+view.n;
  const shown=(pref.type==='heikin'?heikin(bars):bars),close=bars.map(b=>b.c),lines=[];
  if(pref.on.ema){lines.push(['EMA 9',ema(close,9),C.blue],['EMA 21',ema(close,21),C.gold]);}
  if(pref.on.sma)lines.push(['SMA 20',sma(close,20),C.pink]);
  if(pref.on.vwap)lines.push(['VWAP',vwap(I.bars,bars),C.violet]);
  const bb=pref.on.bb?bollinger(close):null;
  let other=null;if(compare&&compare!==iid){const J=e.instrument(compare);if(J.prior_close>0&&I.prior_close>0){const map=resample(J.bars,tf).map(b=>({slot:b.slot,v:I.prior_close*b.c/J.prior_close,chg:(b.c/J.prior_close-1)*100}));other={ticker:J.ticker,map};}}
  let lo=Infinity,hi=-Infinity;const see=v=>{if(Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}};
  shown.forEach((b,i)=>{if(!vis(b))return;see(b.l);see(b.h);for(const l of lines)see(l[1][i]??NaN);if(bb){see(bb.up[i]??NaN);see(bb.lo[i]??NaN);}});
  if(other)other.map.filter(vis).forEach(b=>see(b.v));
  if(!Number.isFinite(lo)){lo=close.at(-1)*0.99;hi=close.at(-1)*1.01;}
  const pad=(hi-lo)*0.08||hi*0.002||0.1;lo-=pad;hi+=pad;
  const Y=p=>T+mainH*(1-(p-lo)/(hi-lo)),P=y=>lo+(hi-lo)*(1-(y-T)/mainH),asPct=(pref.pct||!!other)&&I.prior_close>0,axis=p=>asPct?((p/I.prior_close-1)*100).toFixed(2)+'%':num(p);
  geo={L,R,T,W,H,plotW,mainH,X,Y,P,tf,iid,bars,slotAt:px=>view.from+(px-L)/plotW*view.n-0.5,bottom:H-B};
  // grid and axes
  for(let i=0;i<=4;i++){const p=lo+(hi-lo)*(i+0.5)/5,y=Y(p);x.strokeStyle=C.grid;x.beginPath();x.moveTo(L,y);x.lineTo(W-R,y);x.stroke();x.fillStyle=C.text;x.fillText(axis(p),W-R+5,y+4);}
  const minutes=view.n*tf,step=[5,10,15,30,60,120].find(s=>minutes/s<=Math.max(3,plotW/90))||120;
  for(let m=0;m<=e.sc.n_minutes;m+=step){const px=X(m/tf)-plotW/view.n/2;if(px<L-1||px>W-R)continue;x.strokeStyle=C.grid;x.beginPath();x.moveTo(px,T);x.lineTo(px,H-B);x.stroke();x.fillStyle=C.text;x.fillText(label(m),Math.min(px+2,W-R-28),H-7);}
  x.save();x.beginPath();x.rect(L,0,plotW,H-B);x.clip();
  if(I.halt_window){const a=X(I.halt_window[0]/tf)-plotW/view.n/2,b=X((I.halt_window[1]+1)/tf)-plotW/view.n/2;if(tickOf(e)>=I.halt_window[0]){x.fillStyle='rgba(255,107,107,.10)';x.fillRect(a,T,b-a,mainH);}}
  const path=(vals,color,width=1.5,yy=Y)=>{x.strokeStyle=color;x.lineWidth=width;x.beginPath();let s=false;vals.forEach((v,i)=>{if(v===null||v===undefined||!vis(bars[i]))return;s?x.lineTo(X(bars[i].slot),yy(v)):x.moveTo(X(bars[i].slot),yy(v));s=true;});x.stroke();x.lineWidth=1;};
  if(bb){path(bb.up,'rgba(76,194,255,.55)',1);path(bb.lo,'rgba(76,194,255,.55)',1);path(bb.mid,'rgba(76,194,255,.3)',1);}
  if(pref.type==='line'||pref.type==='area'){
   if(pref.type==='area'){const v=bars.filter(vis);if(v.length){x.fillStyle='rgba(76,194,255,.14)';x.beginPath();x.moveTo(X(v[0].slot),T+mainH);v.forEach(b=>x.lineTo(X(b.slot),Y(b.c)));x.lineTo(X(v.at(-1).slot),T+mainH);x.fill();}}
   path(close,C.bright,2);
  }else for(const b of shown){if(!vis(b))continue;const c=b.c>=b.o?C.up:C.down,cx=X(b.slot);x.strokeStyle=x.fillStyle=c;x.globalAlpha=b.partial?0.6:1;x.beginPath();x.moveTo(cx,Y(b.h));x.lineTo(cx,Y(b.l));
   if(pref.type==='ohlc'){x.moveTo(cx-bw/2,Y(b.o));x.lineTo(cx,Y(b.o));x.moveTo(cx,Y(b.c));x.lineTo(cx+bw/2,Y(b.c));x.stroke();}
   else{x.stroke();const y1=Y(Math.max(b.o,b.c));x.fillRect(cx-bw/2,y1,bw,Math.max(1,Y(Math.min(b.o,b.c))-y1));}x.globalAlpha=1;}
  for(const l of lines)path(l[1],l[2]);
  if(other){x.strokeStyle=C.orange;x.lineWidth=2;x.beginPath();let s=false;for(const b of other.map){if(!vis(b))continue;s?x.lineTo(X(b.slot),Y(b.v)):x.moveTo(X(b.slot),Y(b.v));s=true;}x.stroke();x.lineWidth=1;}
  const level=(p,color,text,dash=[5,4])=>{if(p<lo||p>hi)return;x.strokeStyle=x.fillStyle=color;x.setLineDash(dash);x.beginPath();x.moveTo(L,Y(p));x.lineTo(W-R,Y(p));x.stroke();x.setLineDash([]);if(text)x.fillText(text,L+4,Y(p)-4);};
  if(I.prior_close)level(I.prior_close,'#5b6b80','prior close');
  if(I.position?.qty)level(I.position.avg_cost,C.blue,`paper position ${I.position.qty} @ ${num(I.position.avg_cost)}`);
  for(const a of work.alerts)if(a.id===iid)level(a.price,C.gold,'alert '+num(a.price),[2,3]);
  for(const g of [...(work.drawings[iid]||[]),...(draft?.id===iid?[draft]:[])]){
   if(g.type==='level'){level(g.p1,C.pink,num(g.p1),[]);continue;}
   const x1=X(g.m1/tf),x2=X(g.m2/tf),y1=Y(g.p1),y2=Y(g.p2);
   if(g.type==='measure'){const up=g.p2>=g.p1;x.fillStyle=up?'rgba(62,207,142,.15)':'rgba(255,107,107,.15)';x.fillRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));const t=`${up?'+':''}${num(g.p2-g.p1)} (${num((g.p2/g.p1-1)*100)}%) · ${Math.round(Math.abs(g.m2-g.m1))} min`;x.font='600 12px system-ui';x.fillStyle=up?C.up:C.down;x.fillText(t,Math.max(L+4,Math.min(x2,W-R-x.measureText(t).width-4)),Math.max(T+14,Math.min(y1,y2)-6));x.font='11px system-ui';continue;}
   x.strokeStyle=C.pink;x.lineWidth=2;x.beginPath();x.moveTo(x1,y1);x.lineTo(x2,y2);x.stroke();x.lineWidth=1;x.fillStyle=C.pink;for(const [a,b] of [[x1,y1],[x2,y2]]){x.beginPath();x.arc(a,b,3,0,7);x.fill();}
  }
  if(I.alert){const px=X(Math.floor(I.alert.minute/tf));x.strokeStyle=x.fillStyle=C.gold;x.beginPath();x.moveTo(px,T);x.lineTo(px,T+mainH);x.stroke();x.fillText(`⚑ ${I.alert.minute_et}`,px+4,T+12);}
  const sessionStart=Date.parse(e.asOf(0));
  for(const o of e.oms.orders.values())if(o.instrument_id===iid)for(const f of o.fills){const m=Math.round((Date.parse(f.as_of)-sessionStart)/60000),px=X(Math.floor(m/tf)),py=Y(f.price),buy=o.side==='BUY',s=buy?1:-1;if(!Number.isFinite(px))continue;x.fillStyle=buy?C.up:C.down;x.strokeStyle='#fff';x.beginPath();x.moveTo(px,py+s*3);x.lineTo(px-6,py+s*14);x.lineTo(px+6,py+s*14);x.closePath();x.fill();x.stroke();}
  // lower panes
  const read={};
  panes.forEach((k,i)=>{const top=T+mainH+ph*i,h=ph-16,y0=top+14;x.strokeStyle='#2a3647';x.beginPath();x.moveTo(L,top);x.lineTo(W-R,top);x.stroke();
   if(k==='vol'){const max=Math.max(1,...bars.filter(vis).map(b=>b.v));for(const b of bars)if(vis(b)){x.fillStyle=b.c>=b.o?'rgba(62,207,142,.55)':'rgba(255,107,107,.55)';const hh=h*b.v/max;x.fillRect(X(b.slot)-bw/2,y0+h-hh,bw,hh);}x.fillStyle=C.text;x.fillText('Volume',L+4,top+11);return;}
   const s=k==='rsi'?{'RSI 14':[rsi(close),C.violet]}:k==='atr'?{'ATR 14':[atr(bars),C.gold]}:(()=>{const m=macd(close);return {'MACD':[m.line,C.blue],'Signal':[m.signal,C.gold],hist:[m.hist,null]};})();
   let a=k==='rsi'?0:Infinity,z=k==='rsi'?100:-Infinity;if(k!=='rsi'){for(const [v] of Object.values(s))v.forEach((q,j)=>{if(q!==null&&vis(bars[j])){a=Math.min(a,q);z=Math.max(z,q);}});if(k==='macd'){a=Math.min(a,0);z=Math.max(z,0);}if(!Number.isFinite(a)){a=0;z=1;}if(a===z)z=a+1e-6;}
   const yy=v=>y0+h*(1-(v-a)/(z-a));
   if(k==='rsi')for(const v of [30,70]){x.strokeStyle='#33425a';x.setLineDash([3,3]);x.beginPath();x.moveTo(L,yy(v));x.lineTo(W-R,yy(v));x.stroke();x.setLineDash([]);}
   if(s.hist)s.hist[0].forEach((v,j)=>{if(v===null||!vis(bars[j]))return;x.fillStyle=v>=0?'rgba(62,207,142,.45)':'rgba(255,107,107,.45)';x.fillRect(X(bars[j].slot)-bw/2,Math.min(yy(0),yy(v)),bw,Math.max(1,Math.abs(yy(v)-yy(0))));});
   for(const [n,[v,c]] of Object.entries(s)){if(!c)continue;path(v,c,1.5,yy);read[n]=v;}
   const ready=Object.values(s)[0][0].some(v=>v!==null);x.fillStyle=C.text;x.fillText((k==='rsi'?'RSI 14':k==='atr'?'ATR 14':'MACD 12 26 9')+(ready?'':' · needs more bars'),L+4,top+11);
  });
  let idx=bars.length-1;
  if(cross){const s=Math.round(geo.slotAt(cross.x));const f=bars.findIndex(b=>b.slot===s);if(f>=0)idx=f;const cx=X(s);x.strokeStyle='#c9d4e3';x.setLineDash([3,3]);x.beginPath();x.moveTo(cx,T);x.lineTo(cx,H-B);if(cross.y<T+mainH){x.moveTo(L,cross.y);x.lineTo(W-R,cross.y);}x.stroke();x.setLineDash([]);}
  x.restore();
  const tag=(p,color)=>{if(p<lo||p>hi)return;const y=Y(p);x.fillStyle=color;x.fillRect(W-R+1,y-8,R-2,16);x.fillStyle='#08111c';x.font='600 11px system-ui';x.fillText(axis(p),W-R+5,y+4);x.font='11px system-ui';};
  tag(close.at(-1),bars.at(-1).c>=bars.at(-1).o?C.up:C.down);if(cross&&cross.y<T+mainH)tag(P(cross.y),'#c9d4e3');
  const b=bars[idx],q=[`${label(b.m)} ET`,`O ${num(b.o)}`,`H ${num(b.h)}`,`L ${num(b.l)}`,`C ${num(b.c)}`,`Vol ${short(b.v)}`,...lines.map(l=>`${l[0]} ${num(l[1][idx]??NaN)}`),...Object.entries(read).map(([n,v])=>`${n} ${num(v[idx]??NaN,n==='RSI 14'?1:3)}`)];
  if(other){const o=other.map.find(o=>o.slot===b.slot);q.push(`${other.ticker} ${o?num(o.chg)+'%':'—'} vs prior close`);}
  if(pref.type==='heikin')q.push('Heikin-Ashi candles are averaged; O H L C shown are actual');if(b.partial)q.push('bar still forming');
  $('stLegend').textContent=q.join('  ·  ');
 }
 function zoom(f,cx=null){if(!view||!geo)return;const e=getEngine(),max=Math.ceil(e.sc.n_minutes/pref.tf)+6,n=Math.max(8,Math.min(max,view.n*f));if(cx===null&&view.follow){view.n=n;draw();return;}const s=geo.slotAt(cx??geo.L+geo.plotW/2)+0.5,r=(s-view.from)/view.n;view.from=s-r*n;view.n=n;view.follow=false;clamp();draw();}
 function clamp(){const max=Math.ceil(getEngine().sc.n_minutes/pref.tf)+6;view.from=Math.max(-2,Math.min(view.from,max-Math.min(view.n,max)*0.3));}
 const pos=ev=>{const r=cv.getBoundingClientRect();return {x:ev.clientX-r.left,y:ev.clientY-r.top};};
 const point=p=>({m:Math.max(0,Math.min(getEngine().sc.n_minutes,geo.slotAt(p.x)*pref.tf)),p:geo.P(Math.max(geo.T,Math.min(p.y,geo.T+geo.mainH)))});
 function eraseAt(p){const list=work.drawings[geo.iid]||[];let best=-1,dist=14;list.forEach((g,i)=>{let d;if(g.type==='level')d=Math.abs(geo.Y(g.p1)-p.y);else{const x1=geo.X(g.m1/geo.tf),y1=geo.Y(g.p1),x2=geo.X(g.m2/geo.tf),y2=geo.Y(g.p2),l=(x2-x1)**2+(y2-y1)**2,t=l?Math.max(0,Math.min(1,((p.x-x1)*(x2-x1)+(p.y-y1)*(y2-y1))/l)):0;d=Math.hypot(p.x-x1-t*(x2-x1),p.y-y1-t*(y2-y1));}if(d<dist){dist=d;best=i;}});if(best>=0){list.splice(best,1);saveWork();}}
 cv.addEventListener('pointerdown',ev=>{if(!geo)return;const p=pos(ev);pointers.set(ev.pointerId,p);try{cv.setPointerCapture(ev.pointerId);}catch{}
  if(pointers.size===2){const [a,b]=[...pointers.values()];gesture={pinch:Math.abs(a.x-b.x)||1};draft=null;return;}
  if(tool==='cursor'){gesture={x:p.x,from:view.from};cross=p;}
  else if(tool==='erase'){eraseAt(p);draft=null;}
  else{const q=point(p);draft={id:geo.iid,type:tool,m1:q.m,p1:q.p,m2:q.m,p2:q.p};}
  draw();});
 cv.addEventListener('pointermove',ev=>{if(!geo)return;const p=pos(ev);if(pointers.has(ev.pointerId))pointers.set(ev.pointerId,p);
  if(gesture?.pinch&&pointers.size===2){const [a,b]=[...pointers.values()],w=Math.abs(a.x-b.x)||1;zoom(gesture.pinch/w,(a.x+b.x)/2);gesture.pinch=w;return;}
  if(tool==='cursor'){cross=p;if(gesture&&'from' in gesture&&pointers.size){const dx=p.x-gesture.x;if(Math.abs(dx)>4){view.follow=false;view.from=gesture.from-dx/geo.plotW*view.n;clamp();}}}
  else if(draft&&pointers.size){const q=point(p);draft.m2=q.m;draft.p2=q.p;if(draft.type==='level')draft.p1=q.p;}
  else cross=p;
  draw();});
 const done=ev=>{pointers.delete(ev.pointerId);if(!pointers.size)gesture=null;
  if(ev.type==='pointercancel')draft=null;
  if(draft&&draft.type!=='measure'){const {id,...g}=draft;const moved=geo&&Math.hypot(geo.X(g.m1/geo.tf)-geo.X(g.m2/geo.tf),geo.Y(g.p1)-geo.Y(g.p2))>5;if(g.type==='level'||moved){const list=(work.drawings[id]||=[]);if(list.length>=50)toast('Limit of 50 drawings per symbol reached');else list.push(g);saveWork();}draft=null;}
  if(geo)draw();};
 cv.addEventListener('pointerup',done);cv.addEventListener('pointercancel',done);cv.addEventListener('pointerleave',()=>{if(!pointers.size){cross=null;if(geo)draw();}});
 // Plain wheel keeps scrolling the page; Ctrl or Cmd plus wheel (and trackpad pinch) zooms.
 cv.addEventListener('wheel',ev=>{if(!geo||!(ev.ctrlKey||ev.metaKey))return;ev.preventDefault();zoom(ev.deltaY>0?1.12:0.89,pos(ev).x);},{passive:false});
 cv.addEventListener('dblclick',()=>{view=null;draw();});
 cv.addEventListener('keydown',ev=>{if(!geo)return;const w=geo.plotW/view.n;if(ev.key==='ArrowLeft'||ev.key==='ArrowRight'){const base=cross||{x:geo.X(geo.bars.at(-1).slot),y:geo.Y(geo.bars.at(-1).c)};cross={x:Math.max(geo.L,Math.min(geo.L+geo.plotW-1,base.x+(ev.key==='ArrowLeft'?-w:w))),y:base.y};draw();}else if(ev.key==='+'||ev.key==='=')zoom(0.8);else if(ev.key==='-')zoom(1.25);else if(ev.key==='Escape'){cross=null;draft=null;tool='cursor';render();}else return;ev.preventDefault();});
 $('chartMode').addEventListener('click',ev=>{const b=ev.target.closest('[data-mode]');if(b){pref.mode=b.dataset.mode;savePref();sync();window.dispatchEvent(new Event('resize'));}});
 $('stTf').addEventListener('click',ev=>{const b=ev.target.closest('[data-tf]');if(b){pref.tf=Number(b.dataset.tf);view=null;cross=null;savePref();render();}});
 $('stType').onchange=()=>{pref.type=$('stType').value;savePref();render();};
 $('stCompare').onchange=()=>{compare=$('stCompare').value;render();};
 $('stLayers').addEventListener('change',ev=>{const k=ev.target.dataset.layer;if(!k)return;if(k==='pct')pref.pct=ev.target.checked;else pref.on[k]=ev.target.checked;savePref();render();});
 $('stTools').addEventListener('click',ev=>{const b=ev.target.closest('[data-tool]');if(b){tool=b.dataset.tool;draft=null;render();}});
 $('stIn').onclick=()=>zoom(0.75);$('stOut').onclick=()=>zoom(1.33);$('stFit').onclick=()=>{const e=getEngine(),n=Math.ceil(e.sc.n_minutes/pref.tf)+2;view={tf:pref.tf,n,from:-1,follow:false};draw();};$('stNow').onclick=()=>{view=null;cross=null;draw();};
 $('stClear').onclick=()=>{const id=getSelected();if(!(work.drawings[id]||[]).length)return;if(!window.confirm('Remove all drawings on this symbol?'))return;delete work.drawings[id];saveWork();draw();};
 $('stFav').onclick=()=>{const id=getSelected();if(!id)return;const i=work.favs.indexOf(id);i<0?work.favs.push(id):work.favs.splice(i,1);saveWork();window.dispatchEvent(new Event('resize'));};
 $('stAlertAdd').onclick=()=>{const e=getEngine(),id=getSelected(),price=Number($('stAlertPx').value),last=e.lastPrices()[id];if(!(price>0)||!Number.isFinite(price)){toast('Enter a price above zero');return;}if(work.alerts.length>=30){toast('Limit of 30 price alerts reached');return;}const a={id,price,after:e.tick,ref:last??null};if(work.alerts.some(b=>key(b)===key(a)))return;work.alerts.push(a);saveWork();$('stAlertPx').value='';render();};
 $('stPng').onclick=()=>{if(!geo)return;cross=null;draw();const c=document.createElement('canvas');c.width=cv.width;c.height=cv.height+Math.round(26*cv.width/cv.clientWidth);const g=c.getContext('2d'),k=cv.width/cv.clientWidth;g.fillStyle=C.bg;g.fillRect(0,0,c.width,c.height);g.drawImage(cv,0,0);g.scale(k,k);g.fillStyle=C.text;g.font='11px system-ui';g.fillText(`${$('chartTitle').textContent} · ${scenario.session_date} · ${scenario.source==='synthetic'?'FICTIONAL SYNTHETIC DATA':'historical replay'} · Trading IQ, paper only`,8,cv.clientHeight+17);c.toBlob(b=>{const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=`trading-iq-${getEngine().tickers[geo.iid]}-${pref.tf}m.png`;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);});};
 return {render,check:()=>{if(getEngine()){bind();checkAlerts();}},mode:()=>pref.mode,favs:()=>{bind();return work.favs;}};
}
