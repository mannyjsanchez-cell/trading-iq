// Discovery views: heat map, technicals, multi-chart and symbol search. Descriptive only; never submits orders.
import {technicals,treemap,resample} from './indicators.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(x,d=2)=>Number.isFinite(x)?x.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
export function initTerminal({getEngine,pick,favs,planned=()=>false}){
 let tiles=[],memo={head:null,rows:[]};
 function readings(e){if(memo.head!==e.audit.head||memo.e!==e)memo={e,head:e.audit.head,rows:e.universe.map(i=>technicals(e.instrument(i)))};return memo.rows;}
 function canvas(c){const w=c.clientWidth,h=c.clientHeight;if(!w||!h)return null;const d=Math.min(devicePixelRatio||1,2);c.width=Math.round(w*d);c.height=Math.round(h*d);const x=c.getContext('2d');x.setTransform(d,0,0,d,0,0);x.clearRect(0,0,w,h);return {x,w,h};}
 function heat(e){
  const g=canvas($('heatmap'));if(!g)return;const {x,w,h}=g,by=$('hmSize').value,rows=readings(e).filter(r=>r.last!==null&&r.change!==null);
  tiles=treemap(rows.map(r=>({...r,weight:by==='equal'?1:Math.max(r.dollar_volume,1)})),0,0,w,h);
  if(!tiles.length){x.fillStyle='#8392a6';x.font='13px system-ui';x.fillText('Waiting for bars. Press Play or +1m.',12,24);$('hmStatus').textContent='';return;}
  for(const t of tiles){const r=t.item,s=Math.min(1,Math.abs(r.change)/3),up=r.change>=0;x.fillStyle=r.flagged?'#26303e':up?`rgb(${22-4*s},${58+62*s},${50+28*s})`:`rgb(${66+88*s},${34+8*s},${42+8*s})`;x.fillRect(t.x+1,t.y+1,t.w-2,t.h-2);
   if(t.w>38&&t.h>20){x.save();x.beginPath();x.rect(t.x+2,t.y+2,t.w-4,t.h-4);x.clip();x.fillStyle='#fff';const f=Math.max(11,Math.min(20,t.w/5));x.font=`650 ${f}px system-ui`;x.fillText(r.ticker,t.x+7,t.y+f+4);if(t.h>f*2+12){x.font=`${Math.max(11,f*0.75)}px system-ui`;x.fillText((up?'+':'')+r.change.toFixed(2)+'%'+(r.flagged?' ⚠':''),t.x+7,t.y+f*2+6);}x.restore();}}
  const up=rows.filter(r=>r.change>0).length;$('hmStatus').textContent=`${rows.length} symbols: ${up} up, ${rows.filter(r=>r.change<0).length} down vs prior close. Grey tiles have stale, late or halted data. Select a tile to open its chart.`;
 }
 function tech(e){
  const f=$('tcFilter').value,s=$('tcSort').value,rows=readings(e).filter(r=>f==='ALL'||f==='PF'&&planned(r.instrument_id)||f==='FAV'&&favs().includes(r.instrument_id)||!r.flagged&&(f==='UP'&&r.trend==='UP'&&r.vwap_gap>0||f==='DOWN'&&r.trend==='DOWN'&&r.vwap_gap<0||f==='HOT'&&r.rsi!==null&&r.rsi>=70||f==='COLD'&&r.rsi!==null&&r.rsi<=30));
  rows.sort((a,b)=>{if(s==='ticker')return a.ticker<b.ticker?-1:1;const p=a[s],q=b[s];if(p===null||q===null)return p===q?0:p===null?1:-1;return q-p||(a.ticker<b.ticker?-1:1);});
  $('tcStatus').textContent=`${rows.length} of ${e.universe.length} symbols`;
  $('tcRows').innerHTML=rows.length?`<table><thead><tr>${['Symbol','Price','Change %','vs VWAP %','RSI 14','EMA 9 vs 21','ATR %','Flags'].map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr><td><button type="button" class="ghost" data-rpick="${esc(r.instrument_id)}">${esc(r.ticker)}</button></td><td>${fmt(r.last)}</td><td class="${r.change>=0?'pos':'neg'}">${fmt(r.change)}</td><td>${fmt(r.vwap_gap)}</td><td>${fmt(r.rsi,1)}</td><td>${r.trend===null?'warming up':r.trend==='UP'?'above':r.trend==='DOWN'?'below':'equal'}</td><td>${fmt(r.atr_pct)}</td><td>${r.flagged?'data / halt':''}</td></tr>`).join('')}</tbody></table>`:'<p class="muted">No symbols match at this replay time.</p>';
 }
 function multi(e){
  const f=favs(),ids=[...f,...e.watchlist().map(r=>r.instrument_id).filter(i=>!f.includes(i))].slice(0,Number($('mcCount').value)),box=$('mcGrid');
  if(box.dataset.ids!==ids.join()){box.dataset.ids=ids.join();box.innerHTML=ids.map(i=>`<button type="button" class="mc" data-rpick="${esc(i)}"><span><b>${esc(e.tickers[i])}</b> <i></i></span><canvas></canvas></button>`).join('');}
  ids.forEach((id,n)=>{const el=box.children[n],I=e.instrument(id),b=resample(I.bars,5),g=canvas(el.querySelector('canvas')),chg=b.length&&I.prior_close?(b.at(-1).c/I.prior_close-1)*100:null,t=el.querySelector('i');t.textContent=chg===null?'waiting':`${fmt(b.at(-1).c)} · ${chg>=0?'+':''}${chg.toFixed(2)}%`;t.className=chg===null?'muted':chg>=0?'pos':'neg';if(!g||!b.length)return;
   const {x,w,h}=g;let lo=I.prior_close??Infinity,hi=I.prior_close??-Infinity;for(const q of b){lo=Math.min(lo,q.l);hi=Math.max(hi,q.h);}const y=p=>4+(h-8)*(1-(p-lo)/(hi-lo||1)),step=w/Math.max(24,b.at(-1).slot+1);
   if(I.prior_close){x.strokeStyle='#5b6b80';x.setLineDash([3,3]);x.beginPath();x.moveTo(0,y(I.prior_close));x.lineTo(w,y(I.prior_close));x.stroke();x.setLineDash([]);}
   for(const q of b){const cx=(q.slot+0.5)*step;x.strokeStyle=x.fillStyle=q.c>=q.o?'#3ecf8e':'#ff6b6b';x.beginPath();x.moveTo(cx,y(q.h));x.lineTo(cx,y(q.l));x.stroke();x.fillRect(cx-step*0.33,y(Math.max(q.o,q.c)),step*0.66,Math.max(1,Math.abs(y(q.o)-y(q.c))));}});
 }
 $('heatmap').addEventListener('click',ev=>{const r=$('heatmap').getBoundingClientRect(),px=ev.clientX-r.left,py=ev.clientY-r.top,t=tiles.find(t=>px>=t.x&&px<t.x+t.w&&py>=t.y&&py<t.y+t.h);if(t)pick(t.item.instrument_id);});
 $('hmSize').onchange=()=>heat(getEngine());$('tcFilter').onchange=$('tcSort').onchange=()=>tech(getEngine());$('mcCount').onchange=()=>multi(getEngine());
 // symbol search
 const box=$('finder'),input=$('fdQuery');let from=null;
 function results(){const e=getEngine(),q=input.value.trim().toUpperCase(),rows=e.watchlist().filter(r=>`${r.ticker} ${r.name}`.toUpperCase().includes(q)).sort((a,b)=>(b.ticker.startsWith(q)-a.ticker.startsWith(q))||0).slice(0,12);$('fdRows').innerHTML=rows.length?rows.map(r=>`<button type="button" class="wrow" data-fd="${esc(r.instrument_id)}"><span class="rk">${favs().includes(r.instrument_id)?'★':''}</span><span class="tk">${esc(r.ticker)}<small>${esc(r.name)}</small></span><span></span><span class="px">${fmt(r.last)}</span></button>`).join(''):'<p class="muted">No loaded symbol matches. Add real symbols from Data.</p>';}
 const close=()=>{box.classList.add('hidden');from?.focus?.();},open=()=>{if(!getEngine()||document.querySelector('.modal:not(.hidden)'))return;from=document.activeElement;input.value='';box.classList.remove('hidden');results();input.focus();};
 const choose=id=>{close();pick(id);};
 input.addEventListener('input',results);$('fdRows').addEventListener('click',ev=>{const b=ev.target.closest('[data-fd]');if(b)choose(b.dataset.fd);});
 box.addEventListener('click',ev=>{if(ev.target===box||ev.target.closest('[data-fdclose]'))close();});
 box.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.stopPropagation();close();}if(ev.key==='Enter'&&ev.target===input){const b=$('fdRows').querySelector('[data-fd]');if(b)choose(b.dataset.fd);}});
 $('btnFind').onclick=open;document.addEventListener('keydown',ev=>{if(ev.key==='/'&&!ev.ctrlKey&&!ev.metaKey&&!ev.altKey&&!ev.target.closest?.('input,textarea,select')){ev.preventDefault();open();}});
 return {heat,tech,multi};
}
