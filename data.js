// Real market data, fetched in YOUR browser with YOUR key. Nothing is sent to Trading IQ: there is no
// Trading IQ server. Keys stay in this tab's memory unless you tick "remember on this device".
// Downloaded bars stay in memory and are gone when you close the tab (data licences forbid sharing them).
import { cal, round, sha256, canon, etOffset } from "./engine.js";

export const PROVIDERS = {
  alpaca: {
    label: "Alpaca (free account)",
    fields: [["key_id", "API key ID"], ["secret", "API secret key"]],
    note: "Free Basic plan: historical 1-minute bars from all exchanges (SIP) except the latest 15 minutes; if your plan refuses SIP we switch to the IEX feed. Get keys at alpaca.markets (paper account is fine).",
    host: "https://data.alpaca.markets", relayPrefix: "alpaca",
  },
  massive: {
    label: "Massive / Polygon.io",
    fields: [["api_key", "API key"]],
    note: "Free plan: about 5 requests per minute, so we pause 12.5 s between symbols. Get a key at massive.com (Polygon.io keys still work).",
    host: "https://api.massive.com", relayPrefix: "massive",
  },
};

// ------------------------------------------------------------------ key storage (browser only)
const LS = "tiq.keys.v1";
let memKeys = {};
export const keys = {
  get(p) { if (memKeys[p]) return memKeys[p]; try { return (JSON.parse(localStorage.getItem(LS) || "{}"))[p] || null; } catch { return null; } },
  set(p, v, remember) {
    memKeys[p] = v;
    try {
      const all = JSON.parse(localStorage.getItem(LS) || "{}");
      if (remember) all[p] = v; else delete all[p];
      localStorage.setItem(LS, JSON.stringify(all));
    } catch { /* private mode: memory only */ }
  },
  remembered(p) { try { return !!(JSON.parse(localStorage.getItem(LS) || "{}"))[p]; } catch { return false; } },
  forget(p) { delete memKeys[p]; try { const all = JSON.parse(localStorage.getItem(LS) || "{}"); delete all[p]; localStorage.setItem(LS, JSON.stringify(all)); } catch { /* */ } },
  forgetAll() { memKeys = {}; try { localStorage.removeItem(LS); } catch { /* */ } },
};

export class DataError extends Error {}
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
export function parseSymbols(text) {
  const out = [];
  for (const s of String(text || "").toUpperCase().split(/[\s,;]+/).filter(Boolean)) {
    if (!SYM.test(s)) throw new DataError(`"${s}" is not a valid symbol`);
    if (!out.includes(s)) out.push(s);
  }
  if (!out.length) throw new DataError("Enter at least one symbol");
  if (out.length > 30) throw new DataError("At most 30 symbols in the browser version");
  return out;
}

const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DataError("Canceled")); }, { once: true });
});

// GET JSON: direct first; if the browser blocks it (CORS / network) and a relay is set, go through the relay.
async function getJSON(url, headers, { relay, prefix, host, signal, onRoute }) {
  if(new URL(url).origin!==host)throw new DataError("Unexpected provider origin");
  if(relay?.url && (!/^https:\/\/[a-z0-9.-]+\.workers\.dev(?:\/[^?#]*)?$/i.test(relay.url) || new URL(relay.url).username || new URL(relay.url).password))throw new DataError("Invalid relay origin");
  const tries = [];
  if (!relay || relay.mode !== "always") tries.push(["direct", url]);
  if (relay && relay.url) tries.push(["relay", relay.url.replace(/\/+$/, "") + "/" + prefix + url.slice(host.length)]);
  let lastErr;
  for (const [route, u] of tries) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let r;
      try { r = await fetch(u, { headers, signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect:"error" }); }
      catch (e) {
        if (signal?.aborted) throw new DataError("Canceled");
        lastErr = new DataError(route === "direct"
          ? "Your browser blocked the direct call to the provider (no CORS permission). Add a relay URL under Advanced, or try the other provider."
          : "Could not reach the relay. Check its URL."); break;
      }
      onRoute?.(route);
      if (r.status === 429 || r.status >= 500) { await sleep(2000 * 2 ** attempt + (r.status === 429 ? 10000 : 0), signal); continue; }
      if (r.status === 401 || r.status === 403) { const t = await r.text().catch(() => ""); throw new DataError(`access denied (${r.status})${/subscription|sip|permit/i.test(t) ? ": your plan does not include this feed" : ": check your key"}`); }
      if (!r.ok) throw new DataError(`provider said ${r.status}`);
      return r.json();
    }
    if (!lastErr) lastErr = new DataError("provider is busy (rate limited); try again in a minute");
  }
  throw lastErr;
}

// ------------------------------------------------------------------ providers
async function alpacaBars(sym, start, end, k, o) {
  const fetchFeed = async (feed) => {
    const out = []; let token = null; const seen=new Set();
    do {
      const q = new URLSearchParams({ timeframe: "1Min", start: `${start}T00:00:00Z`, end: `${end}T23:59:59Z`, limit: "10000", adjustment: "split", feed, sort: "asc" });
      if (token) q.set("page_token", token);
      const d = await getJSON(`${PROVIDERS.alpaca.host}/v2/stocks/${encodeURIComponent(sym)}/bars?${q}`,
        { "APCA-API-KEY-ID": k.key_id, "APCA-API-SECRET-KEY": k.secret }, { ...o, prefix: "alpaca", host: PROVIDERS.alpaca.host });
      for (const b of d.bars || []) out.push([b.t.slice(0, 19) + "Z", +b.o, +b.h, +b.l, +b.c, +b.v]);
      token = d.next_page_token;
      if(token&&(typeof token!=="string"||seen.has(token)||seen.size>=100))throw new DataError("Invalid provider pagination");if(token)seen.add(token);
    } while (token);
    return out;
  };
  return fetchFeed(o.feed || "sip");
}
async function massiveBars(sym, start, end, k, o) {
  const host = PROVIDERS.massive.host, out = [];
  let url = `${host}/v2/aggs/ticker/${encodeURIComponent(sym)}/range/1/minute/${start}/${end}?adjusted=true&sort=asc&limit=50000`;
  const seen=new Set();
  while (url) {
    if(seen.has(url)||seen.size>=100)throw new DataError("Invalid provider pagination");seen.add(url);
    await o.pace();
    const d = await getJSON(`${url}&apiKey=${encodeURIComponent(k.api_key)}`, {}, { ...o, prefix: "massive", host });
    for (const b of d.results || []) out.push([new Date(b.t).toISOString().slice(0, 19) + "Z", +b.o, +b.h, +b.l, +b.c, +b.v]);
    if(!d.next_url){url=null;continue;}
    const nx=new URL(d.next_url);if(![host,"https://api.polygon.io"].includes(nx.origin)||nx.username||nx.password||!nx.pathname.startsWith("/v2/aggs/ticker/"))throw new DataError("Invalid provider pagination origin");
    nx.searchParams.delete("apiKey");url=host+nx.pathname+nx.search;
  }
  return out;
}

// ------------------------------------------------------------------ build a replay scenario (port of tradingiq/data/market.py)
export function etToday() { return new Date(Date.now() + etOffset(new Date().toISOString().slice(0, 10)) * 3600e3).toISOString().slice(0, 10); }
export function lastSession(before = etToday()) { return cal.previousSessions(before, 1)[0]; }

export async function loadMarket({ provider, symbols, date, feed = "sip", relay = null, lookback = 20, extra = 12, spreadBps = 5, signal, progress = () => {} }) {
  const P = PROVIDERS[provider];
  if (!P) throw new DataError("unknown provider");
  const k = keys.get(provider);
  if (!k || P.fields.some(([f]) => !k[f])) throw new DataError(`Enter your ${P.label} key first`);
  if (!cal.isSession(date)) throw new DataError(`${date} is not a trading day (weekend or holiday)`);
  const syms = parseSymbols(symbols);
  const prior = cal.previousSessions(date, lookback + extra);
  const start = prior[0];
  const notes = [];
  let last = 0;
  const o = { feed, relay, signal, routes: new Set(), onRoute: (r) => o.routes.add(r), onNote: (n) => notes.push(n),
    pace: async () => { if (provider !== "massive") return; const w = 12500 - (Date.now() - last); if (last && w > 0) { progress({ wait: w }); await sleep(w, signal); } last = Date.now(); } };
  if (prior.length < lookback) throw new DataError("Insufficient supported calendar history");
  const getAll=async()=>{ const result={}; for(let i=0;i<syms.length;i++){ progress({i,n:syms.length,symbol:syms[i]}); result[syms[i]]=await (provider==="alpaca"?alpacaBars:massiveBars)(syms[i],start,date,k,o); } return result; };
  let per;
  try { per=await getAll(); } catch(e) {
    if(provider!=="alpaca" || o.feed!=="sip" || !/your plan does not include this feed/.test(e.message)) throw e;
    o.feed="iex"; notes.push("SIP entitlement denied; ALL symbols re-fetched on IEX. No mixed-feed baseline.");
    per=await getAll();
  }
  progress({ i: syms.length, n: syms.length, symbol: "" });
  const sc = buildScenario(syms, per, date, { lookback, spreadBps, providerLabel: P.label, today: etToday() });
  sc.notes.splice(1, 0, ...notes);
  sc.bar_source = provider;
  sc.market = { provider, feed: provider === "alpaca" ? o.feed : undefined, symbols: syms, session_date: date, lookback, spread_bps: spreadBps, route: [...o.routes].join("+") || "direct" };
  return sc;
}

export function buildScenario(syms, per, date, { lookback = 20, extra = 12, spreadBps = 5, providerLabel = "provider", today = "9999-12-31", orderQty = 100 } = {}) {
  if (!cal.isSession(date) || date > today || !Number.isFinite(spreadBps) || spreadBps < 0 || spreadBps > 100) throw new DataError("Unsupported session date/spread");
  const prior = cal.previousSessions(date, lookback + extra);
  if(prior.length<lookback) throw new DataError("Insufficient calendar history");
  const daysAllowed=new Set([...prior,date]), buckets={}, bad={}, notes=[];
  for(const s of syms){
    const days=buckets[s]={}; bad[s]=new Set();
    for(const [t,o,h,l,c,v] of per[s]||[]){
      const k=cal.minuteOf(t); if(!k||!daysAllowed.has(k[0]))continue;
      const [day,m]=k, entries=days[day]||={};
      if(![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||!Number.isInteger(v)||v<0||h<Math.max(o,l,c)||l>Math.min(o,h,c)){bad[s].add(day+":"+m); delete entries[m]; continue;}
      if(bad[s].has(day+":"+m))continue;
      const b={o,h,l,c,v};
      if(entries[m]&&canon(entries[m])!==canon(b)){bad[s].add(day+":"+m);delete entries[m];continue;}
      entries[m]=b;
    }
  }
  // A missing whole day is NOT evidence of an exchange holiday.
  const absent=prior.filter(d=>!syms.some(s=>Object.keys(buckets[s][d]||{}).length));
  if(absent.length)notes.push("Missing provider sessions (not holidays): "+absent.join(", "));
  let n=cal.regularMinutes(date);
  if(date===today){
    let mx=-1; for(const s of syms)for(const m of Object.keys(buckets[s][date]||{}))mx=Math.max(mx,+m);
    if(mx<0)throw new DataError("No complete current-session bars");
    // The current in-progress minute is never used.
    n=Math.min(n,mx+1,Math.max(0,Math.floor((Date.now()-Date.parse(cal.barTimes(date,0)[0]))/60000)));
    if(n<1)throw new DataError("No closed minute yet");
    notes.push("Current session: closed minute bars only; replay is historical, not live.");
  }
  const instruments=[],prior_close={},baseline={},history={},arrivals=[],quotes={},missing=[],short=[],gaps={};
  for(const s of syms){
    const days=buckets[s],tb=days[date]||{};
    if(!Object.keys(tb).some(m=>+m<n)){missing.push(s);continue;}
    const iid="EXT-"+s,idx=instruments.length; instruments.push({id:iid,ticker:s,name:s,identity_status:"ticker snapshot; provider point-in-time listing ID unverified"});
    // Entire prior sessions must be contiguous, valid and complete. No zero-fill of gaps.
    const listed=prior.filter(d=>{const count=cal.regularMinutes(d),p=days[d]||{};return Object.keys(p).length===count&&Array.from({length:count},(_,m)=>p[m]).every(Boolean)});
    history[iid]={sessions:listed,vols:listed.map(d=>Array.from({length:cal.regularMinutes(d)},(_,m)=>days[d][m].v)),factors:null};
    const prefixes=listed.map(d=>{let run=0;return[d,history[iid].vols[listed.indexOf(d)].map(v=>run+=v)];});
    const B={mean:[],min:[],max:[],used:[],sessions:[],sessions_by_minute:[],split_factors:[]};
    for(let m=0;m<n;m++){const el=prefixes.filter(([,ps])=>ps.length>m).slice(-lookback),vals=el.map(([,ps])=>ps[m]);
      B.used.push(el.length);B.mean.push(vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:0);B.min.push(vals.length?Math.min(...vals):0);B.max.push(vals.length?Math.max(...vals):0);B.sessions_by_minute.push(el.map(([d])=>d));if(m===0)B.sessions=B.sessions_by_minute[m];}
    baseline[iid]=B; if(listed.length<lookback)short.push(s);
    const pd=prior.at(-1),expected=cal.regularMinutes(pd)-1; if(days[pd]?.[expected])prior_close[iid]=days[pd][expected].c;
    const q=[];gaps[s]=0;
    for(let m=0;m<n;m++){
      const b=tb[m];
      if(!b){q.push([0,0,0,0]);gaps[s]++;continue;}
      arrivals.push([m,idx,m,m+1,b.o,b.h,b.l,b.c,b.v,m]);
      // No simulated liquidity on a zero-volume bar.
      const half=Math.max(0.005,b.c*spreadBps/20000),bid=round(Math.max(0.01,b.c-half),2),size=b.v>0?Math.min(10000,Math.floor(b.v/10)):0;
      q.push([bid,size,round(Math.max(b.c+half,bid+0.01),2),size]);
    }
    quotes[iid]=q;
  }
  if(missing.length)notes.push("No closed bars, excluded: "+missing.join(", "));
  if(!instruments.length)throw new DataError("No valid closed bars for the selected day");
  if(short.length)notes.push("Fewer than "+lookback+" complete prior sessions: "+short.join(", "));
  if(Object.values(gaps).some(Boolean))notes.push("Missing/invalid minutes suppressed; no artificial liquidity: "+JSON.stringify(gaps));
  notes.unshift("Historical "+providerLabel+" bars, split adjustment requested from provider; quotes and fills are modelled. Ticker identity and data entitlement require separate validation.");
  arrivals.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const digest=sha256(canon({date,arrivals,baseline,calendar:cal.version,providerLabel,spreadBps}));
  return {schema:1,source:"real",bar_source:"provider",name:"market",seed:null,session_date:date,n_minutes:n,
    calendar_version:cal.version,calendar_verified:cal.verified,notes,order_qty:orderQty,instruments,prior_close,halts:{},baseline,history,arrivals,quotes,data_digest:digest,data_quality:{gaps,provider_identity:"unverified ticker snapshot",adjustment:"provider split-adjusted request"}};
}
