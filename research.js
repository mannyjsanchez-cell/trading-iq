// Deterministic research functions. Analysis only; never modify the user's active engine.
import {Engine, VERSION, WORKING, round, canon, sha256} from './engine.js';
const finite=v=>typeof v==='number'&&Number.isFinite(v);
const rr=(v,d=2)=>round(v,d);
const bounded=(v,min,max,integer=false)=>{if(!finite(v)||v<min||v>max||(integer&&!Number.isInteger(v)))throw Error(`Value must be ${integer?'an integer ':''}between ${min} and ${max}`);return v;};
export function screen(rows,opts={}){
 const {query='',status='ALL',sort='score',minScore=null,minChange=null,maxPrice=null}=opts;
 if(!['ALL','OK','ALERT','ISSUES'].includes(status)||!['score','change','price','ticker'].includes(sort))throw Error('Invalid screen options');
 if(minScore!==null&&!finite(minScore)||minChange!==null&&!finite(minChange)||maxPrice!==null&&(!finite(maxPrice)||maxPrice<=0))throw Error('Invalid numeric filter');
 const needle=String(query).trim().toUpperCase().slice(0,80);
 const result=rows.map(r=>({...r,change:finite(r.last)&&finite(r.prior_close)&&r.prior_close>0?rr((r.last/r.prior_close-1)*100,4):null})).filter(r=>{
  const issue=r.status!=='OK'||r.halted||r.late||r.rule201;
  return (!needle||`${r.ticker} ${r.name}`.toUpperCase().includes(needle))&&(status==='ALL'||status==='OK'&&!issue||status==='ALERT'&&r.alert||status==='ISSUES'&&issue)&&
   (minScore===null||(r.status==='OK'&&!r.halted&&!r.late&&finite(r.score)&&r.score>=minScore))&&(minChange===null||finite(r.change)&&r.change>=minChange)&&(maxPrice===null||finite(r.last)&&r.last<=maxPrice);
 });
 const cmp=(a,b)=>a.ticker<b.ticker?-1:a.ticker>b.ticker?1:a.instrument_id.localeCompare(b.instrument_id);
 return result.sort((a,b)=>{if(sort==='ticker')return cmp(a,b);const av=a[sort==='price'?'last':sort],bv=b[sort==='price'?'last':sort];if(!finite(av)||!finite(bv))return finite(av)?-1:finite(bv)?1:cmp(a,b);return (sort==='price'?av-bv:bv-av)||cmp(a,b);});
}
export function marketSnapshot(rows){
 const all=screen(rows,{sort:'change'}), eligible=all.filter(r=>r.status==='OK'&&!r.halted&&!r.late&&finite(r.change)), up=eligible.filter(r=>r.change>0), down=eligible.filter(r=>r.change<0);
 return {universe:all.length,eligible:eligible.length,up:up.length,down:down.length,flat:eligible.length-up.length-down.length,excluded:all.length-eligible.length,
  alerts:all.filter(r=>r.alert).length,stale:all.filter(r=>r.status==='STALE').length,halted:all.filter(r=>r.halted).length,late:all.filter(r=>r.late).length,
  gainers:eligible.filter(r=>r.change>0).slice(0,5),losers:eligible.filter(r=>r.change<0).slice().reverse().slice(0,5)};
}
export function portfolio(engine){
 const account=engine.account(), positions=engine.positions(), rows=positions.filter(p=>p.qty!==0).map(p=>({...p,market_value:rr(p.qty*p.last,4),mark_stale:!engine.marketView(p.instrument_id).ready||engine.marketView(p.instrument_id).stale||engine.marketView(p.instrument_id).halted}));
 const long=rows.reduce((s,p)=>s+Math.max(0,p.market_value),0),short=rows.reduce((s,p)=>s+Math.max(0,-p.market_value),0),gross=long+short;
 return {...account,long:rr(long,4),short:rr(short,4),net_exposure:rr(long-short,4),gross_equity_pct:account.equity>0?rr(100*gross/account.equity):null,
  realized:rr(positions.reduce((s,p)=>s+p.realized,0)),unrealized:rr(positions.reduce((s,p)=>s+p.unrealized,0)),fees:rr(positions.reduce((s,p)=>s+p.fees,0)),pnl:rr(account.equity-engine.oms.initialCash,4),
  rows:rows.map(p=>({...p,concentration:gross>0?rr(Math.abs(p.market_value)*100/gross):0})).sort((a,b)=>Math.abs(b.market_value)-Math.abs(a.market_value)||a.ticker.localeCompare(b.ticker)),working:[...engine.oms.orders.values()].filter(o=>WORKING.includes(o.status)).length};
}
export function validateBacktest(raw){
 return {threshold:bounded(raw.threshold,0.5,10),quantity:bounded(raw.quantity,1,5000,true),hold:bounded(raw.hold,1,120,true),initialCash:bounded(raw.initialCash,1000,1000000),slippage:bounded(raw.slippage,0,100),commission:bounded(raw.commission,0,1)};
}
export function backtest(scenario,raw){
 if(scenario?.source!=='synthetic'||!['demo','reference'].includes(scenario.name))throw Error('Backtest currently supports only built-in synthetic sessions');
 const cfg=validateBacktest(raw), engine=new Engine(scenario,{user:'research-simulation',limits:{initial_cash:cfg.initialCash,max_gross_exposure:cfg.initialCash},sim:{slippage_bps:cfg.slippage,commission_per_share:cfg.commission},signalParams:{threshold:cfg.threshold,order_qty:cfg.quantity}});
 const queued=[], open=new Map(), trades=[], equity=[{tick:-1,equity:cfg.initialCash}], reasons={};let alertCursor=0,skipped=0,peak=cfg.initialCash,drawdown=0;
 const addReason=r=>{for(const reason of r.reasons||[r.error||'UNKNOWN'])reasons[reason]=(reasons[reason]||0)+1;};
 while(engine.step()){
  const tick=engine.tick, inSession=tick<engine.sc.n_minutes;
  if(inSession){
   for(const [iid,state] of open){
    const qty=engine.oms.positionQty(iid);
    if(tick<state.exitTick)continue;
    if(state.working&&WORKING.includes(engine.oms.orders.get(state.working)?.status))continue;
    if(qty<=0){open.delete(iid);continue;}
    const r=engine.submit('order',{instrument_id:iid,side:'SELL',type:'MKT',qty});
    trades.push({kind:'exit',tick,instrument_id:iid,order_id:r.order?.id??null,filled:r.order?.filled??0,ok:r.ok});
    if(!r.ok)addReason(r);else state.working=r.order.id;
    if(engine.oms.positionQty(iid)===0)open.delete(iid);
   }
   while(queued.length&&queued[0].due<=tick){
    const {alert,due}=queued.shift(),iid=alert.instrument_id;
    if(due!==tick||open.has(iid)||engine.oms.positionQty(iid)!==0){skipped++;continue;}
    // The entry is submitted after the NEXT bar closes, never against the triggering bar or future data.
    const m=engine.marketView(iid);
    if(!m.ready||m.halted||m.stale){skipped++;continue;}
    const r=engine.submit('order',{instrument_id:iid,side:'BUY',type:'MKT',qty:cfg.quantity});
    trades.push({kind:'entry',signal_tick:alert.raised_tick,tick,instrument_id:iid,order_id:r.order?.id??null,filled:r.order?.filled??0,ok:r.ok});
    if(!r.ok){addReason(r);continue;}
    // Do not leave an unfilled entrance working beyond its scheduled quote.
    if(WORKING.includes(r.order.status))engine.submit('cancel',{order_id:r.order.id});
    if(engine.oms.positionQty(iid)>0)open.set(iid,{exitTick:Math.min(tick+cfg.hold,engine.sc.n_minutes-1),working:null});
   }
  }
  for(const key of engine.alertOrder.slice(alertCursor)){const a=engine.alerts.get(key);if(a.prefill_allowed&&!a.late_data&&inSession&&tick+1<engine.sc.n_minutes)queued.push({alert:a,due:tick+1});else skipped++;}alertCursor=engine.alertOrder.length;
  const eq=engine.account().equity;peak=Math.max(peak,eq);drawdown=Math.max(drawdown,peak>0?(peak-eq)*100/peak:0);equity.push({tick,equity:eq});
 }
 const p=portfolio(engine),orders=[...engine.oms.orders.values()],fills=orders.flatMap(o=>o.fills),statusCounts={};for(const o of orders)statusCounts[o.status]=(statusCounts[o.status]||0)+1;
 return {version:VERSION,mode:'SYNTHETIC_RESEARCH_ONLY',scenario:scenario.name,session:scenario.session_date,scenario_digest:sha256(canon(scenario)),config:cfg,model:{entry:'next bar close after eligible alert; market order',exit:'hold minutes or last session quote; retries when not flat',mark:'last evaluated close; open positions are not assumed liquidated',fill:'far touch plus slippage, displayed size, fees, existing risk controls'},
  metrics:{initial_equity:cfg.initialCash,ending_equity:p.equity,pnl:p.pnl,return_pct:rr(p.pnl/cfg.initialCash*100,4),max_drawdown_pct:rr(drawdown,4),fees:p.fees,alerts:engine.alertOrder.length,skipped,orders:orders.length,fills:fills.length,open_positions:p.rows.length,gross_exposure:p.gross_exposure,realized:p.realized,unrealized:p.unrealized,status_counts:statusCounts,rejections:reasons},equity,trades,orders,positions:p.rows,audit_head:engine.audit.head,audit_valid:engine.audit.verify().ok,audit:engine.audit.records};
}
