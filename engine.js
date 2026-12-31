// Trading IQ browser engine: a JavaScript port of the Python engine (tradingiq/).
// Same rules: normalizer (dedupe, corrections, late, stale, halt fill), the rel_cum_volume signal,
// pre-trade risk checks, the paper fill simulator and an append-only SHA-256 hash-chained audit log.
// Paper only: there is no broker connection anywhere in this code. Not investment advice.

export const VERSION = "0.6.0";

// ------------------------------------------------------------------ SHA-256 (sync, UTF-8)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const enc = new TextEncoder();
const W = new Uint32Array(64);
export function sha256(str) {
  const msg = enc.encode(str);
  const l = msg.length, nb = ((l + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(nb);
  buf.set(msg); buf[l] = 0x80;
  const bits = l * 8;
  buf[nb - 4] = bits >>> 24; buf[nb - 3] = bits >>> 16; buf[nb - 2] = bits >>> 8; buf[nb - 1] = bits;
  buf[nb - 8] = Math.floor(bits / 2 ** 32);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  for (let o = 0; o < nb; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = (buf[o + 4 * i] << 24) | (buf[o + 4 * i + 1] << 16) | (buf[o + 4 * i + 2] << 8) | buf[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}

export function canon(v) {           // sorted keys, no whitespace
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  if (typeof v === "number" && !Number.isFinite(v)) return "null";
  return JSON.stringify(v);
}
export const round = (x, d) => (x === null || x === undefined ? x : Number(Number(x).toFixed(d)));

// ------------------------------------------------------------------ calendar
// NYSE published 2025–2027 regular-hours calendar; special 2025-01-09 closure included.
// See docs/V0.5.md for primary sources. No dates outside the supported window. Missing data is never a holiday.
export const CALENDAR = {
  version: "NYSE-2025-2027-v1",
  verified: true, start: "2025-01-01", end: "2027-12-31",
  holidays: new Set([
    "2025-01-01", "2025-01-09", "2025-01-20", "2025-02-17", "2025-04-18", "2025-05-26", "2025-06-19", "2025-07-04",
    "2025-09-01", "2025-11-27", "2025-12-25",
    "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07",
    "2026-11-26", "2026-12-25",
    "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06",
    "2027-11-25", "2027-12-24"]),
  early: { "2025-07-03": "13:00", "2025-11-28": "13:00", "2025-12-24": "13:00", "2026-11-27": "13:00",
    "2026-12-24": "13:00", "2027-11-26": "13:00" },
};
const day = (s) => new Date(s + "T00:00:00Z");
const iso = (d) => d.toISOString().slice(0, 10);
function nthSunday(y, mo, n) {
  const d = new Date(Date.UTC(y, mo - 1, 1));
  d.setUTCDate(1 + ((7 - d.getUTCDay()) % 7) + 7 * (n - 1));
  return iso(d);
}
export function etOffset(date) {          // -4 in DST, -5 otherwise (US rule)
  const y = Number(date.slice(0, 4));
  return date >= nthSunday(y, 3, 2) && date < nthSunday(y, 11, 1) ? -4 : -5;
}
export const cal = {
  version: CALENDAR.version, verified: CALENDAR.verified,
  isSession(date) { if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < CALENDAR.start || date > CALENDAR.end || !Number.isFinite(day(date).getTime()) || iso(day(date)) !== date) return false; const w = day(date).getUTCDay(); return w > 0 && w < 6 && !CALENDAR.holidays.has(date); },
  regularMinutes(date) {
    if (!this.isSession(date)) return 0;
    const [h, m] = (CALENDAR.early[date] || "16:00").split(":").map(Number);
    return h * 60 + m - 570;
  },
  previousSessions(date, n) {
    const out = []; const d = day(date);
    for (let i = 0; i < 420 && out.length < n; i++) { d.setUTCDate(d.getUTCDate() - 1); const s = iso(d); if (this.isSession(s)) out.push(s); }
    return out.reverse();
  },
  barTimes(date, m) {
    const ms = Date.parse(date + "T09:30:00Z") - etOffset(date) * 3600e3 + m * 60e3;
    const f = (x) => new Date(x).toISOString().slice(0, 19) + "Z";
    return [f(ms), f(ms + 60e3)];
  },
  label(m) { const t = 570 + m; return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"); },
  minuteOf(tUtc) {                           // bar start UTC -> [session_date, minute] or null
    const ms = Date.parse(tUtc);
    if (!Number.isFinite(ms) || ms % 60000 !== 0) return null;
    const date0 = new Date(ms).toISOString().slice(0, 10);
    const et = new Date(ms + etOffset(date0) * 3600e3);
    const date = iso(et), m = et.getUTCHours() * 60 + et.getUTCMinutes() - 570;
    if (m < 0 || m >= this.regularMinutes(date)) return null;
    return [date, m];
  },
};

// ------------------------------------------------------------------ audit log
export const GENESIS = "0".repeat(64);
export class AuditLog {
  constructor() { this.records = []; this.keys = new Set(); this.head = GENESIS; }
  append(type, payload, tick, key) {
    if (this.keys.has(key)) return null;
    const rec = { n: this.records.length, tick, type, key, payload };
    rec.prev = this.head;
    rec.hash = sha256(this.head + canon({ n: rec.n, tick, type, key, payload }));
    this.records.push(rec); this.keys.add(key); this.head = rec.hash;
    return rec;
  }
  verify() { return verifyRecords(this.records); }
  jsonl() { return this.records.map((r) => canon(r)).join("\n") + "\n"; }
}
export function verifyRecords(records) {
  let prev = GENESIS;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const h = sha256(prev + canon({ n: r.n, tick: r.tick, type: r.type, key: r.key, payload: r.payload }));
    if (r.n !== i || r.prev !== prev || h !== r.hash) return { ok: false, broken_at: i, records: records.length };
    prev = r.hash;
  }
  return { ok: true, records: records.length, head: prev };
}

// ------------------------------------------------------------------ scenario (from JSON)
// Shape: see tradingiq/export_web.py (synthetic) or data.js buildScenario (real data).
export function loadScenario(j) {
  if (!j || !Array.isArray(j.instruments) || !Array.isArray(j.arrivals) || !Number.isInteger(j.n_minutes) || j.n_minutes < 1 || j.n_minutes > 390 || !cal.isSession(j.session_date)) throw new Error("Invalid or unsupported scenario");
  const ids = j.instruments.map((x) => x.id);
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(i => typeof i !== "string" || (!/^[A-Za-z0-9_-]{1,80}$/.test(i) || Object.prototype.hasOwnProperty.call(Object.prototype,i)))) throw new Error("Invalid instrument identities");
  const arrivals = new Map();
  let maxTick = -1;
  for (const [t, k, m, seq, o, h, l, c, v, recv, src] of j.arrivals) {
    const iid = ids[k];
    if (!iid || !Number.isInteger(t) || t < 0 || t > j.n_minutes + 60 || !Number.isInteger(m) || m < 0 || m >= j.n_minutes || m > t || !Number.isInteger(recv) || recv < m || recv > t) throw new Error("Invalid arrival chronology");
    const [st, en] = cal.barTimes(j.session_date, m);
    const recvAt = cal.barTimes(j.session_date, recv)[1];
    const b = { instrument_id: iid, minute_index: m, bar_start_utc: st, bar_end_utc: en, open: o, high: h, low: l, close: c,
      volume: v, source: src || j.bar_source || j.source, seq, received_at_utc: recvAt };
    if (!arrivals.has(t)) arrivals.set(t, []);
    arrivals.get(t).push(b);
    if (t > maxTick) maxTick = t;
  }
  return { ...j, ids, arrivals, tickers: Object.fromEntries(j.instruments.map((x) => [x.id, x.ticker])),
    names: Object.fromEntries(j.instruments.map((x) => [x.id, x.name])),
    n_ticks: Math.max(maxTick + 1, j.n_minutes) };
}

// ------------------------------------------------------------------ normalizer
class Normalizer {
  constructor(universe, date, halts, audit) {
    this.date = date; this.halts = halts || {}; this.audit = audit;
    this.feeds = {};
    for (const i of universe) this.feeds[i] = { bars: new Map(), seen: new Set(), next: 0, late: false, staleSince: null };
    this.pending = [];
    this.stats = { duplicates: 0, corrections: 0, late: 0, stale_events: 0 };
  }
  isHalted(iid, m) { const h = this.halts[iid]; return !!(h && h[0] <= m && m <= h[1]); }
  ingest(tick, bars) {
    for (const b of bars) {
      const f = this.feeds[b.instrument_id];
      if (!f) { this.audit.append("DATA_REJECTED", { instrument_id: b.instrument_id, reason: "not in point-in-time universe" }, tick, `rej:${b.instrument_id}:${b.minute_index}:${b.seq}`); continue; }
      if (![b.open,b.high,b.low,b.close].every(x => Number.isFinite(x) && x > 0) || !Number.isInteger(b.volume) || b.volume < 0 || b.high < Math.max(b.open,b.low,b.close) || b.low > Math.min(b.open,b.high,b.close)) { this.audit.append("DATA_REJECTED",{instrument_id:b.instrument_id, minute:b.minute_index,reason:"invalid OHLCV"},tick,`invalid:${b.instrument_id}:${b.minute_index}:${b.seq}`); continue; }
      const k = b.minute_index + ":" + b.seq;
      if (f.seen.has(k)) {
        this.stats.duplicates++;
        this.audit.append("DUPLICATE_DROPPED", { instrument_id: b.instrument_id, minute: b.minute_index, seq: b.seq }, tick, `dup:${b.instrument_id}:${b.minute_index}:${b.seq}:${tick}`);
        continue;
      }
      f.seen.add(k);
      if (f.bars.has(b.minute_index)) {
        const old = f.bars.get(b.minute_index);
        if (b.seq <= old.seq) { this.audit.append("DATA_REJECTED",{instrument_id:b.instrument_id,minute:b.minute_index,reason:"older correction"},tick,`old:${b.instrument_id}:${b.minute_index}:${b.seq}`); continue; }
        f.bars.set(b.minute_index, b);
        this.stats.corrections++;
        this.audit.append("CORRECTION", { instrument_id: b.instrument_id, minute: b.minute_index, old_seq: old.seq, new_seq: b.seq,
          old_volume: old.volume, new_volume: b.volume, re_alert: false }, tick, `cor:${b.instrument_id}:${b.minute_index}:${b.seq}`);
        if (b.minute_index < f.next) this.pending.push(b);
        continue;
      }
      f.bars.set(b.minute_index, b);
      if (tick > b.minute_index) {
        f.late = true; this.stats.late++;
        this.audit.append("LATE_BAR", { instrument_id: b.instrument_id, minute: b.minute_index, received_tick: tick, received_at_utc: b.received_at_utc }, tick, `late:${b.instrument_id}:${b.minute_index}`);
      }
    }
  }
  fillHalts(tick) {
    for (const [iid, [s, e]] of Object.entries(this.halts)) {
      const f = this.feeds[iid];
      if (!f || !(s <= tick && tick <= e) || f.bars.has(tick)) continue;
      const prev = f.bars.get(tick - 1), px = prev ? prev.close : 0;
      if (!(px > 0)) continue;
      const [st, en] = cal.barTimes(this.date, tick);
      f.bars.set(tick, { instrument_id: iid, minute_index: tick, bar_start_utc: st, bar_end_utc: en, open: px, high: px, low: px, close: px, volume: 0, source: "halt-fill", seq: -1, received_at_utc: en });
      if (tick === s) this.audit.append("HALT", { instrument_id: iid, from_minute: s, to_minute: e }, tick, `halt:${iid}:${s}`);
    }
  }
  ready(tick, maxMinute) {
    const out = new Map();
    for (const [iid, f] of Object.entries(this.feeds)) {
      while (f.next <= maxMinute) {
        const m = f.next;
        if (!f.bars.has(m)) {
          if (f.staleSince === null) {
            f.staleSince = m; this.stats.stale_events++;
            this.audit.append("STALE", { instrument_id: iid, minute: m, detail: "missing bar; not ranked, no alert, prefill disabled" }, tick, `stale:${iid}:${m}`);
          }
          break;
        }
        if (f.staleSince !== null) {
          this.audit.append("STALE_CLEARED", { instrument_id: iid, from_minute: f.staleSince, cleared_at_tick: tick }, tick, `stale-clear:${iid}:${f.staleSince}`);
          f.staleSince = null;
        }
        if (!out.has(m)) out.set(m, []);
        out.get(m).push(f.bars.get(m));
        f.next++;
      }
    }
    return out;
  }
  takeCorrections() { const c = this.pending; this.pending = []; return c; }
  staleIds() { return new Set(Object.keys(this.feeds).filter((i) => this.feeds[i].staleSince !== null)); }
  lateIds() { return new Set(Object.keys(this.feeds).filter((i) => this.feeds[i].late)); }
  barsUpto(iid, m) { return [...this.feeds[iid].bars.values()].filter((b) => b.minute_index <= m).sort((a, b) => a.minute_index - b.minute_index); }
}

// ------------------------------------------------------------------ signal: relative cumulative volume (B.7)
export class RelCumVolume {
  constructor({ threshold = 2.0, lookback = 20, order_qty = 100, limit_offset_bps = 10 } = {}) {
    this.name = "rel_cum_volume"; this.version = "1.1.0";
    Object.assign(this, { threshold, lookback, order_qty, limit_offset_bps });
  }
  warmup(sc) {
    const state = {};
    for (const iid of sc.ids) state[iid] = { vols: new Map(), cum: 0, prev: 0, alerted: false, chain: sha256(`${iid}|${sc.session_date}`), base: sc.baseline[iid] };
    return state;
  }
  baseline(st, m) {
    const B = st.base, used = B.used[m] || 0;
    if (used < this.lookback || !Number.isFinite(B.mean[m]) || B.mean[m] < 0) return [null, "WARMUP", used];
    return B.mean[m] === 0 ? [null, "ZERO_BASELINE", used] : [B.mean[m], "OK", used];
  }
  onBarClose(state, bars, ctx) {
    for (const c of ctx.corrections) {
      const st = state[c.instrument_id];
      if (st && st.vols.has(c.minute_index)) { st.cum += c.volume - st.vols.get(c.minute_index); st.vols.set(c.minute_index, c.volume); }
    }
    const outs = [];
    for (const b of bars) {
      const st = state[b.instrument_id];
      if (!st) continue;
      const m = b.minute_index;
      st.cum += b.volume - (st.vols.get(m) || 0);
      st.vols.set(m, b.volume);
      st.chain = sha256(`${st.chain}|${m}|${b.seq}|${b.volume}`);
      const [base, status, used] = this.baseline(st, m);
      const cum = st.cum, late = ctx.late.has(b.instrument_id), halted = ctx.halted.has(b.instrument_id);
      const factors = st.base.split_factors || [];
      const ex = {
        formula: "cum_volume / baseline_cum_volume", numerator: cum, denominator: base ? round(base, 4) : base,
        threshold: this.threshold, prev_ratio: round(st.prev, 4), sessions_used: used, sessions_required: this.lookback,
        baseline_sessions: (st.base.sessions_by_minute?.[m] || st.base.sessions).slice(-used), split_adjusted: factors.length > 0, split_factors: factors,
        minute_et: ctx.minute_label, source_bars: { from_minute: 0, to_minute: m }, late_data: late, halted,
      };
      const inputs = sha256(`${st.chain}|${ctx.calendar_version}|${ex.baseline_sessions.join(",")}|${JSON.stringify(factors)}|${cum}|${base}`);
      const out = { instrument_id: b.instrument_id, as_of_utc: b.bar_end_utc, minute_index: m, score: null, status, alert: false,
        explanation: ex, suggested_order: null, signal_name: this.name, signal_version: this.version, inputs_digest: inputs, late_data: late };
      if (status !== "OK") { outs.push(out); continue; }
      const ratio = cum / base;
      ex.ratio = round(ratio, 4);
      let alert = false;
      if (!st.alerted && st.prev < this.threshold && this.threshold <= ratio) st.alerted = alert = true;
      if (alert && !late && !halted) {
        const px = ctx.last_price[b.instrument_id] ?? b.close;
        out.suggested_order = { side: "BUY", qty: this.order_qty, order_type: "LMT", limit_price: round(px * (1 + this.limit_offset_bps / 10000), 2),
          stop_price: null, tif: "DAY", rationale: `rel cum volume ${ratio.toFixed(2)} crossed ${this.threshold}` };
      }
      if (alert && late) ex.prefill_disabled_reason = "late data: alert shown, one-click order disabled";
      if (alert && halted) ex.prefill_disabled_reason = "instrument halted";
      out.score = round(ratio, 4); out.alert = alert;
      outs.push(out);
      st.prev = ratio;
    }
    return outs;
  }
}

// Shared validation for both runtimes. Never trust a strategy's order intent, instrument or timestamp.
export function validateSignalOutputs(outputs, bars, ctx, signal) {
  if (!Array.isArray(outputs) || outputs.length > bars.length) throw new Error("Invalid signal output count");
  const allowed = new Map(bars.map(b => [b.instrument_id,b])), seen = new Set();
  return outputs.map(raw => {
    if (!raw || typeof raw !== "object" || !allowed.has(raw.instrument_id) || seen.has(raw.instrument_id)) throw new Error("Unknown/duplicate signal instrument");
    const b = allowed.get(raw.instrument_id); seen.add(b.instrument_id);
    if (raw.minute_index !== b.minute_index || raw.as_of_utc !== b.bar_end_utc || raw.signal_name !== signal.name || raw.signal_version !== signal.version) throw new Error("Signal provenance mismatch");
    if (!["OK","WARMUP","ZERO_BASELINE","STALE","ERROR"].includes(raw.status) || typeof raw.alert !== "boolean" || (raw.status === "OK" ? !Number.isFinite(raw.score) : raw.score !== null)) throw new Error("Invalid signal score/status");
    if (!raw.explanation || typeof raw.explanation !== "object" || Array.isArray(raw.explanation) || JSON.stringify(raw.explanation).length > 16000 || typeof raw.inputs_digest !== "string" || raw.inputs_digest.length > 128) throw new Error("Invalid explanation/digest");
    let o = raw.suggested_order;
    if (o && (!["BUY","SELL","SELL_SHORT"].includes(o.side) || !["LMT","MKT","STP"].includes(o.order_type) || !Number.isInteger(o.qty) || o.qty <= 0 || o.qty > 5000 || (o.tif ?? "DAY") !== "DAY" || (o.order_type === "LMT" && !(Number.isFinite(o.limit_price) && o.limit_price > 0)) || (o.order_type === "STP" && !(Number.isFinite(o.stop_price) && o.stop_price > 0)))) throw new Error("Invalid paper order intent");
    const late = ctx.late.has(b.instrument_id), blocked = late || ctx.halted.has(b.instrument_id) || ctx.stale.has(b.instrument_id);
    const alert = raw.status === "OK" && raw.alert;
    return {...raw, alert, late_data:late, suggested_order:alert && !blocked ? o ?? null : null};
  });
}

// ------------------------------------------------------------------ runtime (budget, 3 strikes)
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
class SignalRunner {
  constructor(signal, sc, budgetMs, audit) {
    Object.assign(this, { signal, budgetMs, audit, errorsInRow: 0, disabled: false });
    this.state = signal.warmup(sc);
  }
  evaluate(bars, ctx, tick) {
    if (this.disabled) return bars.map((b) => this.error(b, "signal disabled after 3 consecutive errors"));
    const t0 = now();
    try {
      const outs = validateSignalOutputs(this.signal.onBarClose(this.state, bars, ctx), bars, ctx, this.signal);
      const ms = now() - t0;
      if (ms > this.budgetMs) throw new Error(`evaluation took ${ms.toFixed(0)} ms, budget ${this.budgetMs} ms`);
      this.errorsInRow = 0;
      return outs;
    } catch (e) {
      this.errorsInRow++;
      this.audit.append("SIGNAL_ERROR", { signal: this.signal.name, version: this.signal.version, error: String(e.message || e), consecutive: this.errorsInRow }, tick, `sigerr:${this.signal.name}:${tick}:${ctx.minute_index}`);
      if (this.errorsInRow >= 3 && !this.disabled) {
        this.disabled = true;
        this.audit.append("SIGNAL_DISABLED", { signal: this.signal.name, reason: "3 consecutive errors; alerts suppressed, orders untouched." }, tick, `sigdis:${this.signal.name}`);
      }
      return bars.map((b) => this.error(b, String(e.message || e)));
    }
  }
  error(b, msg) {
    return { instrument_id: b.instrument_id, as_of_utc: b.bar_end_utc, minute_index: b.minute_index, score: null, status: "ERROR", alert: false,
      explanation: { error: msg }, suggested_order: null, signal_name: this.signal.name, signal_version: this.signal.version, inputs_digest: "", late_data: false };
  }
}

// ------------------------------------------------------------------ risk
export const DEFAULT_LIMITS = { max_order_qty: 5000, max_order_notional: 100000, daily_notional_limit: 1000000, price_band_pct: 5.0, initial_cash: 100000, max_gross_exposure: 100000 };
export function riskCheck(order, mkt, L, state) {
  const r = [];
  if (state.kill_switch) r.push("KILL_SWITCH_ACTIVE");
  if (!mkt.in_universe) return [...r, "UNKNOWN_INSTRUMENT"];
  let qty = order.qty;
  if (!Number.isInteger(qty) || qty <= 0) { r.push("INVALID_QTY"); qty = 0; }
  if (qty > L.max_order_qty) r.push("SIZE_LIMIT");
  const last = mkt.last || 0;
  if (!Number.isFinite(last) || last <= 0 || !mkt.ready) r.push("NO_VALID_MARKET");
  if ((order.tif ?? "DAY") !== "DAY") r.push("INVALID_TIF");
  if ([order.limit_price,order.stop_price].some(px => px != null && (!Number.isFinite(px) || px <= 0))) r.push("INVALID_PRICE");
  const ref = order.limit_price || order.stop_price || last;
  const notional = qty * (ref || 0);
  if (notional > L.max_order_notional) r.push("NOTIONAL_LIMIT");
  if ((state.approved_notional || 0) + notional > L.daily_notional_limit) r.push("DAILY_NOTIONAL_LIMIT");
  const t = order.type;
  if (!["LMT", "MKT", "STP"].includes(t)) r.push("INVALID_ORDER_TYPE");
  if (t === "LMT" && !order.limit_price) r.push("MISSING_LIMIT_PRICE");
  if (t === "STP" && !order.stop_price) r.push("MISSING_STOP_PRICE");
  for (const px of [order.limit_price, order.stop_price]) {
    if (px && last && Math.abs(px - last) / last * 100 > L.price_band_pct) { r.push("PRICE_BAND"); break; }
  }
  if (mkt.halted) r.push("HALTED");
  if (mkt.stale) r.push("STALE_DATA");
  if (order.source === "signal" && order.late_data) r.push("LATE_DATA_PREFILL_DISABLED");
  const side = order.side;
  if (!["BUY", "SELL", "SELL_SHORT"].includes(side)) r.push("INVALID_SIDE");
  if (side === "SELL" && qty > Math.max(0, (mkt.position || 0) - (state.reserved_sell || 0))) r.push("SELL_EXCEEDS_POSITION_USE_SELL_SHORT");
  if (side === "SELL_SHORT" && (mkt.position || 0) > 0) r.push("CLOSE_LONG_BEFORE_SHORT");
  if (side !== "SELL" && Number.isFinite(state.buying_power) && (state.order_reserve || 0) > state.buying_power + 0.0001) r.push("INSUFFICIENT_BUYING_POWER");
  if (Number.isFinite(state.gross_exposure) && side !== "SELL" && state.gross_exposure + (state.order_exposure || 0) > L.max_gross_exposure + 0.0001) r.push("EXPOSURE_LIMIT");
  if (side === "SELL_SHORT" && mkt.rule201) {
    if (t !== "LMT" || !order.limit_price || order.limit_price <= (mkt.bid || 0)) r.push("RULE_201_SHORT_PRICE_TEST");
  }
  return r;
}

// ------------------------------------------------------------------ paper OMS (fill simulator)
export const WORKING = ["NEW", "PARTIAL", "HELD", "PENDING_TRIGGER"];
export const DEFAULT_SIM = { slippage_bps: 2.0, commission_per_share: 0.005, min_commission: 1.0, sell_reg_fee_bps: 0.0 };
class PaperOMS {
  constructor(p, audit, tickers, initialCash) { Object.assign(this, { p, audit, tickers, orders: new Map(), positions: new Map(), counter: 0, fills: 0, initialCash, cash: initialCash, liquidityTick: -2, remaining: new Map() }); }
  pos(iid) {
    if (!this.positions.has(iid)) this.positions.set(iid, { instrument_id: iid, ticker: this.tickers[iid] || iid, qty: 0, avg_cost: 0, realized: 0, fees: 0 });
    return this.positions.get(iid);
  }
  positionQty(iid) { return this.positions.get(iid)?.qty || 0; }
  _base(tick, req, asOf) {
    this.counter++;
    return { id: `P-${String(this.counter).padStart(6, "0")}`, instrument_id: req.instrument_id ?? null, ticker: this.tickers[req.instrument_id] ?? null,
      side: req.side ?? null, qty: req.qty ?? null, type: req.type ?? null, limit_price: req.limit_price ?? null, stop_price: req.stop_price ?? null,
      tif: req.tif || "DAY", status: "NEW", filled: 0, avg_px: null, fills: [], source: req.source || "manual", alert_key: req.alert_key ?? null,
      replaces: req.replaces ?? null, created_at: asOf, created_tick: tick, reason: null, approved_by: req.approved_by ?? null };
  }
  _rec(o) { const { fills, ...rest } = o; return rest; }
  newOrder(tick, req, asOf) {
    const o = this._base(tick, req, asOf);
    if (req.type === "STP") o.status = "PENDING_TRIGGER";
    this.orders.set(o.id, o);
    this.audit.append("ORDER_NEW", this._rec(o), tick, `order:${o.id}`);
    return o;
  }
  reject(tick, req, reasons, asOf) {
    const o = this._base(tick, req, asOf);
    o.status = "REJECTED"; o.reason = reasons.join(",");
    this.orders.set(o.id, o);
    this.audit.append("RISK_REJECT", this._rec(o), tick, `order:${o.id}`);
    return o;
  }
  cancel(tick, oid, reason = "USER_CANCEL") {
    const o = this.orders.get(oid);
    if (!o || !WORKING.includes(o.status)) return null;
    o.status = "CANCELED"; o.reason = reason;
    this.audit.append("ORDER_CANCELED", { id: oid, reason, filled: o.filled }, tick, `cancel:${oid}`);
    return o;
  }
  process(tick, quotes, last, asOf, marketView, permit) {
    if (this.liquidityTick !== tick) { this.remaining.clear(); this.liquidityTick = tick; }
    for (const o of [...this.orders.values()]) if (WORKING.includes(o.status)) {
      const m = marketView(o.instrument_id), raw = quotes[o.instrument_id];
      // No fills using stale, halted, pre-open, or non-current quotes.
      if (!m.ready || m.stale || m.halted || !raw || !Number.isFinite(m.last) || m.last <= 0) continue;
      if (o.side === "SELL_SHORT" && m.rule201 && (o.type !== "LMT" || o.limit_price <= m.bid)) continue;
      if (o.side === "SELL_SHORT" && this.positionQty(o.instrument_id)>0) { this.cancel(tick,o.id,"CLOSE_LONG_BEFORE_SHORT"); continue; }
      if (o.side === "SELL" && this.positionQty(o.instrument_id) <= 0) { this.cancel(tick,o.id,"POSITION_UNAVAILABLE"); continue; }
      const q = {...raw};
      for (const k of ["bid","ask"]) {
        const key = o.instrument_id+":"+k;
        if (!this.remaining.has(key)) this.remaining.set(key,Math.max(0,Number.isFinite(q[k+"_size"]) ? q[k+"_size"] : 0));
        q[k+"_size"] = this.remaining.get(key);
      }
      const filled = this.work(tick,o,q,last[o.instrument_id],asOf,permit);
      if (filled > 0) { const key = o.instrument_id+":"+(o.side==="BUY"?"ask":"bid"); this.remaining.set(key,this.remaining.get(key)-filled); }
    }
  }
  expireDay(tick) {
    for (const o of this.orders.values()) if (WORKING.includes(o.status) && o.tif === "DAY") {
      o.status = "EXPIRED"; o.reason = "SESSION_END";
      this.audit.append("ORDER_EXPIRED", { id: o.id, filled: o.filled }, tick, `expire:${o.id}`);
    }
  }
  work(tick, o, q, last, asOf, permit) {
    if (!q) return;
    const buy = o.side === "BUY";
    if (o.status === "PENDING_TRIGGER") {
      if (last == null || !((buy && last >= o.stop_price) || (!buy && last <= o.stop_price))) return;
      o.status = "NEW";
      this.audit.append("STOP_TRIGGERED", { id: o.id, last }, tick, `stoptrig:${o.id}`);
    }
    const [touch, size] = buy ? [q.ask, q.ask_size] : [q.bid, q.bid_size];
    const mkt = o.type === "MKT" || o.type === "STP";
    if (size <= 0 || touch <= 0) {
      const cross = mkt || (last != null && ((buy && o.limit_price >= last) || (!buy && o.limit_price <= last)));
      if (cross && o.status !== "HELD") {
        o.status = "HELD"; o.reason = "NO_OPPOSITE_QUOTE";
        this.audit.append("ORDER_HELD", { id: o.id, reason: "NO_OPPOSITE_QUOTE" }, tick, `held:${o.id}:${tick}`);
      }
      return;
    }
    const marketable = mkt || (buy && o.limit_price >= touch) || (!buy && o.limit_price <= touch);
    if (o.status === "HELD") { o.status = o.filled ? "PARTIAL" : "NEW"; o.reason = null; }
    if (!marketable) return;
    const qty = Math.min(o.qty - o.filled, Math.floor(size), o.side === "SELL" ? this.positionQty(o.instrument_id) : Infinity);
    if (qty <= 0) return 0;
    const slip = touch * this.p.slippage_bps / 10000;
    let px = buy ? touch + slip : touch - slip;
    if (o.type === "LMT") px = buy ? Math.min(px, o.limit_price) : Math.max(px, o.limit_price);
    px = round(px, 4);
    const mid = q.bid > 0 && q.ask > 0 ? (q.bid + q.ask) / 2 : touch;
    const commission = round(Math.max(this.p.min_commission, qty * this.p.commission_per_share), 2);
    const reg_fee = buy ? 0 : round(px * qty * this.p.sell_reg_fee_bps / 10000, 2);
    if (!permit(o, qty, px, commission + reg_fee)) { this.cancel(tick,o.id,"FILL_RISK_RECHECK"); return 0; }
    this.fills++;
    const fill = { fill_id: `F-${String(this.fills).padStart(6, "0")}`, order_id: o.id, qty, price: px, touch, displayed_size: size,
      slippage_bps: this.p.slippage_bps, spread_cost: round(Math.abs(touch - mid) * qty, 2), commission, reg_fee, as_of: asOf };
    o.fills.push(fill);
    const prev = o.filled;
    o.filled += qty;
    o.avg_px = round(((o.avg_px || 0) * prev + px * qty) / o.filled, 4);
    o.status = o.filled === o.qty ? "FILLED" : "PARTIAL";
    this.applyPosition(o, qty, px, commission + reg_fee);
    this.audit.append(o.status === "FILLED" ? "FILL" : "PARTIAL_FILL", { ...fill, instrument_id: o.instrument_id, side: o.side, order_filled: o.filled, order_qty: o.qty }, tick, `fill:${fill.fill_id}`);
    if (o.status === "PARTIAL" && mkt) {
      o.status = "CANCELED"; o.reason = "REMAINDER_REJECTED_PARTIAL_MARKET";
      this.audit.append("ORDER_CANCELED", { id: o.id, reason: o.reason, filled: o.filled }, tick, `cancel:${o.id}`);
    }
    return qty;
  }
  applyPosition(o, qty, px, fees) {
    const p = this.pos(o.instrument_id);
    const signed = o.side === "BUY" ? qty : -qty, old = p.qty, nw = old + signed;
    this.cash = round(this.cash - signed * px - fees, 4);
    if (old === 0 || (old > 0) === (signed > 0)) p.avg_cost = round((p.avg_cost * Math.abs(old) + px * qty) / Math.abs(nw), 4);
    else {
      const closed = Math.min(Math.abs(old), qty);
      p.realized = round(p.realized + (px - p.avg_cost) * closed * (old > 0 ? 1 : -1), 2);
      if (Math.abs(signed) > Math.abs(old)) p.avg_cost = px; else if (nw === 0) p.avg_cost = 0;
    }
    p.qty = nw; p.fees = round(p.fees + fees, 2);
  }
}

// ------------------------------------------------------------------ engine
export const STATUS_REASON = {
  WARMUP: "fewer than 20 eligible prior sessions: no rank, no alert",
  ZERO_BASELINE: "baseline volume is 0 at this minute: ratio undefined, no rank, no alert",
  STALE: "a due bar is missing: evaluation paused, no rank, no alert, ticket disabled",
  ERROR: "the signal failed for this batch: alerts suppressed, orders untouched",
  PENDING: "no bars evaluated yet",
};

export class Engine {
  constructor(scenarioJson, { user = "you", limits, sim, budgetMs = 200, scripted = {}, signalParams = {}, signal = null, auditVersion = VERSION } = {}) {
    if (![VERSION, "0.5.0"].includes(auditVersion)) throw Error("Unsupported audit version");
    this.sc = scenarioJson.arrivals instanceof Map ? scenarioJson : loadScenario(scenarioJson);
    const sc = this.sc;
    this.user = user;
    this.limits = { ...DEFAULT_LIMITS, ...(limits || {}) };
    this.sim = { ...DEFAULT_SIM, ...(sim || {}) };
    this.audit = new AuditLog();
    this.universe = sc.ids;
    this.tickers = sc.tickers;
    this.signal = signal || new RelCumVolume({ order_qty: sc.order_qty || 100, ...signalParams });
    this.norm = new Normalizer(this.universe, sc.session_date, sc.halts, this.audit);
    this.runner = new SignalRunner(this.signal, sc, budgetMs, this.audit);
    this.oms = new PaperOMS(this.sim, this.audit, this.tickers, this.limits.initial_cash);
    this.scripted = scripted;
    this.tick = -1; this.closed = false; this.kill_switch = false; this.approved_notional = 0; this.inputCounter = 0;
    this.latest = {}; this.series = {}; for (const i of this.universe) this.series[i] = [];
    this.alerts = new Map(); this.alertOrder = []; this.rule201 = {}; this._last = {};
    this.inputs = [];                                        // every human input, for export / replay
    this.audit.append("RUN_START", { app_version: auditVersion, mode: "PAPER", runtime: "browser", scenario: sc.name, seed: sc.seed ?? null,
      session_date: sc.session_date, calendar_version: sc.calendar_version || cal.version, calendar_verified: !!sc.calendar_verified,
      data_digest: sc.data_digest || null, source: sc.source, signal: this.signal.name, signal_version: this.signal.version, signal_code_hash: this.signal.codeHash || null, signal_runtime: this.signal.custom ? "python (pyodide, in-browser)" : "javascript (built-in)",
      risk_limits: this.limits, sim_params: this.sim, universe_size: this.universe.length, market: sc.market || null }, -1, "run_start");
    this.applyInputs(-1);
  }
  get nTicks() { return this.sc.n_ticks; }
  asOf(t = this.tick) { return t >= 0 ? cal.barTimes(this.sc.session_date, t)[1] : cal.barTimes(this.sc.session_date, 0)[0]; }
  quote(iid, t) { const a = this.sc.quotes[iid]; const q = a && a[Math.max(t, 0)]; return q ? { bid: q[0], bid_size: q[1], ask: q[2], ask_size: q[3] } : null; }
  quotesAt(t) { const o = {}; for (const i of this.universe) o[i] = this.quote(i, t); return o; }
  lastPrices() { return this._last; }

  step() {
    if (this.closed) return false;
    if (this.tick + 1 >= this.nTicks) { this.closeSession(); return false; }
    const t = ++this.tick, sc = this.sc;
    this.norm.fillHalts(t);
    this.norm.ingest(t, sc.arrivals.get(t) || []);
    const ready = this.norm.ready(t, Math.min(t, sc.n_minutes - 1));
    let corrections = this.norm.takeCorrections();
    // Only use contiguous, evaluated bars. A later received bar cannot supply an earlier signal price.
    const late = this.norm.lateIds(), last = this._last;
    const calv = sc.calendar_version || cal.version;
    let evaluated = 0;
    if(!ready.size && corrections.length)ready.set(Math.min(t,sc.n_minutes-1),[]);
    for (const m of [...ready.keys()].sort((a, b) => a - b)) {
      const halted = new Set(this.universe.filter((i) => this.norm.isHalted(i, m)));
      const bars = ready.get(m); evaluated += bars.length;
      for (const b of bars) last[b.instrument_id] = b.close;
      const ctx = { session_date: sc.session_date, minute_index: m, as_of_utc: this.asOf(t), calendar_version: calv,
        late, stale: this.norm.staleIds(), halted, last_price: {...last}, corrections, minute_label: cal.label(m + 1) };
      corrections = [];
      for (const o of this.runner.evaluate(bars, ctx, t)) {
        this.latest[o.instrument_id] = o;
        const ex = o.explanation;
        this.series[o.instrument_id].push([o.minute_index, o.score, ex.numerator ?? null, ex.denominator ?? null]);
        if (o.alert) this.raiseAlert(t, o);
      }
    }
    for (const [iid, px] of Object.entries(this._last)) {
      const pc = sc.prior_close[iid];
      if (pc && !(iid in this.rule201) && px <= 0.9 * pc) {
        this.rule201[iid] = t;
        this.audit.append("RULE_201_TRIGGERED", { instrument_id: iid, ticker: this.tickers[iid], last: px, prior_close: pc,
          detail: "short sales must be priced above the best bid for the rest of today and tomorrow" }, t, `r201:${iid}`);
      }
    }
    this.processOrders();
    this.audit.append("TICK", { as_of: this.asOf(t), minute_et: cal.label(t + 1), evaluated }, t, `tick:${t}`);
    this.applyInputs(t);
    return true;
  }
  runTo(tick) { while (this.tick < tick && this.step()); return this; }
  runToEnd() { while (this.step()); return this; }
  closeSession() {
    if (this.closed) return;
    this.oms.expireDay(this.tick);
    this.closed = true;
    this.audit.append("SESSION_END", { as_of: this.asOf(), summary: this.summary() }, this.tick, "session_end");
  }
  raiseAlert(t, o) {
    const key = `${o.instrument_id}:${o.minute_index}`;
    const a = { key, instrument_id: o.instrument_id, ticker: this.tickers[o.instrument_id], minute: o.minute_index, minute_et: cal.label(o.minute_index + 1),
      as_of_utc: o.as_of_utc, raised_tick: t, ratio: o.score, late_data: o.late_data, prefill_allowed: o.suggested_order !== null,
      suggested_order: o.suggested_order, explanation: o.explanation, inputs_digest: o.inputs_digest, signal_version: o.signal_version, state: "OPEN", order_id: null };
    if (this.alerts.has(key)) return;
    this.alerts.set(key, a); this.alertOrder.push(key);
    const { state, order_id, ...rec } = a;
    this.audit.append("SIGNAL_ALERT", rec, t, `alert:${key}`);
  }

  // human inputs: logged first, then applied
  applyInputs(t) { for (const inp of this.scripted[t] || []) this.dispatch(inp); }
  submit(action, kw = {}) { return this.dispatch({ action, ...kw }); }
  dispatch(inp0) {
    this.inputCounter++;
    const t = this.tick;
    const { as_of, ...rest } = inp0;
    const inp = { user: this.user, ...rest };
    this.inputs.push({ tick: t, ...inp });
    this.audit.append("INPUT", { ...inp, as_of: this.asOf(t) }, t, `input:${this.inputCounter}`);
    const fn = this["do_" + inp.action];
    return fn ? fn.call(this, inp) : { ok: false, error: `unknown action ${inp.action}` };
  }
  marketView(iid) {
    const q = this.quote(iid, this.tick);
    const known = iid in this.tickers;
    return { in_universe: known, last: this._last[iid], bid: q ? q.bid : null, ask: q ? q.ask : null,
      halted: known ? this.norm.isHalted(iid, Math.max(this.tick, 0)) : false, stale: this.norm.staleIds().has(iid),
      rule201: iid in this.rule201, position: this.oms.positionQty(iid), ready: this.tick >= 0 && this.tick < this.sc.n_minutes && !!this.norm.feeds[iid]?.bars.has(this.tick) && !!q };
  }
  // Cash-only simulation. Short proceeds remain collateralized (2x short marked notional held).
  reserve(req) {
    if (req.side === "SELL") return 0;
    const m=this.marketView(req.instrument_id);
    const px=req.type==="LMT" && req.side==="BUY" ? req.limit_price : Math.max(req.limit_price||0,req.stop_price||0,m.last||0)*(1+this.limits.price_band_pct/100);
    const n=Math.max(0,req.qty-(req.filled||0));
    return n>0 && Number.isFinite(px) ? n*px+Math.max(1,n*this.sim.commission_per_share) : 0;
  }
  account(exclude=null) {
    let gross=0,short=0,long=0,reserved=0;
    for(const p of this.oms.positions.values()) { const val=p.qty*(this._last[p.instrument_id]||p.avg_cost); gross+=Math.abs(val); if(val<0)short-=val;else long+=val; }
    for(const o of this.oms.orders.values()) if(o.id!==exclude && WORKING.includes(o.status)) reserved+=this.reserve(o);
    return {cash:round(this.oms.cash,4),equity:round(this.oms.cash+long-short,4),gross_exposure:round(gross,4),short_exposure:round(short,4),reserved:round(reserved,4),buying_power:round(Math.max(0,this.oms.cash-2*short-reserved),4)};
  }
  check(req,exclude=null) {
    const a=this.account(exclude);
    const reservedSell=[...this.oms.orders.values()].filter(o=>o.id!==exclude && WORKING.includes(o.status) && o.side==="SELL" && o.instrument_id===req.instrument_id).reduce((n,o)=>n+o.qty-o.filled,0);
    const r=this.reserve(req);
    return riskCheck(req,this.marketView(req.instrument_id),this.limits,{kill_switch:this.kill_switch,approved_notional:this.approved_notional,reserved_sell:reservedSell,buying_power:a.buying_power,order_reserve:r,gross_exposure:a.gross_exposure+a.reserved,order_exposure: req.side==="SELL"?0:r});
  }
  processOrders() {
    if(this.kill_switch || this.closed || this.tick<0 || this.tick>=this.sc.n_minutes) return;
    this.oms.process(this.tick,this.quotesAt(this.tick),this._last,this.asOf(),iid=>this.marketView(iid),(o,qty,px,fees)=>{
      const a=this.account(o.id);
      if(o.side==="SELL") return qty<=this.oms.positionQty(o.instrument_id);
      const existing=this.oms.positionQty(o.instrument_id), signed=o.side==="BUY"?qty:-qty, next=existing+signed, mark=this._last[o.instrument_id]||px;
      const short=Math.max(0,-next)*mark-Math.max(0,-existing)*mark;
      const remaining=this.reserve({...o,filled:o.filled+qty});
      const cashAfter=this.oms.cash-signed*px-fees;
      const gross=a.gross_exposure-Math.abs(existing*mark)+Math.abs(next*mark);
      return cashAfter-2*(a.short_exposure+short)-a.reserved-remaining>=-0.0001 && gross+a.reserved+remaining<=this.limits.max_gross_exposure+0.0001;
    });
  }
  _submit(req) {
    const t = this.tick, asOf = this.asOf();
    if (this.closed) return { ok: false, reasons: ["SESSION_CLOSED"] };
    const reasons = this.check(req);
    if (reasons.length) return { ok: false, reasons, order: this.oms.reject(t, req, reasons, asOf) };
    const o = this.oms.newOrder(t, req, asOf);
    const px = req.limit_price || req.stop_price || this._last[req.instrument_id] || 0;
    this.approved_notional += req.qty * px;
    this.processOrders();
    return { ok: true, order: o };
  }
  do_approve(inp) {
    const a = this.alerts.get(inp.alert_key);
    if (!a || a.state !== "OPEN") return { ok: false, error: "alert not open" };
    if (!a.prefill_allowed) return { ok: false, reasons: [a.late_data ? "LATE_DATA_PREFILL_DISABLED" : "PREFILL_DISABLED"] };
    const so = a.suggested_order, ed = inp.edits || {};
    const req = { instrument_id: a.instrument_id, side: ed.side || so.side, qty: Number(ed.qty ?? so.qty), type: ed.type || so.order_type,
      limit_price: ed.limit_price != null ? Number(ed.limit_price) : so.limit_price, stop_price: ed.stop_price != null ? Number(ed.stop_price) : so.stop_price, tif: so.tif, source: "signal", alert_key: a.key, late_data: a.late_data, approved_by: inp.user };
    if (req.type !== "LMT") req.limit_price = null;
    if (req.type !== "STP") req.stop_price = null;
    const res = this._submit(req);
    a.state = res.ok ? "APPROVED" : "REJECTED_BY_RISK";
    a.order_id = res.order?.id ?? null;
    return res;
  }
  do_dismiss(inp) {
    const a = this.alerts.get(inp.alert_key);
    if (!a || a.state !== "OPEN") return { ok: false, error: "alert not open" };
    a.state = "DISMISSED"; a.dismiss_note = inp.note || "";
    return { ok: true };
  }
  do_order(inp) {
    const num = (v) => (v === null || v === undefined || v === "" || v === 0 ? null : Number(v));
    const req = { instrument_id: inp.instrument_id, side: inp.side, type: inp.type, qty: inp.qty === null || inp.qty === undefined || inp.qty === "" ? 0 : Number(inp.qty),
      limit_price: num(inp.limit_price), stop_price: num(inp.stop_price), tif: inp.tif || "DAY" };
    if (inp.limit_offset_bps != null && (req.type === "LMT" || req.type === "STP")) {
      const px = round((this._last[req.instrument_id] || 0) * (1 + Number(inp.limit_offset_bps) / 10000), 2);
      req[req.type === "LMT" ? "limit_price" : "stop_price"] = px;
    }
    req.source = "manual"; req.approved_by = inp.user;
    return this._submit(req);
  }
  do_cancel(inp) { const o = this.oms.cancel(this.tick, inp.order_id); return { ok: !!o, order: o }; }
  do_replace(inp) {
    const old = this.oms.orders.get(inp.order_id);
    if (!old || !WORKING.includes(old.status)) return { ok: false, error: "order not working" };
    const req = { instrument_id: old.instrument_id, side: old.side, qty: Number(inp.qty ?? old.qty - old.filled), type: old.type,
      limit_price: inp.limit_price != null ? Number(inp.limit_price) : old.limit_price, stop_price: old.stop_price, tif: old.tif, source: old.source,
      alert_key: old.alert_key, replaces: old.id, approved_by: inp.user };
    if (inp.limit_offset_bps != null && old.type === "LMT") req.limit_price = round((this._last[old.instrument_id] || 0) * (1 + Number(inp.limit_offset_bps) / 10000), 2);
    const reasons = this.check(req, old.id);
    if (reasons.length) return {ok:false,reasons}; // retain the original order if replacement validation fails
    this.oms.cancel(this.tick, old.id, "REPLACED");
    return this._submit(req);
  }
  do_kill(inp) {
    const on = inp.on === undefined ? true : !!inp.on;
    this.kill_switch = on;
    const canceled = [];
    if (on) for (const o of [...this.oms.orders.values()]) if (WORKING.includes(o.status)) { this.oms.cancel(this.tick, o.id, "KILL_SWITCH"); canceled.push(o.id); }
    this.audit.append("KILL_SWITCH", { on, canceled, user: inp.user }, this.tick, `kill:${this.inputCounter}`);
    return { ok: true, canceled };
  }

  // views
  summary() {
    const al = this.alertOrder.map((k) => this.alerts.get(k));
    return { alerts: al.map((a) => [a.ticker, a.minute, a.ratio, a.late_data]), orders: this.oms.orders.size,
      fills: [...this.oms.orders.values()].reduce((s, o) => s + o.fills.length, 0), feed_stats: { ...this.norm.stats }, signal_disabled: this.runner.disabled };
  }
  ranked() {
    const stale = this.norm.staleIds();
    return Object.values(this.latest).filter((o) => o.status === "OK" && typeof o.score === "number" && Number.isFinite(o.score) && !stale.has(o.instrument_id))
      .sort((a, b) => b.score - a.score || (this.tickers[a.instrument_id] < this.tickers[b.instrument_id] ? -1 : 1));
  }
  watchlist() {
    const stale = this.norm.staleIds(), late = this.norm.lateIds();
    const ranked = this.ranked().map((o) => o.instrument_id), rs = new Set(ranked);
    const alerted = {}; for (const a of this.alerts.values()) alerted[a.instrument_id] = a;
    const others = this.universe.filter((i) => !rs.has(i)).sort((a, b) => (this.tickers[a] < this.tickers[b] ? -1 : 1));
    return [...ranked, ...others].map((iid) => {
      const o = this.latest[iid], status = stale.has(iid) ? "STALE" : o ? o.status : "PENDING", ex = o ? o.explanation : {};
      let reason = STATUS_REASON[status] || "";
      if (status === "WARMUP") reason = `WARMUP ${ex.sessions_used || 0}/${ex.sessions_required || 20} sessions: no rank, no alert`;
      return { instrument_id: iid, ticker: this.tickers[iid], name: this.sc.names[iid], rank: rs.has(iid) ? ranked.indexOf(iid) + 1 : null,
        score: o && status === "OK" ? o.score : null, status, reason, alert: !!alerted[iid], alert_key: alerted[iid]?.key ?? null,
        late: late.has(iid), halted: this.norm.isHalted(iid, Math.max(this.tick, 0)), rule201: iid in this.rule201, last: this._last[iid] ?? null,
        prior_close: this.sc.prior_close[iid] ?? null, minute: o ? o.minute_index : null };
    });
  }
  positions() {
    return [...this.oms.positions.values()].map((p) => {
      const lp = this._last[p.instrument_id] || p.avg_cost;
      return { ...p, last: lp, unrealized: p.qty ? round((lp - p.avg_cost) * p.qty, 2) : 0 };
    });
  }
  instrument(iid) {
    const f = this.norm.feeds[iid];
    const bars = [...f.bars.values()].sort((a, b) => a.minute_index - b.minute_index)
      .map((b) => ({ m: b.minute_index, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume, src: b.source }));
    const B = this.sc.baseline[iid], upto = this.series[iid].length ? this.series[iid][this.series[iid].length - 1][0] : -1;
    const band = [];
    for (let m = 0; m <= upto; m++) if (B.used[m]) band.push([m, B.min[m], B.max[m]]);
    let alert = null; for (const a of this.alerts.values()) if (a.instrument_id === iid) { alert = a; break; }
    return { instrument_id: iid, ticker: this.tickers[iid], name: this.sc.names[iid], prior_close: this.sc.prior_close[iid] ?? null, bars,
      series: this.series[iid], band, latest: this.latest[iid] || null, alert, quote: this.quote(iid, this.tick),
      halted: this.norm.isHalted(iid, Math.max(this.tick, 0)), halt_window: this.sc.halts[iid] || null, rule201: iid in this.rule201,
      stale: this.norm.staleIds().has(iid), late: this.norm.lateIds().has(iid), position: this.oms.positions.get(iid) || null };
  }
  sourceBars(iid, to) {
    let cum = 0;
    const bars = this.norm.barsUpto(iid, to).map((b) => {
      cum += b.volume;
      return { minute: b.minute_index, et: cal.label(b.minute_index), bar_end_utc: b.bar_end_utc, volume: b.volume, cum, seq: b.seq,
        received_at_utc: b.received_at_utc, source: b.source, late: b.received_at_utc > b.bar_end_utc.slice(0, -3) + "59Z" };
    });
    const B = this.sc.baseline[iid];
    return { bars, baseline: { mean: B.mean[to], min: B.min[to], max: B.max[to], used: B.used[to], sessions: B.sessions.slice(-(B.used[to] || 0)), split_factors: B.split_factors } };
  }
}

// ------------------------------------------------------------------ the scripted demo day (same as tradingiq/script.py)
export function demoScript() {
  const o = (kw) => ({ action: "order", tif: "DAY", ...kw });
  return {
    31: [{ action: "approve", alert_key: "TIQ-0001:31" }],
    93: [{ action: "approve", alert_key: "TIQ-0002:93" }],
    100: [o({ instrument_id: "TIQ-0009", side: "BUY", qty: 1500, type: "LMT", limit_offset_bps: 20 })],
    122: [o({ instrument_id: "TIQ-0020", side: "BUY", qty: 200, type: "MKT" })],
    160: [o({ instrument_id: "TIQ-0015", side: "SELL_SHORT", qty: 100, type: "LMT", limit_offset_bps: -50 })],
    161: [o({ instrument_id: "TIQ-0015", side: "SELL_SHORT", qty: 100, type: "LMT", limit_offset_bps: 30 })],
    180: [o({ instrument_id: "TIQ-0001", side: "SELL", qty: 100, type: "STP", limit_offset_bps: -5 })],
    200: [o({ instrument_id: "TIQ-0012", side: "BUY", qty: 100, type: "LMT", limit_offset_bps: 10 })],
    250: [o({ instrument_id: "TIQ-0033", side: "BUY", qty: 100, type: "LMT", limit_offset_bps: -100 })],
    252: [{ action: "replace", order_id: "P-000008", limit_offset_bps: 10 }],
    280: [o({ instrument_id: "TIQ-0020", side: "BUY", qty: 2000, type: "MKT" })],
    300: [o({ instrument_id: "TIQ-0005", side: "BUY", qty: 99999, type: "LMT", limit_offset_bps: 0 })],
    330: [o({ instrument_id: "TIQ-0042", side: "BUY", qty: 500, type: "LMT", limit_offset_bps: -200 })],
    340: [{ action: "kill", on: true }],
    341: [o({ instrument_id: "TIQ-0047", side: "BUY", qty: 100, type: "LMT", limit_offset_bps: 10 })],
    345: [{ action: "kill", on: false }],
    346: [{ action: "dismiss", alert_key: "TIQ-0047:342" }],
  };
}
