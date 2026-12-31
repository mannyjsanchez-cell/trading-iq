import {DIRECTORY,DIRECTORY_AS_OF} from './directory.js';
import {findStocks,findSectors,addTickers,removeTickers,parseShares,summarize,cleanBook,TICKER,LOAD_LIMIT,MAX_HOLDINGS} from './portfolio.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(x,d=2)=>Number.isFinite(x)?x.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—',KEY='tiq.portfolios.v1',DEMO='Fictional demo symbols';
export function initPortfolio({getEngine,getScenario,pick,openData,toast}){
 let book;try{book=cleanBook(JSON.parse(localStorage.getItem(KEY)));}catch{book=cleanBook(null);}
 let undo=null,drag=null;const open=new Set();
 const cur=()=>book.lists[book.active],have=()=>new Set(cur().holdings.map(h=>h.t));
 const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(book));}catch{toast('Could not save on this device');}};
 function entries(){const sc=getScenario();return sc?.source==='synthetic'?[...DIRECTORY,...sc.instruments.map(i=>({ticker:i.ticker,name:i.name,sector:DEMO}))]:DIRECTORY;}
 const info=t=>entries().find(e=>e.ticker===t)||{ticker:t,name:'Added by ticker',sector:/^(SYN\d+|FCT[A-D])$/.test(t)?DEMO:'Other'};
 const members=s=>entries().filter(e=>e.sector===s).map(e=>e.ticker);
 const idOf=t=>getEngine()?.universe.find(i=>getEngine().tickers[i]===t);
 function change(next,message){undo={active:book.active,holdings:cur().holdings};cur().holdings=next;save();$('pfStatus').textContent=message;$('pfUndo').disabled=false;render(true);}
 function add(ts,label){const r=addTickers(cur().holdings,ts);if(!r.added){$('pfStatus').textContent=r.full?`Portfolio is full (${MAX_HOLDINGS} stocks).`:`${label} is already in this portfolio.`;return;}change(r.holdings,`Added ${ts.length>1?`${r.added} from ${label}`:label}.${r.full?` ${r.full} left out: the limit is ${MAX_HOLDINGS}.`:''}`);}
 function drop(ts,label){const next=removeTickers(cur().holdings,ts),n=cur().holdings.length-next.length;if(n)change(next,`Removed ${n>1?`${n} from ${label}`:label}.`);}
 const grip='<span class="grip" aria-hidden="true">⠿</span>';
 const stockRow=(e,mine)=>`<div class="pf-row" data-drag="find" data-t="${esc(e.ticker)}" data-label="${esc(e.ticker)}">${grip}<span class="pf-name"><b>${esc(e.ticker)}</b><small>${esc(e.name)}</small></span><button type="button" data-add="${esc(e.ticker)}" aria-label="${mine.has(e.ticker)?'Remove':'Add'} ${esc(e.name)}">${mine.has(e.ticker)?'✓ Added':'+ Add'}</button></div>`;
 function renderFind(){
  const q=$('pfQuery').value.trim(),all=entries(),mine=have(),sectors=findSectors(q,all),stocks=findStocks(q,all).slice(0,40);let html='';
  for(const s of sectors){const m=members(s),n=m.filter(t=>mine.has(t)).length,o=open.has(s);html+=`<div class="pf-row pf-sector" data-drag="find" data-sector="${esc(s)}" data-label="${esc(s)}">${grip}<button type="button" class="pf-open" data-open="${esc(s)}" aria-expanded="${o}">${o?'▾':'▸'} ${esc(s)} <small>${n?n+' of ':''}${m.length}</small></button><button type="button" data-addsector="${esc(s)}" ${n===m.length?'disabled':''} aria-label="Add all of ${esc(s)}">${n===m.length?'✓ All':'+ All'}</button></div>`;if(o)html+=all.filter(e=>e.sector===s).map(e=>stockRow(e,mine)).join('');}
  if(q&&stocks.length)html+=(sectors.length?'<h4>Companies and funds</h4>':'')+stocks.map(e=>stockRow(e,mine)).join('');
  const t=q.toUpperCase();if(q&&TICKER.test(t)&&!all.some(e=>e.ticker===t))html+=`<h4>Not in the directory</h4><div class="pf-row" data-drag="find" data-t="${esc(t)}" data-label="${esc(t)}">${grip}<span class="pf-name"><b>${esc(t)}</b><small>Use exactly this ticker, unverified</small></span><button type="button" data-add="${esc(t)}">${mine.has(t)?'✓ Added':'+ Add'}</button></div>`;
  $('pfFound').innerHTML=html||'<p class="muted small">No match. Try part of the name, a ticker or a sector.</p>';
 }
 function price(t){const id=idOf(t);if(!id)return null;const e=getEngine();return {last:e.lastPrices()[id],prior:e.sc.prior_close[id]};}
 function renderList(){
  const s=summarize(cur().holdings,price),groups=new Map();for(const r of s.rows){const k=info(r.t).sector;groups.has(k)?groups.get(k).push(r):groups.set(k,[r]);}
  $('pfSummary').innerHTML=[['Holdings',s.rows.length],['Sectors',groups.size],['Value ($)',s.valued?fmt(s.total):'—'],['Day change ($)',s.valued?fmt(s.day):'—']].map(([a,b])=>`<div class="research-stat"><small>${a}</small><b>${esc(b)}</b></div>`).join('');
  $('pfList').innerHTML=s.rows.length?[...groups].sort((a,b)=>a[0]<b[0]?-1:1).map(([k,rows])=>{const w=rows.reduce((x,r)=>x+(r.weight??0),0);return `<div class="pf-row pf-sector" data-drag="mine" data-group="${esc(k)}" data-label="${esc(k)}">${grip}<span class="pf-name"><b>${esc(k)}</b><small>${rows.length} ${rows.length===1?'holding':'holdings'}${rows.some(r=>r.weight!==null)?` · ${fmt(w,1)}% of value`:''}</small></span><button type="button" data-dropgroup="${esc(k)}" aria-label="Remove all of ${esc(k)}">Remove all</button></div>`+rows.map(r=>`<div class="pf-row" data-drag="mine" data-t="${esc(r.t)}" data-label="${esc(r.t)}">${grip}<button type="button" class="pf-open" data-chart="${esc(r.t)}" ${idOf(r.t)?'':'disabled'} aria-label="Open chart for ${esc(r.t)}"><b>${esc(r.t)}</b><small>${esc(info(r.t).name)}</small></button><span class="pf-px">${r.last===null?'<small>no price</small>':`${fmt(r.last)}<small class="${r.change>=0?'pos':'neg'}">${r.change===null?'':(r.change>=0?'+':'')+fmt(r.change)+'%'}${r.weight===null?'':' · '+fmt(r.weight,1)+'%'}</small>`}</span><input type="number" min="0" step="any" inputmode="decimal" placeholder="Shares" data-shares="${esc(r.t)}" value="${r.shares??''}" aria-label="Shares of ${esc(r.t)}"><button type="button" class="pf-x" data-drop="${esc(r.t)}" aria-label="Remove ${esc(r.t)}">✕</button></div>`).join('');}).join(''):'<p class="pf-empty">Drag stocks or a whole sector here,<br>or press + Add in the list.</p>';
  const real=s.rows.filter(r=>info(r.t).sector!==DEMO).length;$('pfLoad').disabled=!real;$('pfClear').disabled=!s.rows.length;
  $('pfNote').textContent=s.rows.length&&s.priced<s.rows.length?`${s.valued?`Value and percentages cover only the ${s.valued} of ${s.rows.length} holdings with both a price and shares. `:''}${s.priced} of ${s.rows.length} have prices in the replay loaded now. Load prices uses your own data key, up to ${LOAD_LIMIT} symbols at a time.`:'';
 }
 function renderBook(){$('pfPick').replaceChildren(...book.lists.map((l,i)=>new Option(l.name,i)));$('pfPick').value=book.active;$('pfDelete').disabled=book.lists.length<2;}
 function render(force=false){if(drag)return;if(!force&&$('r-pf').contains(document.activeElement)&&document.activeElement.matches('input[data-shares]'))return;renderBook();renderFind();renderList();}
 $('pfQuery').addEventListener('input',()=>{renderFind();$('pfFound').scrollTop=0;});
 $('pfQuery').addEventListener('keydown',ev=>{if(ev.key!=='Enter')return;ev.preventDefault();const b=[...$('pfFound').querySelectorAll('[data-add]')].find(b=>!have().has(b.dataset.add));if(b&&$('pfQuery').value.trim()){add([b.dataset.add],b.dataset.add);$('pfQuery').select();}});
 $('pfFound').addEventListener('click',ev=>{const b=ev.target.closest('button');if(!b)return;const d=b.dataset;if(d.open){open.has(d.open)?open.delete(d.open):open.add(d.open);renderFind();[...$('pfFound').querySelectorAll('[data-open]')].find(x=>x.dataset.open===d.open)?.focus();}else if(d.addsector)add(members(d.addsector),d.addsector);else if(d.add)have().has(d.add)?drop([d.add],d.add):add([d.add],d.add);});
 const group=k=>cur().holdings.filter(h=>info(h.t).sector===k).map(h=>h.t);
 $('pfList').addEventListener('click',ev=>{const b=ev.target.closest('button');if(!b)return;const d=b.dataset;if(d.drop)drop([d.drop],d.drop);else if(d.dropgroup)drop(group(d.dropgroup),d.dropgroup);else if(d.chart){const id=idOf(d.chart);if(id)pick(id);}});
 $('pfList').addEventListener('change',ev=>{const t=ev.target.dataset.shares;if(!t)return;try{const n=parseShares(ev.target.value);cur().holdings=cur().holdings.map(h=>h.t===t?{...h,shares:n}:h);save();$('pfStatus').textContent=`${t}: ${n===null?'shares cleared':n+' shares'}.`;}catch(e){$('pfStatus').textContent=e.message;}renderList();});
 $('pfUndo').onclick=()=>{if(!undo||undo.active!==book.active)return;cur().holdings=undo.holdings;undo=null;$('pfUndo').disabled=true;save();$('pfStatus').textContent='Last change undone.';render(true);};
 $('pfClear').onclick=()=>change([],'Portfolio emptied. Undo brings it back.');
 const swap=i=>{book.active=i;undo=null;$('pfUndo').disabled=true;$('pfStatus').textContent='';save();render(true);};
 $('pfPick').onchange=()=>swap(Number($('pfPick').value));
 $('pfNew').onclick=()=>{if(book.lists.length>=20){toast('Limit of 20 portfolios reached');return;}const n=window.prompt('Name the new portfolio')?.trim();if(n){book.lists.push({name:n.slice(0,40),holdings:[]});swap(book.lists.length-1);}};
 $('pfRename').onclick=()=>{const n=window.prompt('Rename portfolio',cur().name)?.trim();if(n){cur().name=n.slice(0,40);save();render(true);}};
 $('pfDelete').onclick=()=>{if(book.lists.length>1&&window.confirm(`Delete "${cur().name}"? This cannot be undone.`)){book.lists.splice(book.active,1);swap(0);}};
 $('pfLoad').onclick=()=>{const ts=cur().holdings.map(h=>h.t).filter(t=>info(t).sector!==DEMO);openData();$('dSymbols').value=ts.slice(0,LOAD_LIMIT).join(' ');$('dMsg').textContent=ts.length>LOAD_LIMIT?`Filled in the first ${LOAD_LIMIT} of ${ts.length} holdings; edit the list to choose others.`:`Filled in ${ts.length} symbols from ${cur().name}.`;$('dForm').scrollIntoView({block:'start'});};
 // One pointer-based drag for mouse and touch. On touch, drag by the ⠿ grip so the list still scrolls.
 const root=$('r-pf'),dock=$('pfDock'),ghost=$('pfGhost');
 const zoneAt=(x,y)=>{const el=document.elementFromPoint(x,y);if(!el)return null;if(el.closest('#pfDock'))return drag.from==='find'?'mine':'find';return el.closest('#pfMine')?'mine':el.closest('#pfFinder')?'find':null;};
 const end=()=>{if(!drag)return;drag=null;for(const e of [dock,ghost])e.classList.add('hidden');$('pfMine').classList.remove('over');$('pfFinder').classList.remove('over');document.body.classList.remove('dragging');};
 root.addEventListener('pointerdown',ev=>{const row=ev.target.closest('[data-drag]');if(!row||ev.button||drag)return;const g=ev.target.closest('.grip');if(!g&&(ev.pointerType!=='mouse'||ev.target.closest('input,[data-add],[data-addsector],[data-drop],[data-dropgroup]')))return;
  const d=row.dataset;drag={id:ev.pointerId,x:ev.clientX,y:ev.clientY,from:d.drag,label:d.label,ts:d.t?[d.t]:d.sector?members(d.sector):group(d.group),live:false};if(g)ev.preventDefault();});
 window.addEventListener('pointermove',ev=>{if(!drag||ev.pointerId!==drag.id)return;
  if(!drag.live){if(Math.hypot(ev.clientX-drag.x,ev.clientY-drag.y)<6)return;drag.live=true;document.body.classList.add('dragging');ghost.textContent=drag.label+(drag.ts.length>1?` (${drag.ts.length})`:'');dock.textContent=drag.from==='find'?'Drop here to add':'Drop here to remove';dock.classList.toggle('remove',drag.from==='mine');dock.classList.remove('hidden');ghost.classList.remove('hidden');}
  ghost.style.left=Math.min(ev.clientX+12,innerWidth-ghost.offsetWidth-4)+'px';ghost.style.top=ev.clientY+12+'px';const z=zoneAt(ev.clientX,ev.clientY);$('pfMine').classList.toggle('over',z==='mine'&&drag.from==='find');$('pfFinder').classList.toggle('over',z==='find'&&drag.from==='mine');});
 window.addEventListener('pointerup',ev=>{if(!drag||ev.pointerId!==drag.id)return;const d=drag,z=d.live?zoneAt(ev.clientX,ev.clientY):null;end();if(!d.live)return;
  // Swallow the click a mouse drag would otherwise trigger on the row it started from.
  const stop=e=>{e.stopPropagation();e.preventDefault();};window.addEventListener('click',stop,{capture:true,once:true});setTimeout(()=>window.removeEventListener('click',stop,{capture:true}),0);
  if(z==='mine'&&d.from==='find')add(d.ts,d.label);else if(z==='find'&&d.from==='mine')drop(d.ts,d.label);else render(true);});
 window.addEventListener('pointercancel',end);document.addEventListener('keydown',ev=>{if(ev.key==='Escape')end();});
 $('pfAsOf').textContent=DIRECTORY_AS_OF;
 return {render,has:id=>have().has(getEngine().tickers[id])};
}
