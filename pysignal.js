// Main-thread side of "bring your own Python signal" in the browser.
// Flow: record every evaluation batch of the replay -> run your Python over them in a worker (with a
// per-batch CPU budget and a watchdog that kills runaway code) -> replay the outputs through the engine,
// so alerts, explanations, paper orders and the audit log work exactly as with the built-in signal.
import { Engine, sha256 } from "./engine.js";

const CDN = "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/";
// ?pyodide=local loads a copy served from this site (./pyodide/), used for offline tests
export const PYODIDE_BASE = typeof location !== "undefined" && new URLSearchParams(location.search).get("pyodide") === "local" ? new URL("./pyodide/", location.href).href : CDN;
const STALL_MS = 15000, INIT_MS = 180000;

let worker = null, ready = false;
function fresh() { if (worker) worker.terminate(); worker = new Worker(new URL("./pysignal-worker.js", import.meta.url), { type: "module" }); ready = false; }
function ask(msg, until, limitMs, onMsg) {
  return new Promise((resolve, reject) => {
    let timer;
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { cleanup(); fresh(); reject(new Error(`your signal stopped responding for ${Math.round(limitMs / 1000)} s (infinite loop?) and was stopped`)); }, limitMs); };
    const h = (e) => {
      const m = e.data;
      if (m.type === "fatal") { cleanup(); fresh(); reject(new Error(m.error)); return; }
      arm(); onMsg?.(m);
      if (m.type === until) { cleanup(); resolve(m); }
    };
    const err = (e) => { cleanup(); fresh(); reject(new Error(e.message || "Python worker failed to start")); };
    const cleanup = () => { clearTimeout(timer); worker.removeEventListener("message", h); worker.removeEventListener("error", err); };
    worker.addEventListener("message", h); worker.addEventListener("error", err);
    arm(); worker.postMessage(msg);
  });
}

export class Recorder {
  constructor(date) { this.name = "recorder"; this.version = "0"; this.batches = []; this.date = date; }
  warmup() { return null; }
  onBarClose(_s, bars, ctx) {
    const b = (x) => ({ ...x, session_date: this.date });
    this.batches.push(JSON.stringify({ bars: bars.map(b), ctx: { session_date: ctx.session_date, minute_index: ctx.minute_index, as_of_utc: ctx.as_of_utc,
      calendar_version: ctx.calendar_version, late: [...ctx.late], stale: [...ctx.stale], halted: [...ctx.halted], last_price: { ...ctx.last_price },
      corrections: ctx.corrections.map(b), minute_label: ctx.minute_label } }));
    return [];
  }
}
export class ReplaySignal {
  constructor(name, version, results, codeHash) { Object.assign(this, { name, version, results, codeHash, i: 0, custom: true }); }
  warmup() { this.i = 0; return null; }
  onBarClose() {
    const r = this.results[this.i++];
    if (!r) throw new Error("no result for this batch");
    if (r.error) throw new Error(r.error);
    return r.outputs;
  }
}

// history for the user's warmup(): {iid: {sessions, vols, factors}}
export function historyFromScenario(sc) {
  if (sc.history) return sc.history;
  throw new Error("no history for this replay");
}

export async function runPythonSignal({ code, scenario, history, budgetMs = 500, onStatus = () => {} }) {
  const t0 = performance.now();
  if(scenario.source!=="synthetic")throw Error("Custom Python is gated to synthetic data");
  if(typeof code!=="string"||code.length>200000||budgetMs!==500)throw Error("Invalid strategy source or budget");
  fresh(); // no state from a previous user strategy survives
  try {
  if (!ready) {
    onStatus("Loading Python in your browser (about 12 MB the first time, then cached)…");
    await ask({ type: "init", base: PYODIDE_BASE }, "ready", INIT_MS);
    ready = true;
  }
  onStatus("Checking your signal and running warmup()…");
  const ids = scenario.instruments.map((x) => x.id);
  const loaded = (await ask({ type: "load", code, params: { order_qty: scenario.order_qty || 100 }, history: JSON.stringify(history),
    universe: ids, session_date: scenario.session_date }, "loaded", 60000)).result;
  if (!loaded.ok) throw new Error(loaded.error);
  const rec = new Recorder(scenario.session_date);
  new Engine(scenario, { signal: rec }).runToEnd();
  let last = 0;
  const res = await ask({ type: "eval", batches: rec.batches, budgetMs }, "done", STALL_MS, (m) => {
    if (m.type === "progress" && (m.i - last >= 10 || m.i === 0)) { last = m.i; onStatus(`Running your signal: minute ${m.i + 1} of ${m.n}…`); }
  });
  if(!Array.isArray(res.results)||res.results.length!==rec.batches.length)throw Error("Invalid worker result count");
  const errors = res.results.filter((r) => r.error);
  return { signal: new ReplaySignal(loaded.name, loaded.version, res.results, sha256(code)), name: loaded.name, version: loaded.version,
    batches: rec.batches.length, errors: errors.length, firstError: errors[0]?.error || null, ms: Math.round(performance.now() - t0) };
  } finally { worker?.terminate();worker=null;ready=false; }
}
