"""Runs a user's contract-v1 signal inside the browser (Pyodide, in a Web Worker).

The JavaScript engine records every evaluation batch (bars + context) of the replay, this harness runs
the user's warmup() and on_bar_close() over those batches, and the engine then replays the outputs.
Same contract as the desktop app: see tradingiq/contract.py.
"""
import json
import time
import traceback
import types
from tiq_policy import validate_source, strategy_globals

from tradingiq.contract import BarEvent, Context, SignalOutput

_sig = None
_state = None
_hist = None


class History:
    """Point-in-time history (contract.PointInTimeHistory) from the replay's prior sessions."""

    def __init__(self, data, universe, as_of):
        self._d = data
        self._u = list(universe)
        self.as_of = as_of

    def universe(self):
        return list(self._u)

    def sessions(self, instrument_id):
        return [s for s in self._d.get(instrument_id, {}).get("sessions", []) if s < self.as_of]

    def minute_volumes(self, instrument_id, session_date):
        if session_date >= self.as_of:
            raise ValueError("look-ahead: history only covers sessions before as_of")
        d = self._d[instrument_id]
        return d["vols"][d["sessions"].index(session_date)]

    def split_factor(self, instrument_id, from_session, to_session):
        d = self._d.get(instrument_id)
        if not d or from_session not in d["sessions"]:
            return 1.0
        f = d.get("factors")
        return float(f[d["sessions"].index(from_session)]) if f else 1.0


def _err(e):
    tb = traceback.format_exception(type(e), e, e.__traceback__)
    user = [l for l in tb if "my_signal.py" in l]
    where = user[-1].strip().split("\n")[0] if user else ""
    return f"{type(e).__name__}: {e}" + (f" ({where})" if where else "")


def load(code, params_json, history_json, universe_json, session_date):
    """Compile the user's file and run warmup(). Returns JSON {ok, name, version} or {ok: False, error}."""
    global _sig, _state, _hist
    try:
        validate_source(code)
        mod = types.ModuleType("my_signal")
        mod.__dict__.update(strategy_globals())
        exec(compile(code, "my_signal.py", "exec"), mod.__dict__)
        params = json.loads(params_json)
        if "create" in mod.__dict__:
            sig = mod.create(**params)
        else:
            cls = next((v for v in mod.__dict__.values() if isinstance(v, type) and hasattr(v, "on_bar_close")
                        and hasattr(v, "warmup")), None)
            if cls is None:
                return json.dumps({"ok": False, "error": "No signal found: define create(**params) or a class with warmup() and on_bar_close()."})
            try:
                sig = cls(**params)
            except TypeError:
                sig = cls()
        for attr in ("name", "version", "warmup", "on_bar_close"):
            if not hasattr(sig, attr):
                return json.dumps({"ok": False, "error": f"Your signal does not follow contract v1: missing {attr}."})
        if not isinstance(sig.name,str) or not isinstance(sig.version,str) or len(sig.name)>80 or len(sig.version)>40: raise ValueError("Invalid strategy name or version")
        _hist = History(json.loads(history_json), json.loads(universe_json), session_date)
        t0 = time.perf_counter()
        _state = sig.warmup(_hist, session_date)
        _sig = sig
        return json.dumps({"ok": True, "name": str(sig.name), "version": str(sig.version),
                           "warmup_ms": round((time.perf_counter() - t0) * 1000, 1)})
    except Exception as e:  # noqa: BLE001
        return json.dumps({"ok": False, "error": _err(e)})


def _bar(d):
    return BarEvent(d["instrument_id"], d["session_date"], d["minute_index"], d["bar_start_utc"], d["bar_end_utc"],
                    d["open"], d["high"], d["low"], d["close"], int(d["volume"]), d["source"], d["seq"],
                    d["received_at_utc"])


def evaluate(batch_json, budget_ms):
    """One batch: returns JSON {outputs: [...], ms} or {error, ms}."""
    b = json.loads(batch_json)
    c = b["ctx"]
    ctx = Context(c["session_date"], c["minute_index"], c["as_of_utc"], c["calendar_version"],
                  late=frozenset(c["late"]), stale=frozenset(c["stale"]), halted=frozenset(c["halted"]),
                  last_price=dict(c["last_price"]), corrections=tuple(_bar(x) for x in c["corrections"]),
                  minute_label=c["minute_label"])
    bars = [_bar(x) for x in b["bars"]]
    t0 = time.perf_counter()
    try:
        outs = _sig.on_bar_close(_state, bars, ctx)
        ms = (time.perf_counter() - t0) * 1000
        if ms > budget_ms:
            raise TimeoutError(f"evaluation took {ms:.0f} ms, budget {budget_ms:.0f} ms")
        res = []
        if not isinstance(outs,(list,tuple)) or len(outs)>len(bars): raise ValueError("Invalid output count")
        for o in outs:
            if not isinstance(o, SignalOutput):
                raise TypeError("on_bar_close must return a list of SignalOutput objects")
            res.append(o.to_dict())
        encoded=json.dumps({"outputs": res, "ms": round(ms, 2)}, allow_nan=False)
        if len(encoded)>2000000: raise ValueError("Output batch too large")
        return encoded
    except Exception as e:  # noqa: BLE001
        return json.dumps({"error": _err(e), "ms": round((time.perf_counter() - t0) * 1000, 2)})
