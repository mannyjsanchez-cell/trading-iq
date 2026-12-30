// Runs YOUR Python signal with Pyodide (CPython compiled to WebAssembly) inside this isolated worker.
// Synthetic-only research; restricted strategy language and worker API removal are defense in depth, not a certified sandbox.
let py = null, harness = null;
const post = (m) => self.postMessage(m);

async function init(base) {
  if(base !== "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/" && base !== new URL("./pyodide/",self.location.href).href)throw Error("Runtime origin/version not allowed");
  const { loadPyodide } = await import(base + "pyodide.mjs");
  py = await loadPyodide({ indexURL: base });
  const files = { "tradingiq/__init__.py": "", "tradingiq/signals/__init__.py": "" };
  for (const [src, dst] of [["py/contract.py", "tradingiq/contract.py"], ["py/rel_cum_volume.py", "tradingiq/signals/rel_cum_volume.py"], ["py/harness.py", "tiq_harness.py"], ["py/policy.py","tiq_policy.py"]]) {
    const r = await fetch(new URL("./" + src, self.location.href));
    if (!r.ok) throw new Error("could not load " + src);
    files[dst] = await r.text();
  }
  py.FS.mkdirTree("/home/pyodide/tradingiq/signals");
  for (const [p, t] of Object.entries(files)) py.FS.writeFile("/home/pyodide/" + p, t);
  py.runPython("import sys\nsys.path.insert(0, '/home/pyodide')\nimport tiq_harness");
  harness = py.pyimport("tiq_harness");
  // lock down: user code gets no network from here on
  for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "BroadcastChannel", "importScripts", "indexedDB", "caches"]) { try { self[k] = undefined; } catch { /* */ } }
  py.runPython("import sys\nfor m in ('js', 'pyodide.http', 'pyodide_js', 'micropip'):\n    sys.modules[m] = None");
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      const t0 = performance.now();
      if (!py) await init(m.base);
      post({ type: "ready", ms: Math.round(performance.now() - t0) });
    } else if (m.type === "load") {
      post({ type: "loaded", result: JSON.parse(harness.load(m.code, JSON.stringify(m.params), m.history, JSON.stringify(m.universe), m.session_date)) });
    } else if (m.type === "eval") {
      if(!Array.isArray(m.batches)||m.batches.length>1200||m.budgetMs!==500)throw Error("Invalid evaluation bounds");
      const out = []; let inRow = 0;
      for (let i = 0; i < m.batches.length; i++) {
        if (inRow >= 3) { out.push({ error: "not evaluated: signal disabled after 3 consecutive errors" }); continue; }
        post({ type: "progress", i, n: m.batches.length });
        const r = JSON.parse(harness.evaluate(m.batches[i], m.budgetMs));
        inRow = r.error ? inRow + 1 : 0;
        out.push(r);
      }
      post({ type: "done", results: out });
    }
  } catch (err) {
    post({ type: "fatal", error: String(err && err.message ? err.message : err).slice(0, 2000) });
  }
};
