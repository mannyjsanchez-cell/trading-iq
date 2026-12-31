// Trading IQ site UI. Everything runs in this browser tab: there is no Trading IQ server.
import { Engine, cal, WORKING, verifyRecords, VERSION, riskCheck } from "./engine.js";
import {journalKey,previousJournalKey,makeJournal,readJournal,restoreJournal,scenarioDigest} from "./journal.js";
import "./install.js";
import {initResearch} from "./research-ui.js";
import {initStudio} from "./studio.js";
import {initTerminal} from "./terminal.js";
import {initPortfolio} from "./portfolio-ui.js";
export const RELEASE="0.7.0"; // site release; the engine and journal contract stays at VERSION
import { PROVIDERS, keys, loadMarket, lastSession, etToday, DataError } from "./data.js";

const $ = (id) => document.getElementById(id);
document.querySelectorAll("form").forEach((f) => f.addEventListener("submit", (e) => e.preventDefault()));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const int = (v) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-US"));
const short = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e3 ? (v / 1e3).toFixed(0) + "k" : Math.round(v) + "");
const et = (m) => cal.label(m);

let E = null;            // engine
let scn = null;          // scenario json
let sel = null, selAlert = null, view = "watch", sub = "blotter";
let timer = null, playing = false, ticketDirty = false, side = "BUY", cursor = null;
const cache = {};
let journalDigest=null, lastCheckpoint="", recoveryBlocked=false;
const optKey="tiq.synthetic.keep.v1";
function storageRead(storage,key){try{return storage.getItem(key)}catch{return null}}
function getSaved(){return storageRead(sessionStorage,journalKey)||storageRead(localStorage,journalKey)}
function getLegacy(){return storageRead(sessionStorage,previousJournalKey)||storageRead(localStorage,previousJournalKey)}
function clearSaved(){try{sessionStorage.removeItem(journalKey);localStorage.removeItem(journalKey);sessionStorage.removeItem(previousJournalKey);localStorage.removeItem(previousJournalKey)}catch{}lastCheckpoint="";recoveryBlocked=false;}
function checkpoint(){
  if(!E||E.signal.custom||scn.source!=="synthetic"||recoveryBlocked)return;
  const state=E.tick+":"+E.inputs.length+":"+E.closed+":"+E.audit.head;
  if(state===lastCheckpoint)return;
  try{const raw=makeJournal(E,scn,journalDigest);sessionStorage.setItem(journalKey,raw);if(storageRead(localStorage,optKey)==="yes")localStorage.setItem(journalKey,raw);else localStorage.removeItem(journalKey);lastCheckpoint=state;$("recoveryStatus").textContent="Synthetic session saved for refresh recovery.";}catch(e){$("recoveryStatus").textContent="Recovery save failed: "+e.message;}
}


// ---------------------------------------------------------------- loading
async function loadSynthetic(name, recovered=null) {
  stop();
  banner("Loading " + (name === "demo" ? "the demo day" : "the blueprint example") + "…");
  if (!cache[name]) {
    const r = await fetch(`data/${name}.json`, { cache: "force-cache" });
    if (!r.ok) throw new Error("could not load data/" + name + ".json");
    cache[name] = await r.json();
  }
  start(cache[name],null,recovered);
  if(recoveryBlocked)banner("Saved session is incompatible or could not be reconciled. Original retained; use Data to export, import a compatible backup, or explicitly reset. Replay locked until resolved.",true);else banner(recovered?"Synthetic session recovered and reconciled.":"");
}
let custom = null;          // { code, name, version } when your own Python signal is active
function start(json, signal = null, recovered=null) {
  stop();
  scn = json; journalDigest=json.source==="synthetic"&&!signal?scenarioDigest(json):null;lastCheckpoint="";
  if(recovered){try{E=restoreJournal(recovered,json);if(readJournal(recovered).version!==VERSION){sessionStorage.setItem(previousJournalKey,recovered);if(storageRead(localStorage,optKey)==="yes")localStorage.setItem(previousJournalKey,recovered);}}catch(e){recoveryBlocked=true;E=new Engine(json);banner("Recovery failed; original journal retained. Use Reset or Import after reviewing it. "+e.message,true);}}else{E=new Engine(json,{user:"you",signal});}
  if(json.source!=="synthetic"||signal) {lastCheckpoint="";$("recoveryStatus").textContent="Real-data and custom-strategy sessions are not persisted; export audit before changing session.";}
  document.querySelector("#evidencePane .legend").classList.toggle("hidden", !!signal);
  $("sigName").textContent = signal ? `your signal: ${signal.name} v${signal.version} (Python)` : "relative cumulative volume";
  if (!recoveryBlocked && custom && !signal && !recovered && json.source==="synthetic") queueMicrotask(() => runCustom(custom.code, true));
  sel = null; selAlert = null; ticketDirty = false; cursor = null;
  const real = json.source === "real";
  $("dataBadge").textContent = real ? "REAL DATA" : "SYNTHETIC";
  $("dataBadge").className = "badge " + (real ? "real" : "synth");
  $("dataBadge").title = real ? `${json.market.provider} · ${json.session_date}` : "All symbols and prices are fictional";
  document.title = `Trading IQ · ${real ? json.market.symbols.join(" ") + " " + json.session_date : json.name === "demo" ? "demo day" : "blueprint example"}`;
  if (json.name === "reference" && !recovered && !recoveryBlocked) E.runToEnd();
  render(true);
}

// ---------------------------------------------------------------- clock / transport
function stop() { playing = false; clearInterval(timer); timer = null; if ($("btnPlay")) $("btnPlay").textContent = "▶ Play"; }
function play() {
  if (!E || E.closed || recoveryBlocked) return;
  playing = true; $("btnPlay").textContent = "❚❚ Pause";
  const sp = Number($("speed").value);
  const per = sp >= 15 ? Math.round(sp / 10) : 1;
  const ms = sp >= 15 ? 100 : 1000 / sp;
  clearInterval(timer);
  timer = setInterval(() => {
    let moved = false;
    for (let i = 0; i < per; i++) { if (!E.step()) break; moved = true; }
    if (!moved || E.closed) stop();
    render();
  }, ms);
}
$("btnPlay").onclick = () => (playing ? stop() : play());
$("btnStep").onclick = () => { if(recoveryBlocked)return;stop(); E?.step(); render(); };
$("btnEnd").onclick = () => { if(recoveryBlocked)return;stop(); E?.runToEnd(); render(); };
$("speed").onchange = () => { if (playing) play(); };
$("btnKill").onclick = () => { if (!E||recoveryBlocked) return; E.submit("kill", { on: !E.kill_switch }); render(true); };

// ---------------------------------------------------------------- views
function show(v) {
  view = v;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  document.querySelectorAll(".view").forEach((s) => s.classList.toggle("on", s.id === "v-" + v));
  if (v === "orders") $("ordBadge").classList.add("hidden");
  render(true);
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => show(b.dataset.v)));
const wide = () => window.matchMedia("(min-width: 1000px)").matches;
const visible = (v) => wide() || view === v;
const openChart=iid=>{pick(iid,null,true);if(wide())$("v-chart").scrollIntoView({block:"start"});};
let toastTimer=null;
function toast(text){$("toast").textContent=text;$("toast").classList.remove("hidden");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.add("hidden"),6000);}
const studio=initStudio({getEngine:()=>E,getScenario:()=>scn,getSelected:()=>sel,label:et,select:openChart,toast});
const planner=initPortfolio({getEngine:()=>E,getScenario:()=>scn,pick:openChart,openData:()=>openData(),toast});
const terminal=initTerminal({getEngine:()=>E,pick:openChart,favs:()=>studio.favs(),planned:planner.has});
const research=initResearch({getEngine:()=>E,getScenario:()=>scn,pick:openChart,views:{...terminal,pf:()=>planner.render()}});
$("openPortfolio").onclick=()=>{if(!wide())show("research");research.select("pf");if(wide())$("v-research").scrollIntoView({block:"start"});};
$("openResearch").onclick=()=>{if(wide()){$("v-research").scrollIntoView({block:"start"});research.render();}else show("research");};

let lastOrders = 0;
function render(force) {
  if (!E) return;
  renderTop();
  if (visible("watch")) renderWatch();
  if (visible("chart")) { if (!sel) sel = E.watchlist()[0]?.instrument_id ?? null; studio.render(); if (studio.mode() === "evidence") drawChart(); renderWhy(); } else studio.check();
  if (visible("ticket")) { prefill(); renderTicket(); }
  if (visible("orders")) renderOrders(force);
  const n = E.oms.orders.size;
  if (n > lastOrders && !visible("orders")) $("ordBadge").classList.remove("hidden");
  lastOrders = n;
  if(visible("research"))research.render();
  checkpoint();
}
function renderTop() {
  const t = E.tick;
  $("clockEt").textContent = t >= 0 ? et(Math.min(t + 1, E.sc.n_minutes)) : "09:30";
  const stale = E.norm.staleIds();
  $("feed").textContent = E.closed ? "session closed" : stale.size ? `feed: ${stale.size} stale` : t < 0 ? "ready" : "feed OK";
  $("feed").className = "feed" + (stale.size ? " bad" : "");
  $("btnKill").classList.toggle("on", E.kill_switch);
  $("btnKill").textContent = E.kill_switch ? "KILL ON" : "KILL";
  $("btnPlay").disabled = $("btnStep").disabled = $("btnEnd").disabled = E.closed||recoveryBlocked;
  $("btnKill").disabled=recoveryBlocked;
  $("progress").firstElementChild.style.width = E.closed ? "100%" : `${Math.max(0, (t + 1) / E.nTicks * 100)}%`;
}

function renderWatch() {
  const al = [...E.alertOrder].reverse().map((k) => E.alerts.get(k));
  $("alertCount").textContent = al.length ? `${al.length}` : "";
  $("alerts").innerHTML = al.length ? al.map((a) => `<button class="alert ${a.late_data ? "late" : ""} ${a.state !== "OPEN" ? "done" : ""} ${a.key === selAlert ? "sel" : ""}" data-key="${esc(a.key)}" data-id="${esc(a.instrument_id)}">
      <b>⚑ ${esc(a.ticker)}</b><span class="r">${fmt(a.ratio, 2)}×</span><small>${esc(a.minute_et)} ET · ${a.late_data ? "late data" : a.state === "OPEN" ? "tap to review" : esc(a.state.toLowerCase().replace(/_/g, " "))}</small></button>`).join("")
    : `<p class="muted small">${E.tick < 0 ? "Press Play. Alerts appear when a symbol's volume runs at 2× its usual pace for the time of day." : "No alerts yet."}</p>`;
  const rows = E.watchlist();
  $("watch").innerHTML = rows.map((r) => {
    const tags = [r.alert ? '<span class="st ALERT">ALERT</span>' : "", r.status !== "OK" ? `<span class="st ${r.status}" title="${esc(r.reason)}">${r.status}</span>` : "",
      r.halted ? '<span class="st HALT">HALT</span>' : "", r.late ? '<span class="st LATE">LATE</span>' : "", r.rule201 ? '<span class="st R201">201</span>' : ""].join("");
    const ch = r.last && r.prior_close ? (r.last / r.prior_close - 1) * 100 : null;
    return `<button class="wrow ${r.instrument_id === sel ? "sel" : ""}" data-id="${esc(r.instrument_id)}" data-key="${esc(r.alert_key || "")}">
      <span class="rk">${r.rank ?? ""}</span><span class="tk">${esc(r.ticker)}${tags}<small>${esc(r.name !== r.ticker ? r.name : "")}</small></span>
      <span class="ratio ${!E.signal.custom && r.score >= 2 ? "hot" : ""}">${r.score !== null ? fmt(r.score, 2) + (E.signal.custom ? "" : "×") : "—"}</span>
      <span class="px">${r.last ? fmt(r.last) : "—"}<br><span class="${ch >= 0 ? "pos" : "neg"}">${ch === null ? "" : (ch >= 0 ? "+" : "") + ch.toFixed(2) + "%"}</span></span></button>`;
  }).join("");
}
$("alerts").addEventListener("click", (e) => { const b = e.target.closest(".alert"); if (b) pick(b.dataset.id, b.dataset.key, true); });
$("watch").addEventListener("click", (e) => { const b = e.target.closest(".wrow"); if (b) pick(b.dataset.id, null, true); });
function pick(iid, key, go) {
  if (iid !== sel) cursor = null;
  sel = iid; selAlert = key || null; ticketDirty = false;
  if (go && !wide()) show("chart"); else render(true);
}

// ---------------------------------------------------------------- why
const curAlert = () => (selAlert ? E.alerts.get(selAlert) : null);
function renderWhy() {
  if (!sel) { $("why").innerHTML = '<p class="muted">Pick a symbol on the Watch tab, or tap an alert.</p>'; return; }
  const a = curAlert(), out = E.latest[sel], ex = a ? a.explanation : out?.explanation;
  const tk = E.tickers[sel];
  if (!ex) { $("why").innerHTML = `<p class="muted">${esc(tk)} has no evaluated bars yet. Press Play.</p>`; return; }
  const m = a ? a.minute : out.minute_index, status = a ? "OK" : out.status;
  const n = (v, d) => `<button class="num" data-m="${m}">${d === 0 ? int(v) : fmt(v, d)}</button>`;
  let calc;
  const builtin = !E.signal.custom;
  if (status === "OK" && builtin) calc = `<div class="calc">${n(ex.numerator, 0)} ÷ ${n(ex.denominator, 0)} = <b>${fmt(ex.ratio, 4)}×</b><small>today's volume so far ÷ the usual volume by this time of day (threshold ${fmt(ex.threshold, 1)}×, previous minute ${fmt(ex.prev_ratio, 4)})</small></div>`;
  else if (status === "OK") calc = `<div class="calc">score <b>${fmt(a ? a.ratio : out.score, 4)}</b><small>${esc(ex.formula || "")}</small></div>`;
  else { const row = E.watchlist().find((r) => r.instrument_id === sel); calc = `<div class="calc"><span class="st ${status}">${status}</span><small>${esc(row?.reason || "")}</small></div>`; }
  const head = a ? `<b>⚑ Alert on ${esc(a.ticker)}</b> at bar end ${esc(a.minute_et)} ET` : `<b>${esc(tk)}</b> latest bar, ending ${esc(ex.minute_et || "—")} ET`;
  const digest = a ? a.inputs_digest : out.inputs_digest;
  if (!builtin) {
    const skip = new Set(["source_bars"]);
    const rows = Object.entries(ex).filter(([k]) => !skip.has(k)).map(([k, v]) => `<div>${esc(k)}</div><div>${typeof v === "number" ? fmt(v, Math.abs(v) >= 1000 ? 0 : 4) : esc(typeof v === "object" ? JSON.stringify(v) : v)}</div>`).join("");
    $("why").innerHTML = `<div>${head}</div>${calc}<div class="kv"><div>Signal</div><div>${esc(E.signal.name)} v${esc(E.signal.version)} <span class="sigchip">your Python</span></div>
      <div>Source bars</div><div><button class="num" data-m="${m}">minutes 0–${m} (${et(0)}–${et(m + 1)} ET)</button></div>
      <div>Inputs digest</div><div class="mono">${esc(String(digest || "").slice(0, 24))}</div>
      ${a && a.suggested_order ? `<div>Suggested</div><div>${esc(a.suggested_order.side)} ${a.suggested_order.qty} ${esc(a.suggested_order.order_type)} ${fmt(a.suggested_order.limit_price ?? a.suggested_order.stop_price)} <button class="num" data-ticket="1">open ticket</button></div>` : ""}
      ${a && !a.prefill_allowed ? `<div>One-click order</div><div class="neg">disabled${a.late_data ? ": late data" : ""}</div>` : ""}</div>
      <h3 style="font-size:13px;margin:10px 0 4px">Explanation from your signal</h3><div class="kvx">${rows || "<div>—</div><div>(empty)</div>"}</div>`;
    return;
  }
  $("why").innerHTML = `<div>${head}</div>${calc}<div class="kv">
    <div>Baseline</div><div>${ex.sessions_used ?? "—"} of ${ex.sessions_required ?? 20} prior sessions${ex.baseline_sessions?.length ? ` (${esc(ex.baseline_sessions[0])} to ${esc(ex.baseline_sessions[ex.baseline_sessions.length - 1])})` : ""}</div>
    <div>Split adjusted</div><div>${ex.split_adjusted ? "yes, factors " + esc(ex.split_factors.join(", ")) : scn.source === "real" ? "by the provider" : "none needed"}</div>
    <div>Source bars</div><div><button class="num" data-m="${m}">minutes 0–${m} (${et(0)}–${et(m + 1)} ET)</button></div>
    <div>Signal</div><div>rel_cum_volume v${esc(E.signal.version)}</div>
    <div>Inputs digest</div><div class="mono">${esc((digest || "").slice(0, 16))}…</div>
    ${ex.late_data ? `<div>Late data</div><div class="neg">yes: ${esc(ex.prefill_disabled_reason || "one-click order disabled")}</div>` : ""}
    ${ex.halted ? '<div>Halted</div><div class="neg">yes</div>' : ""}
    ${a && a.suggested_order ? `<div>Suggested</div><div>${esc(a.suggested_order.side)} ${a.suggested_order.qty} limit ${fmt(a.suggested_order.limit_price)} <button class="num" data-ticket="1">open ticket</button></div>` : ""}
  </div>`;
}
$("why").addEventListener("click", (e) => {
  const b = e.target.closest(".num"); if (!b) return;
  if (b.dataset.ticket) { if (wide()) $("tQty").focus(); else show("ticket"); return; }
  sourceBars(sel, Number(b.dataset.m));
});
function sourceBars(iid, m) {
  const d = E.sourceBars(iid, m), B = d.baseline;
  $("modalBody").innerHTML = `<h3>${esc(E.tickers[iid])} source bars, minutes 0 to ${m}</h3>
   <p class="muted small">Baseline at minute ${m}: mean ${int(B.mean)} (range ${int(B.min)} to ${int(B.max)}) over ${B.used} sessions${B.split_factors.length ? ", split factors " + B.split_factors.join(", ") : ""}.</p>
   <div class="tablewrap"><table><thead><tr><th>Min</th><th>Start ET</th><th class="r">Volume</th><th class="r">Cum</th><th class="r">Seq</th><th>Received (UTC)</th><th>Source</th></tr></thead><tbody>
   ${d.bars.slice().reverse().map((b) => `<tr><td>${b.minute}</td><td>${b.et}</td><td class="r">${int(b.volume)}</td><td class="r">${int(b.cum)}</td><td class="r">${b.seq}</td><td class="${b.late ? "neg" : ""}">${esc(b.received_at_utc.slice(11, 19))}${b.late ? " late" : ""}</td><td>${esc(b.source)}</td></tr>`).join("")}
   </tbody></table></div>`;
  openSheet("modal");
}

// ---------------------------------------------------------------- chart (canvas, touch + mouse)
const cv = $("chart");
let chartN = 60, chartL = 46, chartR = 8;
function drawChart() {
  const ctx = cv.getContext("2d"), dpr = window.devicePixelRatio || 1;
  const Wd = cv.clientWidth, H = cv.clientHeight;
  if (!Wd || !H) return;
  cv.width = Wd * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, Wd, H);
  if (!sel) { const r = E.watchlist()[0]; if (r) sel = r.instrument_id; else return; }
  const I = E.instrument(sel), a = curAlert() || I.alert;
  $("chartTitle").textContent = `${I.ticker} · 1 min`;
  $("chartSub").textContent = `${I.name !== I.ticker ? I.name + " · " : ""}prior close ${fmt(I.prior_close)}${I.halt_window ? ` · halt ${et(I.halt_window[0])}–${et(I.halt_window[1] + 1)}` : ""}`;
  const full = E.sc.n_minutes, lastM = I.bars.length ? I.bars[I.bars.length - 1].m : 0;
  const N = (chartN = full <= 60 ? full : Math.min(full, Math.max(60, Math.ceil((lastM + 20) / 30) * 30)));
  const L = chartL, R = chartR, T = 8, gap = 22, base = H - 18;
  const hP = (base - T - gap) * 0.56, hV = base - T - gap - hP, yV0 = T + hP + gap;
  const x = (m) => L + (Wd - L - R) * (m + 0.5) / N, bw = Math.max(1, (Wd - L - R) / N * 0.7);
  ctx.font = "11px system-ui"; ctx.lineWidth = 1;
  const step = N > 180 ? 60 : N > 60 ? 30 : N > 10 ? 10 : 1;
  for (let m = 0; m <= N; m += step) { const xx = L + (Wd - L - R) * m / N; ctx.strokeStyle = "#1e2835"; ctx.beginPath(); ctx.moveTo(xx, T); ctx.lineTo(xx, base); ctx.stroke(); ctx.fillStyle = "#8392a6"; ctx.fillText(et(m), Math.min(xx - 14, Wd - 30), H - 4); }
  const bars = I.bars;
  if (!bars.length) { ctx.fillStyle = "#8392a6"; ctx.fillText("waiting for bars… press Play", L + 8, T + 20); return; }
  let lo = Infinity, hi = -Infinity; for (const b of bars) { lo = Math.min(lo, b.l); hi = Math.max(hi, b.h); }
  if (I.prior_close) { lo = Math.min(lo, I.prior_close * 0.997); hi = Math.max(hi, I.prior_close * 1.003); }
  const pad = (hi - lo) * 0.08 || 0.1; lo -= pad; hi += pad;
  const yP = (p) => T + hP * (1 - (p - lo) / (hi - lo));
  ctx.fillStyle = "#8392a6";
  for (let i = 0; i <= 3; i++) { const p = lo + (hi - lo) * i / 3; ctx.strokeStyle = "#1e2835"; ctx.beginPath(); ctx.moveTo(L, yP(p)); ctx.lineTo(Wd - R, yP(p)); ctx.stroke(); ctx.fillText(p >= 1000 ? p.toFixed(0) : p.toFixed(2), 2, yP(p) + 4); }
  if (I.prior_close) {
    ctx.setLineDash([4, 4]); ctx.strokeStyle = "#5b6b80"; ctx.beginPath(); ctx.moveTo(L, yP(I.prior_close)); ctx.lineTo(Wd - R, yP(I.prior_close)); ctx.stroke(); ctx.setLineDash([]);
    if (I.rule201) { const p = I.prior_close * 0.9; ctx.strokeStyle = "#b18cff"; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(L, yP(p)); ctx.lineTo(Wd - R, yP(p)); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = "#b18cff"; ctx.fillText("Rule 201: −10%", L + 4, yP(p) - 3); }
  }
  for (const b of bars) {
    ctx.strokeStyle = ctx.fillStyle = b.src === "halt-fill" ? "#5f6d80" : b.c >= b.o ? "#3ecf8e" : "#ff6b6b";
    ctx.beginPath(); ctx.moveTo(x(b.m), yP(b.h)); ctx.lineTo(x(b.m), yP(b.l)); ctx.stroke();
    const y1 = yP(Math.max(b.o, b.c)), y2 = yP(Math.min(b.o, b.c)); ctx.fillRect(x(b.m) - bw / 2, y1, bw, Math.max(1, y2 - y1));
  }
  if (E.signal.custom) { drawScore(ctx, I, a, x, yV0, hV, L, Wd, R); return; }
  const ser = I.series.filter((r) => r[2] !== null);
  let vmax = 1; for (const r of ser) vmax = Math.max(vmax, r[2], r[3] || 0); for (const b of I.band) vmax = Math.max(vmax, b[2]); vmax *= 1.08;
  const yV = (v) => yV0 + hV * (1 - v / vmax);
  ctx.fillStyle = "#8392a6";
  for (let i = 0; i <= 2; i++) { const v = vmax * i / 2; ctx.strokeStyle = "#1e2835"; ctx.beginPath(); ctx.moveTo(L, yV(v)); ctx.lineTo(Wd - R, yV(v)); ctx.stroke(); ctx.fillText(short(v), 2, yV(v) + 4); }
  if (I.band.length) {
    ctx.fillStyle = "rgba(242,184,75,0.16)"; ctx.beginPath();
    I.band.forEach((b, i) => (i ? ctx.lineTo(x(b[0]), yV(b[2])) : ctx.moveTo(x(b[0]), yV(b[2]))));
    for (let i = I.band.length - 1; i >= 0; i--) ctx.lineTo(x(I.band[i][0]), yV(I.band[i][1]));
    ctx.closePath(); ctx.fill();
  }
  const line = (k, c, w) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); let s = false; for (const r of ser) { if (r[k] == null) continue; s ? ctx.lineTo(x(r[0]), yV(r[k])) : ctx.moveTo(x(r[0]), yV(r[k])); s = true; } ctx.stroke(); ctx.lineWidth = 1; };
  line(3, "#f2b84b", 1.5); line(2, "#4cc2ff", 2);
  ctx.fillStyle = "#aeb9c8"; ctx.fillText("cumulative volume: today vs usual", L + 4, yV0 - 6);
  if (a && a.instrument_id === sel) {
    ctx.strokeStyle = "#ff6b6b"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(a.minute), T); ctx.lineTo(x(a.minute), base); ctx.stroke(); ctx.lineWidth = 1;
    ctx.fillStyle = "#ff6b6b"; ctx.fillText(`⚑ ${fmt(a.ratio, 2)}× ${a.minute_et}`, Math.min(x(a.minute) + 4, Wd - 96), T + 12);
  }
  if (cursor !== null) {
    ctx.strokeStyle = "#c9d4e3"; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(x(cursor), T); ctx.lineTo(x(cursor), base); ctx.stroke(); ctx.setLineDash([]);
    const b = bars.find((q) => q.m === cursor), r = I.series.find((q) => q[0] === cursor);
    const l1 = `${et(cursor)} ET ${b ? `C ${fmt(b.c)} V ${short(b.v)}` : "no bar"}`, l2 = r ? `cum ${short(r[2])} / usual ${r[3] ? short(r[3]) : "—"} = ${r[1] != null ? fmt(r[1], 2) + "×" : "—"}` : "";
    ctx.font = "12px system-ui";
    const tw = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 12, tx = Math.min(Math.max(L, x(cursor) - tw / 2), Wd - R - tw);
    ctx.fillStyle = "rgba(13,17,23,.92)"; ctx.fillRect(tx, T, tw, l2 ? 34 : 18); ctx.fillStyle = "#d7dee8"; ctx.fillText(l1, tx + 6, T + 13); if (l2) ctx.fillText(l2, tx + 6, T + 29);
  }
}
function drawScore(ctx, I, a, x, y0, h, L, Wd, R) {
  const ser = I.series.filter((r) => r[1] !== null && Number.isFinite(r[1]));
  let lo = 0, hi = 1; for (const r of ser) { lo = Math.min(lo, r[1]); hi = Math.max(hi, r[1]); }
  const th = a && a.explanation && typeof a.explanation.threshold === "number" ? a.explanation.threshold : null;
  if (th !== null) hi = Math.max(hi, th);
  const pad = (hi - lo) * 0.08 || 0.1; lo -= pad; hi += pad;
  const y = (v) => y0 + h * (1 - (v - lo) / (hi - lo));
  ctx.fillStyle = "#8392a6";
  for (let i = 0; i <= 2; i++) { const v = lo + (hi - lo) * i / 2; ctx.strokeStyle = "#1e2835"; ctx.beginPath(); ctx.moveTo(L, y(v)); ctx.lineTo(Wd - R, y(v)); ctx.stroke(); ctx.fillText(v.toFixed(2), 2, y(v) + 4); }
  if (th !== null) { ctx.strokeStyle = "#f2b84b"; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(L, y(th)); ctx.lineTo(Wd - R, y(th)); ctx.stroke(); ctx.setLineDash([]); }
  ctx.strokeStyle = "#b18cff"; ctx.lineWidth = 2; ctx.beginPath(); let st = false;
  for (const r of ser) { st ? ctx.lineTo(x(r[0]), y(r[1])) : ctx.moveTo(x(r[0]), y(r[1])); st = true; } ctx.stroke(); ctx.lineWidth = 1;
  ctx.fillStyle = "#aeb9c8"; ctx.fillText(`your signal's score${th !== null ? " (gold: threshold)" : ""}`, L + 4, y0 - 6);
  if (a && a.instrument_id === sel) { ctx.strokeStyle = "#ff6b6b"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(a.minute), 8); ctx.lineTo(x(a.minute), y0 + h); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = "#ff6b6b"; ctx.fillText(`⚑ ${a.minute_et}`, Math.min(x(a.minute) + 4, Wd - 60), 20); }
}
function cursorFrom(ev) {
  const r = cv.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
  const m = Math.floor((px - chartL) / (r.width - chartL - chartR) * chartN);
  cursor = m >= 0 && m < chartN ? m : null; drawChart();
}
cv.addEventListener("pointerdown", cursorFrom);
cv.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" || e.buttons) cursorFrom(e); });
cv.addEventListener("dblclick", () => { if (cursor !== null) sourceBars(sel, cursor); });
window.addEventListener("resize", () => { if (E) { render(true); if (visible("research")) research.render(true); } });

// ---------------------------------------------------------------- ticket
function prefill() {
  if (ticketDirty) return;
  const rows = E.watchlist().slice().sort((p, q) => (p.ticker < q.ticker ? -1 : 1));
  if (!sel && rows.length) sel = E.watchlist()[0].instrument_id;
  $("tSym").innerHTML = rows.map((r) => `<option value="${esc(r.instrument_id)}">${esc(r.ticker)}</option>`).join("");
  $("tSym").value = sel;
  const a = curAlert();
  if (a && a.suggested_order && a.state === "OPEN") { setSide(a.suggested_order.side); $("tQty").value = a.suggested_order.qty; $("tType").value = a.suggested_order.order_type; $("tPx").value = a.suggested_order.limit_price ?? a.suggested_order.stop_price ?? ""; }
  else { setSide("BUY"); $("tQty").value = 100; $("tType").value = "LMT"; const l = E.lastPrices()[sel]; $("tPx").value = l ? l.toFixed(2) : ""; }
}
function setSide(s) { side = s; document.querySelectorAll("#tSide button").forEach((b) => b.classList.toggle("on", b.dataset.v === s)); }
document.querySelectorAll("#tSide button").forEach((b) => (b.onclick = () => { setSide(b.dataset.v); ticketDirty = true; renderTicket(); }));
function renderTicket() {
  const iid = $("tSym").value, a = curAlert(), L = E.limits;
  const mv = iid ? E.marketView(iid) : {}, q = iid ? E.quote(iid, E.tick) : null, type = $("tType").value;
  $("tPxLabel").textContent = type === "STP" ? "Stop price" : "Limit price";
  $("tPxWrap").classList.toggle("hidden", type === "MKT");
  $("tQuote").innerHTML = q && E.tick >= 0 ? `bid ${fmt(q.bid)} × ${int(q.bid_size)} · ask ${q.ask_size ? fmt(q.ask) + " × " + int(q.ask_size) : "<span class='neg'>none</span>"} · last ${fmt(mv.last)} · position ${int(mv.position)}` : "No quote yet: press Play.";
  const qty = Number($("tQty").value), px = Number($("tPx").value) || mv.last || 0;
  const checks = [["size", Number.isInteger(qty) && qty > 0 && qty <= L.max_order_qty], ["notional", qty * px <= L.max_order_notional],
    ["price band", type === "MKT" || !mv.last || Math.abs(px - mv.last) / mv.last * 100 <= L.price_band_pct],
    ["not halted", !mv.halted], ["data fresh", !mv.stale], ["kill switch off", !E.kill_switch]];
  checks.push(["market current", !!mv.ready],["cash / risk", !E.check({instrument_id:iid,side,qty,type,limit_price:type==="LMT"?Number($("tPx").value):null,stop_price:type==="STP"?Number($("tPx").value):null,tif:"DAY"}).some(x=>["INSUFFICIENT_BUYING_POWER","EXPOSURE_LIMIT","DAILY_NOTIONAL_LIMIT"].includes(x))]);
  if (side === "SELL") checks.push(["have position", qty <= (mv.position || 0)]);
  if (side === "SELL_SHORT" && mv.rule201) checks.push(["Rule 201", type === "LMT" && q && px > q.bid]);
  const blocked = a && a.instrument_id === iid && !a.prefill_allowed;
  if (blocked) checks.push(["late data: one-click disabled", false]);
  $("tChecks").innerHTML = checks.map(([n, ok]) => `<span class="check ${ok ? "" : "fail"}">${ok ? "✓" : "✗"} ${esc(n)}</span>`).join("");
  const alertMode = a && a.state === "OPEN" && a.instrument_id === iid;
  $("tApprove").textContent = alertMode ? "Approve paper order from alert" : "Approve paper order";
  $("tApprove").disabled = recoveryBlocked || !!blocked || E.closed || E.tick < 0;
  $("tDismiss").classList.toggle("hidden", !alertMode);
}
["tQty", "tType", "tPx"].forEach((id) => $(id).addEventListener("input", () => { ticketDirty = true; renderTicket(); }));
$("tSym").addEventListener("change", () => { sel = $("tSym").value; selAlert = null; ticketDirty = false; prefill(); ticketDirty = true; render(); });
$("tApprove").onclick = () => {
  if(recoveryBlocked)return;
  const a = curAlert(), iid = $("tSym").value, type = $("tType").value, qty = Number($("tQty").value), px = $("tPx").value ? Number($("tPx").value) : null;
  const r = a && a.state === "OPEN" && a.instrument_id === iid
    ? E.submit("approve", { alert_key: a.key, edits: { qty, side, type, limit_price: type === "LMT" ? px : null, stop_price: type === "STP" ? px : null } })
    : E.submit("order", { instrument_id: iid, side, qty, type, limit_price: type === "LMT" ? px : null, stop_price: type === "STP" ? px : null, tif: "DAY" });
  const o = r.order;
  $("tResult").className = "result " + (r.ok ? "ok" : "bad");
  $("tResult").textContent = r.ok ? `${o.id} ${o.status}${o.filled ? ` · filled ${o.filled} @ ${fmt(o.avg_px, 4)}` : ""}` : `Blocked: ${(r.reasons || [r.error]).join(", ")}`;
  ticketDirty = true; render(true);
};
$("tDismiss").onclick = () => { const a = curAlert(); if (a) { E.submit("dismiss", { alert_key: a.key, note: "dismissed on the site" }); $("tResult").className = "result"; $("tResult").textContent = "Alert dismissed (logged)."; render(true); } };

// ---------------------------------------------------------------- orders, positions, audit, about
document.querySelectorAll("#subtabs button").forEach((b) => (b.onclick = () => {
  sub = b.dataset.sub; document.querySelectorAll("#subtabs button").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll(".sub").forEach((x) => x.classList.toggle("hidden", x.id !== "sub-" + sub)); renderOrders(true);
}));
let lastAudit = -1;
function renderOrders(force) {
  if (sub === "blotter") {
    const os = [...E.oms.orders.values()].reverse();
    $("sub-blotter").innerHTML = os.length ? os.map((o) => `<div class="card"><div class="h"><b>${esc(o.ticker || "?")}</b><span>${esc(o.side)} ${int(o.qty)} ${esc(o.type)}${o.limit_price ?? o.stop_price ? " @ " + fmt(o.limit_price ?? o.stop_price) : ""}</span><span class="spacer"></span><span class="sts ${o.status}">${o.status}</span></div>
      <div class="meta">${o.id} · ${et(o.created_tick + 1)} ET · ${esc(o.source)}${o.replaces ? " · replaces " + esc(o.replaces) : ""}${o.filled ? ` · filled ${int(o.filled)} @ ${fmt(o.avg_px, 4)} · fees ${fmt(o.fills.reduce((s, f) => s + f.commission + f.reg_fee, 0))}` : ""}${o.reason ? ` · <span class="neg">${esc(o.reason)}</span>` : ""}</div>
      ${WORKING.includes(o.status) ? `<div class="acts"><button data-cancel="${o.id}">Cancel</button>${o.type === "LMT" ? `<input data-rpx="${o.id}" type="number" inputmode="decimal" step="0.01" placeholder="new limit"><button data-replace="${o.id}">Replace</button>` : ""}</div>` : ""}</div>`).join("")
      : '<p class="muted">No paper orders yet. Approve an alert or use the ticket.</p>';
  } else if (sub === "positions") {
    const ps = E.positions(), tot = ps.reduce((s, p) => s + p.unrealized + p.realized - p.fees, 0);
    const ac=E.account();
    $("sub-positions").innerHTML = `<p><b>Cash ${fmt(ac.cash)} · Equity ${fmt(ac.equity)}</b><br>Buying power ${fmt(ac.buying_power)} · Reserved ${fmt(ac.reserved)} · Gross exposure ${fmt(ac.gross_exposure)}</p>` + (ps.length ? `<div class="tablewrap"><table><thead><tr><th>Symbol</th><th class="r">Qty</th><th class="r">Avg</th><th class="r">Last</th><th class="r">Unreal.</th><th class="r">Real.</th><th class="r">Fees</th></tr></thead><tbody>
      ${ps.map((p) => `<tr><td>${esc(p.ticker)}</td><td class="r">${int(p.qty)}</td><td class="r">${fmt(p.avg_cost)}</td><td class="r">${fmt(p.last)}</td><td class="r ${p.unrealized >= 0 ? "pos" : "neg"}">${fmt(p.unrealized)}</td><td class="r">${fmt(p.realized)}</td><td class="r">${fmt(p.fees)}</td></tr>`).join("")}
      </tbody></table></div><p><b>Net paper P&amp;L after fees: <span class="${tot >= 0 ? "pos" : "neg"}">${fmt(tot)}</span></b></p>` : '<p class="muted">No positions.</p>');
  } else if (sub === "audit" && (force || E.audit.records.length !== lastAudit)) {
    lastAudit = E.audit.records.length;
    $("auditHead").textContent = `${lastAudit} records · head ${E.audit.head.slice(0, 12)}…`;
    const feedT = new Set(["DUPLICATE_DROPPED", "CORRECTION", "LATE_BAR", "STALE", "STALE_CLEARED", "HALT", "RULE_201_TRIGGERED", "SIGNAL_ERROR", "SIGNAL_DISABLED", "DATA_REJECTED"]);
    const only = $("auditFeed").checked;
    const recs = E.audit.records.filter((r) => r.type !== "TICK" && (!only || feedT.has(r.type))).slice(-300).reverse();
    $("auditList").innerHTML = recs.map((r) => `<div class="log"><span class="t">${r.tick >= 0 ? et(r.tick + 1) : "start"}</span><span class="ty">${esc(r.type)}</span>${esc(summarize(r))} <span class="hs">${r.hash.slice(0, 8)}</span></div>`).join("");
  } else if (sub === "about") renderAbout();
}
$("auditFeed").onchange = () => renderOrders(true);
function summarize(r) {
  const p = r.payload, tk = (id) => E.tickers[id] || id;
  switch (r.type) {
    case "SIGNAL_ALERT": return `${p.ticker} ${p.ratio}× at ${p.minute_et} ET${p.late_data ? " (late data, one-click disabled)" : ""}`;
    case "INPUT": return `${p.user}: ${p.action} ${p.alert_key ? tk(p.alert_key.split(":")[0]) : p.order_id || (p.instrument_id ? tk(p.instrument_id) : "")} ${p.side || ""} ${p.qty || ""} ${p.type || ""} ${p.limit_price || p.stop_price || ""}${p.action === "kill" ? (p.on ? " on" : " off") : ""}`;
    case "ORDER_NEW": case "RISK_REJECT": return `${p.id} ${p.side} ${p.qty} ${p.ticker} ${p.type} ${p.limit_price ?? p.stop_price ?? ""} ${p.reason || ""}`;
    case "FILL": case "PARTIAL_FILL": return `${p.order_id} ${p.side} ${p.qty} @ ${p.price} (touch ${p.touch}, shown ${p.displayed_size}, comm ${p.commission})`;
    case "RUN_START": return `${p.scenario} · ${p.session_date} · ${p.signal} v${p.signal_version} · paper`;
    case "SESSION_END": return `${p.summary.alerts.length} alerts, ${p.summary.orders} orders, ${p.summary.fills} fills`;
    default: return Object.entries(p).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : k === "instrument_id" ? tk(v) : v}`).join(" ");
  }
}
$("btnVerify").onclick = () => { const v = verifyRecords(E.audit.records); $("auditHead").textContent = v.ok ? `✓ chain intact · ${v.records} records` : `✗ chain broken at record ${v.broken_at}`; };
$("btnDownload").onclick = () => {
  const blob = new Blob([E.audit.jsonl()], { type: "application/x-ndjson" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `trading-iq-audit-${E.sc.name}-${E.sc.session_date}.jsonl`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
function renderAbout() {
  const real = scn.source === "real", L = E.limits, S = E.sim;
  $("sub-about").innerHTML = `<h3>What this is</h3><ul class="tight">
    <li><b>Paper trading only.</b> No broker connection exists in this site. Orders are simulated.</li>
    ${real ? `<li><b>Your real data, for your use only.</b> Downloaded in this tab with your own ${esc(scn.market.provider)} key (${esc(scn.market.route)}); it is not stored and is gone when you close the tab. Data licences usually forbid sharing it, so don't publish screenshots of it.</li>`
      : "<li><b>Synthetic data.</b> Every symbol and price is fictional and generated from a seed: same seed, same day.</li>"}
    <li><b>Not investment advice.</b> The signal is an example for learning and testing your own ideas.</li></ul>
    <h3>This replay</h3><ul class="tight">${(scn.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}
    <li>Session ${esc(scn.session_date)}, ${scn.n_minutes} minutes. Calendar ${esc(scn.calendar_version || cal.version)} (${scn.calendar_verified ? "published calendar" : "synthetic fixture calendar"}).</li>
    <li>Risk limits: max ${int(L.max_order_qty)} shares, $${int(L.max_order_notional)} per order, $${int(L.daily_notional_limit)} per day, price band ±${L.price_band_pct}%.</li>
    <li>Fill model: far touch + ${S.slippage_bps} bp, capped at displayed size; $${S.commission_per_share}/share (min $${S.min_commission}).</li></ul>
    <h3>Signal</h3><p class="small">Relative cumulative volume: today's volume so far ÷ the average volume by the same minute over the last 20 trading days. An alert fires once per symbol per day when it first crosses 2×. Symbols with fewer than 20 days of history show WARMUP; a missing bar pauses the symbol (STALE); late data shows the alert but disables the one-click order.</p>
    <h3>Privacy</h3><p class="small">No accounts, cookies, analytics or server. Keys stay in this tab unless you tick "remember", which saves them in this browser's local storage; "Forget saved keys" removes them.</p>
    <p class="small muted">Trading IQ ${esc(RELEASE)} (engine ${esc(VERSION)}) · MIT licence.</p>`;
}
$("sub-blotter").addEventListener("click", (e) => {
  const c = e.target.dataset.cancel, rp = e.target.dataset.replace;
  if (c) E.submit("cancel", { order_id: c });
  if (rp) { const v = document.querySelector(`input[data-rpx="${rp}"]`).value; const result=E.submit("replace", { order_id: rp, limit_price: v ? Number(v) : null }); if(!result.ok)banner("Replace rejected; original retained: "+(result.reasons||[result.error]).join(", "),true); }
  if (c || rp) render(true);
});

// ---------------------------------------------------------------- modals, data dialog
// sheets: Back button, ✕, tapping outside, Escape and the phone's back gesture all close them
let pendingBack = false, queuedSheet = null;     // a sheet opened while a history.back() is still in flight
function openSheet(id, replace = false) {
  const m = $(id); if (!m.classList.contains("hidden")) return;
  m.classList.remove("hidden"); document.body.classList.add("sheet-open");
  if (pendingBack) { queuedSheet = id; } else {
    try { replace && history.state?.tiqSheet ? history.replaceState({ tiqSheet: id }, "") : history.pushState({ tiqSheet: id }, ""); } catch { /* */ }
  }
  m.querySelector(".box").scrollTop = 0;
}
function hideSheet(id) { $(id).classList.add("hidden"); if (!document.querySelector(".modal:not(.hidden)")) document.body.classList.remove("sheet-open"); }
function closeSheet(id) {
  if ($(id).classList.contains("hidden")) return;
  hideSheet(id);
  if (id === "welcome") localStorage.setItem("tiq.seen", "1");
  if (history.state?.tiqSheet === id && !pendingBack) { pendingBack = true; history.back(); }
}
window.addEventListener("popstate", () => {
  if (pendingBack) {
    pendingBack = false;
    if (queuedSheet) { const q = queuedSheet; queuedSheet = null; if (!$(q).classList.contains("hidden")) try { history.pushState({ tiqSheet: q }, ""); } catch { /* */ } }
    return;
  }
  document.querySelectorAll(".modal:not(.hidden)").forEach((m) => { if (history.state?.tiqSheet !== m.id) { hideSheet(m.id); if (m.id === "welcome") localStorage.setItem("tiq.seen", "1"); } }); });
document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) closeSheet(m.id); }));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { document.querySelectorAll(".modal:not(.hidden)").forEach((m) => closeSheet(m.id)); return; }
  if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
  if (document.activeElement.closest("button, summary, #studio, .modal")) return; // let focused controls keep their own keys
  if (e.key === " ") { e.preventDefault(); $("btnPlay").click(); }
  if (e.key === "ArrowRight") { e.preventDefault(); $("btnStep").click(); }
});
function banner(t, err) { $("banner").textContent = t; $("banner").className = "banner" + (err ? " err" : "") + (t ? "" : " hidden"); }

const RELAY = "tiq.relay.v1";
function openData() {
  $("exportLegacySession").classList.toggle("hidden",!getLegacy());
  $("exportSession").textContent=recoveryBlocked?"Export retained original journal":"Export session";
  $("dLoad").disabled=$("openSignal").disabled=$("keepSession").disabled=recoveryBlocked;
  document.querySelectorAll(".choice[data-scn]").forEach(b=>b.disabled=recoveryBlocked);
  if(recoveryBlocked)$("recoveryStatus").textContent="Original journal retained; replay locked until import or reset.";
  $("dProvider").innerHTML = Object.entries(PROVIDERS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
  $("dProvider").value = localStorage.getItem("tiq.provider") || "alpaca";
  $("dDate").value = $("dDate").value || lastSession(etToday() > new Date().toISOString().slice(0, 10) ? etToday() : etToday());
  $("dDate").max = etToday();
  $("dRelay").value = localStorage.getItem(RELAY) || "";
  renderKeyFields(); $("dMsg").textContent = "";
  openSheet("dataModal");
}
function renderKeyFields() {
  const p = $("dProvider").value, P = PROVIDERS[p], k = keys.get(p) || {};
  $("dNote").textContent = P.note;
  $("dKeys").innerHTML = P.fields.map(([f, label]) => `<label>${esc(label)}<input data-f="${f}" type="password" autocomplete="off" spellcheck="false" value="${esc(k[f] || "")}"></label>`).join("");
  $("dRemember").checked = keys.remembered(p);
  $("dFeedWrap").classList.toggle("hidden", p !== "alpaca");
}
$("dProvider").onchange = () => { localStorage.setItem("tiq.provider", $("dProvider").value); renderKeyFields(); };
$("btnData").onclick = openData; $("dataBadge").onclick = openData;
document.querySelectorAll(".choice[data-scn]").forEach((b) => (b.onclick = async () => { closeSheet("dataModal"); await loadSynthetic(b.dataset.scn).catch((e) => banner(e.message, true)); }));
$("dForget").onclick = () => { keys.forgetAll(); renderKeyFields(); $("dMsg").className = "result ok"; $("dMsg").textContent = "Saved keys removed from this browser."; };
let abort = null;
$("dLoad").onclick = async () => {
  if (abort) { abort.abort(); return; }
  const p = $("dProvider").value, k = {};
  document.querySelectorAll("#dKeys input").forEach((i) => (k[i.dataset.f] = i.value.trim()));
  keys.set(p, k, $("dRemember").checked);
  const relayUrl = $("dRelay").value.trim();
  if (relayUrl && !/^https:\/\/[a-z0-9.-]+\.workers\.dev(\/.*)?$/i.test(relayUrl)) { $("dMsg").className = "result bad"; $("dMsg").textContent = "Relay URL must be an https://….workers.dev address (your own Cloudflare Worker)."; return; }
  relayUrl ? localStorage.setItem(RELAY, relayUrl) : localStorage.removeItem(RELAY);
  abort = new AbortController(); $("dLoad").textContent = "Cancel download"; $("dMsg").className = "result";
  stop();
  try {
    const sc = await loadMarket({ provider: p, symbols: $("dSymbols").value, date: $("dDate").value, feed: $("dFeed").value,
      relay: relayUrl ? { url: relayUrl } : null, signal: abort.signal,
      progress: (s) => { if (s.wait) $("dMsg").textContent = `Free-plan pacing: waiting ${Math.ceil(s.wait / 1000)} s…`; else $("dMsg").textContent = s.symbol ? `Downloading ${s.symbol} (${s.i + 1} of ${s.n})…` : "Building the replay…"; } });
    closeSheet("dataModal");
    start(sc);
    banner(`Real data loaded: ${sc.instruments.length} symbols on ${sc.session_date}. Press Play. For your own use only; quotes and fills are modelled.`);
    setTimeout(() => banner(""), 9000);
  } catch (e) {
    $("dMsg").className = "result bad"; $("dMsg").textContent = e instanceof DataError ? e.message : "Something went wrong: " + e.message;
  } finally { abort = null; $("dLoad").textContent = "Download and replay"; }
};

// ---------------------------------------------------------------- your own Python signal
const CODEKEY = "tiq.signal.code.v1";
const histCache = {};
async function historyFor(json) {
  if (json.history) return json.history;
  if (!histCache[json.name]) {
    const r = await fetch(`data/${json.name}_history.json`, { cache: "force-cache" });
    if (!r.ok) throw new Error("could not load the history for this replay");
    histCache[json.name] = (await r.json()).instruments;
  }
  return histCache[json.name];
}
function openSignal() {
  hideSheet("dataModal");
  if (!$("sCode").value) $("sCode").value = localStorage.getItem(CODEKEY) || "";
  $("sRemember").checked = !!localStorage.getItem(CODEKEY);
  $("sMsg").className = "result"; $("sMsg").textContent = custom ? `Active: ${custom.name} v${custom.version}.` : "The built-in signal is active.";
  openSheet("signalModal", true);
}
$("openSignal").onclick = openSignal;
const fetchText = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error("could not load " + u); return r.text(); };
$("sExample").onclick = async () => { $("sCode").value = await fetchText("py/example_signal.py"); };
$("sBuiltin").onclick = async () => { $("sCode").value = await fetchText("py/rel_cum_volume.py").then((t) => t.replace("from ..contract import", "from tradingiq.contract import")); };
$("sFile").onchange = async () => { const f = $("sFile").files[0]; if (!f) return; if (f.size > 200000) { $("sMsg").className = "result bad"; $("sMsg").textContent = "That file is over 200 KB."; return; } $("sCode").value = await f.text(); $("sFile").value = ""; };
$("sCode").addEventListener("keydown", (e) => { if (e.key === "Tab") { e.preventDefault(); const t = e.target, p = t.selectionStart; t.setRangeText("    ", p, t.selectionEnd, "end"); } });
$("sReset").onclick = () => { custom = null; closeSheet("signalModal"); start(scn); banner("Back to the built-in signal."); setTimeout(() => banner(""), 4000); };
let running = false;
async function runCustom(code, auto) {
  if (running || !scn) return;
  if(scn.source!=="synthetic"){ $("sMsg").textContent="Custom Python is limited to synthetic data until independent sandbox and licensed-data validation.";return; }
  const target=scn;
  running = true; $("sRun").disabled = true;
  const say = (t, cls = "") => { $("sMsg").className = "result " + cls; $("sMsg").textContent = t; if (auto || $("signalModal").classList.contains("hidden")) banner(t, cls === "bad"); };
  try {
    const { runPythonSignal } = await import("./pysignal.js");
    const r = await runPythonSignal({ code, scenario: target, history: await historyFor(target), onStatus: (t) => say(t) });
    if(scn!==target)throw Error("Replay changed while the strategy was running; results discarded");
    custom = { code, name: r.name, version: r.version };
    closeSheet("signalModal");
    start(target, r.signal);
    say(`Your signal ${r.name} v${r.version} ran on ${r.batches} minutes in ${(r.ms / 1000).toFixed(1)} s${r.errors ? `, with ${r.errors} error minutes (first: ${r.firstError})` : ""}. Press Play.`, r.errors ? "bad" : "ok");
    setTimeout(() => banner(""), r.errors ? 15000 : 7000);
  } catch (e) {
    custom = auto ? null : custom;
    say("Your signal could not run: " + e.message + (auto ? " Back to the built-in signal." : ""), "bad");
  } finally { running = false; $("sRun").disabled = false; }
}
$("sRun").onclick = () => {
  const code = $("sCode").value;
  if (!code.trim()) { $("sMsg").className = "result bad"; $("sMsg").textContent = "Paste or open a signal first, or tap Example."; return; }
  if ($("sRemember").checked) localStorage.setItem(CODEKEY, code); else localStorage.removeItem(CODEKEY);
  runCustom(code, false);
};

// ---------------------------------------------------------------- boot
$("welcomeGo").onclick = () => { closeSheet("welcome"); localStorage.setItem("tiq.seen", "1"); };
if (!localStorage.getItem("tiq.seen")) openSheet("welcome");
const requested=new URLSearchParams(location.search).get("scenario");
let recovered=getSaved(), initial=requested==="reference"?"reference":"demo";
if(recovered){try{initial=readJournal(recovered).scenario;}catch(e){recoveryBlocked=true;banner("Saved session is incompatible or corrupt and has been retained. Reset explicitly to start again.",true);recovered=null;}}
$("keepSession").checked=storageRead(localStorage,optKey)==="yes";
$("keepSession").onchange=()=>{if(recoveryBlocked)return;try{if($("keepSession").checked)localStorage.setItem(optKey,"yes");else{localStorage.removeItem(optKey);localStorage.removeItem(journalKey);localStorage.removeItem(previousJournalKey)}lastCheckpoint="";checkpoint();}catch(e){banner("Unable to change recovery settings: "+e.message,true)}};
$("resetSession").onclick=()=>{if(!window.confirm("Reset simulated orders, positions, and the recovery journal? Export first if needed."))return;clearSaved();custom=null;loadSynthetic(scn?.name==="reference"?"reference":"demo").catch(e=>banner(e.message,true));};
$("exportSession").onclick=()=>{try{const raw=recoveryBlocked?getSaved():makeJournal(E,scn,journalDigest);if(!raw)throw Error("No recovery journal available");const url=URL.createObjectURL(new Blob([raw],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="trading-iq-synthetic-session.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}catch(e){banner(e.message,true)}};
$("exportLegacySession").onclick=()=>{const raw=getLegacy();if(!raw)return;const url=URL.createObjectURL(new Blob([raw],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="trading-iq-v0.5-recovery-backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);};
$("importSession").onchange=async()=>{const f=$("importSession").files[0];if(!f)return;try{if(f.size>2000000)throw Error("Journal too large");const raw=await f.text();const b=readJournal(raw);if(!window.confirm("Replace current synthetic session with imported journal?"))return;custom=null;recoveryBlocked=false;await loadSynthetic(b.scenario,raw);}catch(e){banner("Import rejected: "+e.message,true)}finally{$("importSession").value=""}};
loadSynthetic(initial,recovered).catch((e) => banner(e.message, true));
