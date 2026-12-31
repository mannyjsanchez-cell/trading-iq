// Deterministic chart analytics. Pure functions over bars already released by the replay clock; no future data, no orders.
const finite=v=>typeof v==='number'&&Number.isFinite(v);
export const TIMEFRAMES=[1,3,5,15,30,60];
export function resample(bars,tf,lastMinute=Infinity){
 if(!TIMEFRAMES.includes(tf))throw Error('Unsupported timeframe');
 const out=[];let cur=null;
 for(const b of bars){const slot=Math.floor(b.m/tf);
  if(!cur||cur.slot!==slot){cur={slot,m:slot*tf,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v,last:b.m};out.push(cur);}
  else{cur.h=Math.max(cur.h,b.h);cur.l=Math.min(cur.l,b.l);cur.c=b.c;cur.v+=b.v;cur.last=b.m;}}
 for(const b of out)b.partial=lastMinute<(b.slot+1)*tf-1;
 return out;
}
export function heikin(bars){let po=null,pc=null;return bars.map(b=>{const c=(b.o+b.h+b.l+b.c)/4,o=po===null?(b.o+b.c)/2:(po+pc)/2;po=o;pc=c;return {...b,o,c,h:Math.max(b.h,o,c),l:Math.min(b.l,o,c)};});}
export function sma(v,n){const out=Array(v.length).fill(null);for(let i=n-1;i<v.length;i++){let s=0;for(let j=i-n+1;j<=i;j++)s+=v[j];out[i]=s/n;}return out;}
// Seeded with the simple average of the first n values, so the first n-1 readings are intentionally blank.
export function ema(v,n){const out=Array(v.length).fill(null),start=v.findIndex(finite);if(start<0||v.length-start<n)return out;let e=0;for(let i=start;i<start+n;i++)e+=v[i]/n;out[start+n-1]=e;const k=2/(n+1);for(let i=start+n;i<v.length;i++){e=v[i]*k+e*(1-k);out[i]=e;}return out;}
export function bollinger(v,n=20,mult=2){const mid=sma(v,n),up=[],lo=[];mid.forEach((m,i)=>{if(m===null){up.push(null);lo.push(null);return;}let s=0;for(let j=i-n+1;j<=i;j++)s+=(v[j]-m)**2;const d=Math.sqrt(s/n)*mult;up.push(m+d);lo.push(m-d);});return {mid,up,lo};}
export function rsi(v,n=14){const out=Array(v.length).fill(null);if(v.length<=n)return out;let g=0,l=0;for(let i=1;i<=n;i++){const d=v[i]-v[i-1];g+=Math.max(d,0)/n;l+=Math.max(-d,0)/n;}const val=()=>l===0?(g===0?50:100):100-100/(1+g/l);out[n]=val();for(let i=n+1;i<v.length;i++){const d=v[i]-v[i-1];g=(g*(n-1)+Math.max(d,0))/n;l=(l*(n-1)+Math.max(-d,0))/n;out[i]=val();}return out;}
export function macd(v,fast=12,slow=26,sig=9){const a=ema(v,fast),b=ema(v,slow),line=v.map((_,i)=>a[i]===null||b[i]===null?null:a[i]-b[i]),signal=ema(line,sig);return {line,signal,hist:line.map((x,i)=>x===null||signal[i]===null?null:x-signal[i])};}
export function atr(bars,n=14){const out=Array(bars.length).fill(null);if(bars.length<n)return out;const tr=bars.map((b,i)=>i?Math.max(b.h-b.l,Math.abs(b.h-bars[i-1].c),Math.abs(b.l-bars[i-1].c)):b.h-b.l);let a=tr.slice(0,n).reduce((s,x)=>s+x,0)/n;out[n-1]=a;for(let i=n;i<bars.length;i++){a=(a*(n-1)+tr[i])/n;out[i]=a;}return out;}
// Session VWAP always comes from one-minute bars, so it does not drift when the timeframe changes.
export function vwap(bars,frames){const at=new Map();let pv=0,vol=0;for(const b of bars){pv+=(b.h+b.l+b.c)/3*b.v;vol+=b.v;at.set(b.m,vol?pv/vol:null);}return frames.map(f=>at.get(f.last)??null);}
export function technicals(instrument){
 const bars=instrument.bars,c=bars.map(b=>b.c),n=c.length-1,last=n>=0?c[n]:null,at=a=>n>=0?a[n]:null;
 const vw=n>=0?vwap(bars,[{last:bars[n].m}])[0]:null,fast=at(ema(c,9)),slow=at(ema(c,21)),a=at(atr(bars)),r=at(rsi(c));
 return {instrument_id:instrument.instrument_id,ticker:instrument.ticker,last,change:last!==null&&instrument.prior_close>0?(last/instrument.prior_close-1)*100:null,
  vwap_gap:vw?(last/vw-1)*100:null,rsi:r,trend:fast===null||slow===null?null:fast>slow?'UP':fast<slow?'DOWN':'FLAT',atr_pct:a!==null&&last?a/last*100:null,
  dollar_volume:bars.reduce((s,b)=>s+b.c*b.v,0),flagged:!!(instrument.stale||instrument.late||instrument.halted)};
}
// A price alert is a pure function of released bars after it was set. It can never create an order.
export function alertHit(alert,bars){
 let prev=alert.ref;
 for(const b of bars){if(b.m<=alert.after)continue;const lo=Math.min(b.l,prev??b.l),hi=Math.max(b.h,prev??b.h);if(lo<=alert.price&&alert.price<=hi)return b.m;prev=b.c;}
 return null;
}
// Squarified treemap. Returns rectangles whose areas are proportional to weight.
export function treemap(items,x,y,w,h){
 const list=items.filter(i=>finite(i.weight)&&i.weight>0).sort((a,b)=>b.weight-a.weight),total=list.reduce((s,i)=>s+i.weight,0),out=[];
 if(!total||w<=0||h<=0)return out;
 const scale=w*h/total;let i=0;
 const worst=(sum,min,max,side)=>Math.max(side*side*max/(sum*sum),sum*sum/(side*side*min));
 while(i<list.length){
  const side=Math.min(w,h);let row=[],sum=0,j=i;
  while(j<list.length){const a=list[j].weight*scale;if(row.length&&worst(sum+a,a,row[0].a,side)>worst(sum,row.at(-1).a,row[0].a,side))break;row.push({item:list[j],a});sum+=a;j++;}
  const thick=sum/side;let p=0;
  for(const r of row){const len=r.a/thick;out.push(w>=h?{item:r.item,x,y:y+p,w:thick,h:len}:{item:r.item,x:x+p,y,w:len,h:thick});p+=len;}
  if(w>=h){x+=thick;w-=thick;}else{y+=thick;h-=thick;}
  i=j;
 }
 return out;
}
