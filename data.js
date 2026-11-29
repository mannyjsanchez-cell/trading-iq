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
  const tries = [];
  if (!relay || relay.mode !== "always") tries.push(["direct", url]);
  if (relay && relay.url) tries.push(["relay", relay.url.replace(/\/+$/, "") + "/" + prefix + url.slice(host.length)]);
  let lastErr;
  for (const [route, u] of tries) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let r;
      try { r = await fetch(u, { headers, signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" }); }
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
    const out = []; let token = null;
    do {
      const q = new URLSearchParams({ timeframe: "1Min", start: `${start}T00:00:00Z`, end: `${end}T23:59:59Z`, limit: "10000", adjustment: "split", feed, sort: "asc" });
      if (token) q.set("page_token", token);
      const d = await getJSON(`${PROVIDERS.alpaca.host}/v2/stocks/${encodeURIComponent(sym)}/bars?${q}`,
        { "APCA-API-KEY-ID": k.key_id, "APCA-API-SECRET-KEY": k.secret }, { ...o, prefix: "alpaca", host: PROVIDERS.alpaca.host });
      for (const b of d.bars || []) out.push([b.t.slice(0, 19) + "Z", +b.o, +b.h, +b.l, +b.c, +b.v]);
      token = d.next_page_token;
    } while (token);
    return out;
  };
  try { return await fetchFeed(o.feed || "sip"); }
  catch (e) {
    if ((o.feed || "sip") === "sip" && /access denied/.test(e.message)) { o.feed = "iex"; o.onNote?.("Your Alpaca plan refused the SIP feed: using IEX (a fraction of total volume; ratios stay comparable)."); return fetchFeed("iex"); }
    throw e;
  }
}
async function massiveBars(sym, start, end, k, o) {
  const host = PROVIDERS.massive.host, out = [];
  let url = `${host}/v2/aggs/ticker/${encodeURIComponent(sym)}/range/1/minute/${start}/${end}?adjusted=true&sort=asc&limit=50000`;
  while (url) {
    await o.pace();
    const d = await getJSON(`${url}&apiKey=${encodeURIComponent(k.api_key)}`, {}, { ...o, prefix: "massive", host });
    for (const b of d.results || []) out.push([new Date(b.t).toISOString().slice(0, 19) + "Z", +b.o, +b.h, +b.l, +b.c, +b.v]);
    const nx = d.next_url ? d.next_url.replace(/[?&]apiKey=[^&]*/, "") : null;
    url = nx && (nx.startsWith(host) || nx.startsWith("https://api.polygon.io")) ? nx.replace("https://api.polygon.io", host) : null;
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
  const per = {};
  for (let i = 0; i < syms.length; i++) {
    progress({ i, n: syms.length, symbol: syms[i] });
    per[syms[i]] = await (provider === "alpaca" ? alpacaBars : massiveBars)(syms[i], start, date, k, o);
  }
  progress({ i: syms.length, n: syms.length, symbol: "" });
  const sc = buildScenario(syms, per, date, { lookback, spreadBps, providerLabel: P.label, today: etToday() });
  sc.notes.splice(1, 0, ...notes);
  sc.bar_source = provider;
  sc.market = { provider, feed: provider === "alpaca" ? o.feed : undefined, symbols: syms, session_date: date, lookback, spread_bps: spreadBps, route: [...o.routes].join("+") || "direct" };
  return sc;
}

export function buildScenario(syms, per, date, { lookback = 20, extra = 12, spreadBps = 5, providerLabel = "provider", today = "9999-12-31", orderQty = 100 } = {}) {
  const prior = cal.previousSessions(date, lookback + extra);
  const buckets = {};
  for (const s of syms) {
    const days = (buckets[s] = {});
    for (const [t, o, h, l, c, v] of per[s] || []) {
      const k = cal.minuteOf(t);
      if (k) (days[k[0]] ||= {})[k[1]] = { o, h, l, c, v };
    }
  }
  const notes = [];
  const holidays = prior.filter((d) => !syms.some((s) => buckets[s][d]));
  if (holidays.length) notes.push(`No data from any symbol on ${holidays.join(", ")}: treated as market holidays.`);
  const sessions = prior.filter((d) => !holidays.includes(d));
  let n = cal.regularMinutes(date);
  if (date >= today) {
    let mx = -1; for (const s of syms) for (const m of Object.keys(buckets[s][date] || {})) mx = Math.max(mx, +m);
    n = Math.max(1, mx + 1); notes.push(`Today's session so far: ${n} minutes.`);
  }
  const instruments = [], prior_close = {}, baseline = {}, history = {}, arrivals = [], quotes = {}, missing = [], short = [];
  for (const s of syms) {
    const days = buckets[s];
    if (!days[date]) { missing.push(s); continue; }
    const iid = `EXT-${s}`, idx = instruments.length;
    instruments.push({ id: iid, ticker: s, name: s });
    const listed = sessions.filter((d) => days[d]);
    // per-session prefix sums of minute volume (providers already split-adjust)
    history[iid] = { sessions: listed, vols: listed.map((d) => { const nn = cal.regularMinutes(d), a = []; for (let m = 0; m < nn; m++) a.push(days[d][m] ? Math.round(days[d][m].v) : 0); return a; }), factors: null };
    const prefixes = listed.map((d) => { const nn = cal.regularMinutes(d); let run = 0; const ps = []; for (let m = 0; m < nn; m++) { run += days[d][m] ? Math.round(days[d][m].v) : 0; ps.push(run); } return [d, ps]; });
    const B = { mean: [], min: [], max: [], used: [], sessions: [], split_factors: [] };
    for (let m = 0; m < n; m++) {
      const el = prefixes.filter(([, ps]) => ps.length > m).slice(-lookback);
      const vals = el.map(([, ps]) => ps[m]);
      B.used.push(el.length);
      B.mean.push(vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
      B.min.push(vals.length ? Math.min(...vals) : 0); B.max.push(vals.length ? Math.max(...vals) : 0);
      if (m === 0) B.sessions = el.map(([d]) => d);
    }
    baseline[iid] = B;
    if (listed.length < lookback) short.push(s);
    if (listed.length) { const ld = days[listed[listed.length - 1]]; prior_close[iid] = ld[Math.max(...Object.keys(ld).map(Number))].c; }
    const tb = days[date];
    let prev = tb[Math.min(...Object.keys(tb).map(Number))].o;
    if (!(iid in prior_close)) prior_close[iid] = prev;
    const q = [];
    for (let m = 0; m < n; m++) {
      const b = tb[m];
      let v = 0, src;
      if (b) { arrivals.push([m, idx, m, m + 1, b.o, b.h, b.l, b.c, (v = Math.round(b.v)), m]); prev = b.c; }
      else { arrivals.push([m, idx, m, m + 1, prev, prev, prev, prev, 0, m, (src = "no-trades")]); }
      const half = Math.max(0.005, prev * spreadBps / 20000);
      const size = Math.max(100, Math.min(10000, Math.floor(Math.floor(v / 10) / 100) * 100));
      const bid = round(prev - half, 2);
      q.push([bid, size, round(Math.max(prev + half, bid + 0.01), 2), size]);
    }
    for (let t = 0; t < 6; t++) q.push(q[n - 1]);
    quotes[iid] = q;
  }
  if (missing.length) notes.push(`No bars on ${date} for ${missing.join(", ")}: left out.`);
  if (!instruments.length) throw new DataError(`No data for any symbol on ${date}`);
  if (short.length) notes.push(`Fewer than ${lookback} prior sessions for ${short.join(", ")}: shown as WARMUP.`);
  notes.unshift(`Real data from ${providerLabel}, downloaded in your browser for your own use only. Quotes and fills are modelled. Not investment advice.`);
  arrivals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { schema: 1, source: "real", bar_source: "provider", name: "market", seed: null, session_date: date, n_minutes: n,
    calendar_version: cal.version, calendar_verified: cal.verified, notes, order_qty: orderQty, instruments, prior_close, halts: {},
    baseline, history, arrivals, quotes, data_digest: sha256(canon({ a: arrivals.map((r) => [r[0], r[1], r[2], r[8], r[7]]), c: cal.version })) };
}
