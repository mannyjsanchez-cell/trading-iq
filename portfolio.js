// My portfolio: a personal planning list. Separate from the paper account; it never creates orders.
import {DIRECTORY,SECTOR_WORDS} from './directory.js';
export const MAX_HOLDINGS=150,LOAD_LIMIT=30,TICKER=/^[A-Z][A-Z0-9.\-]{0,9}$/;
const norm=s=>String(s??'').toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9&.]+/g,' ').trim();
export function findStocks(query,entries=DIRECTORY){
 const q=norm(query);if(!q)return [];
 const words=q.split(' '),out=[];
 for(const e of entries){const t=e.ticker.toLowerCase(),n=norm(e.name),parts=n.split(' ');let rank;
  if(t===q)rank=0;else if(n===q)rank=1;else if(t.startsWith(q))rank=2;else if(n.startsWith(q))rank=3;else if(words.every(w=>parts.some(p=>p.startsWith(w))))rank=4;else if(q.length>2&&n.includes(q))rank=5;else continue;
  out.push({e,rank});}
 return out.sort((a,b)=>a.rank-b.rank||(a.e.ticker<b.e.ticker?-1:1)).map(x=>x.e);
}
export function findSectors(query,entries=DIRECTORY){
 const all=[...new Set(entries.map(e=>e.sector))],words=norm(query).split(' ').filter(Boolean);
 return words.length?all.filter(s=>{const parts=norm(s+' '+(SECTOR_WORDS[s]||'')).split(' ');return words.every(w=>w.length>1&&parts.some(p=>p.startsWith(w)));}):all;
}
export function addTickers(holdings,tickers){
 const next=[...holdings],have=new Set(holdings.map(h=>h.t));let added=0,full=0;
 for(const raw of tickers){const t=String(raw).toUpperCase();if(!TICKER.test(t)||have.has(t))continue;if(next.length>=MAX_HOLDINGS){full++;continue;}have.add(t);next.push({t,shares:null});added++;}
 return {holdings:next,added,full};
}
export const removeTickers=(holdings,tickers)=>{const drop=new Set(tickers);return holdings.filter(h=>!drop.has(h.t));};
export function parseShares(v){if(String(v).trim()==='')return null;const n=Number(v);if(!Number.isFinite(n)||n<0||n>1e9)throw Error('Shares must be zero or more');return Math.round(n*1e4)/1e4;}
export function summarize(holdings,price){
 const rows=holdings.map(h=>{const p=price(h.t),ok=!!p&&Number.isFinite(p.last);return {...h,last:ok?p.last:null,change:ok&&p.prior>0?(p.last/p.prior-1)*100:null,value:ok&&h.shares!==null?h.shares*p.last:null,day:ok&&h.shares!==null&&p.prior>0?h.shares*(p.last-p.prior):null};});
 const valued=rows.filter(r=>r.value!==null),total=valued.reduce((s,r)=>s+r.value,0);
 for(const r of rows)r.weight=total>0&&r.value!==null?r.value/total*100:null;
 return {rows,total,day:valued.reduce((s,r)=>s+(r.day??0),0),valued:valued.length,priced:rows.filter(r=>r.last!==null).length};
}
export function cleanBook(raw){
 const lists=(Array.isArray(raw?.lists)?raw.lists:[]).slice(0,20).filter(l=>l&&typeof l.name==='string'&&Array.isArray(l.holdings)).map(l=>{const seen=new Set();return {name:l.name.slice(0,40)||'Portfolio',holdings:l.holdings.filter(h=>h&&TICKER.test(h.t)&&!seen.has(h.t)&&seen.add(h.t)).slice(0,MAX_HOLDINGS).map(h=>({t:h.t,shares:Number.isFinite(h.shares)&&h.shares>=0?h.shares:null}))};});
 if(!lists.length)lists.push({name:'My portfolio',holdings:[]});
 return {lists,active:Number.isInteger(raw?.active)&&raw.active>=0&&raw.active<lists.length?raw.active:0};
}
