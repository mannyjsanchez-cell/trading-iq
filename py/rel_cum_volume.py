"""Relative cumulative volume (blueprint B.7), as a contract-v1 signal.

ratio(m) = today's cumulative regular-session volume up to minute m
           / mean cumulative volume at minute m over the prior 20 eligible sessions (split-adjusted)
Alert once per symbol per session when the ratio first crosses THRESHOLD from below.
"""
from __future__ import annotations

import hashlib

from ..contract import OrderIntent, Requirements, SignalOutput


class RelCumVolume:
    name = "rel_cum_volume"
    version = "1.1.0"
    requires = Requirements(bar_resolution="1m", lookback_sessions=20, fields=("volume",),
                            session="regular", adjust="split")

    def __init__(self, threshold: float = 2.0, lookback: int = 20, order_qty: int = 100,
                 limit_offset_bps: float = 10.0):
        self.threshold = threshold
        self.lookback = lookback
        self.order_qty = order_qty
        self.limit_offset_bps = limit_offset_bps

    # ---------------------------------------------------------------------------------------
    def warmup(self, history, session_date):
        state = {}
        for iid in history.universe():
            sessions = history.sessions(iid)
            prefixes = []      # (session, factor, prefix sums)
            for s in sessions:
                vols = history.minute_volumes(iid, s)
                f = history.split_factor(iid, s, session_date)
                run, ps = 0, []
                for v in vols:
                    run += v
                    ps.append(run * f)
                prefixes.append((s, f, ps))
            state[iid] = {"prefixes": prefixes, "vols": {}, "cum": 0, "prev_ratio": 0.0, "alerted": False,
                          "chain": hashlib.sha256(f"{iid}|{session_date}".encode()).hexdigest(),
                          "baseline_cache": {}}
        return state

    def baseline(self, st, m):
        if m in st["baseline_cache"]:
            return st["baseline_cache"][m]
        elig = [(s, f, ps) for s, f, ps in st["prefixes"] if len(ps) > m][-self.lookback:]
        if len(elig) < self.lookback:
            res = (None, "WARMUP", elig)
        else:
            mean = sum(ps[m] for _, _, ps in elig) / len(elig)
            res = (None, "ZERO_BASELINE", elig) if mean == 0 else (mean, "OK", elig)
        st["baseline_cache"][m] = res
        return res

    # ---------------------------------------------------------------------------------------
    def on_bar_close(self, state, bars, ctx):
        for c in ctx.corrections:            # corrections never re-alert
            st = state.get(c.instrument_id)
            if st is not None and c.minute_index in st["vols"]:
                st["cum"] += c.volume - st["vols"][c.minute_index]
                st["vols"][c.minute_index] = c.volume
        outs = []
        for b in bars:
            st = state.get(b.instrument_id)
            if st is None:
                continue
            m = b.minute_index
            st["cum"] += b.volume - st["vols"].get(m, 0)
            st["vols"][m] = b.volume
            st["chain"] = hashlib.sha256(f"{st['chain']}|{m}|{b.seq}|{b.volume}".encode()).hexdigest()
            base, status, elig = self.baseline(st, m)
            cum = st["cum"]
            late = b.instrument_id in ctx.late
            halted = b.instrument_id in ctx.halted
            factors = sorted({f for _, f, _ in elig if f != 1})
            expl = {
                "formula": "cum_volume / baseline_cum_volume",
                "numerator": cum, "denominator": round(base, 4) if base else base,
                "threshold": self.threshold, "prev_ratio": round(st["prev_ratio"], 4),
                "sessions_used": len(elig), "sessions_required": self.lookback,
                "baseline_sessions": [s for s, _, _ in elig],
                "split_adjusted": bool(factors), "split_factors": factors,
                "minute_et": ctx.minute_label,
                "source_bars": {"from_minute": 0, "to_minute": m},
                "late_data": late, "halted": halted,
            }
            inputs = hashlib.sha256(
                f"{st['chain']}|{ctx.calendar_version}|{','.join(expl['baseline_sessions'])}|{factors}|{cum}|{base}".encode()
            ).hexdigest()
            if status != "OK":
                outs.append(SignalOutput(b.instrument_id, b.bar_end_utc, m, None, status, False, expl, None,
                                         self.name, self.version, inputs, late))
                continue
            ratio = cum / base
            expl["ratio"] = round(ratio, 4)
            alert = False
            if not st["alerted"] and st["prev_ratio"] < self.threshold <= ratio:
                st["alerted"] = alert = True
            order = None
            if alert and not late and not halted:
                px = ctx.last_price.get(b.instrument_id, b.close)
                lim = round(px * (1 + self.limit_offset_bps / 10000), 2)
                order = OrderIntent("BUY", self.order_qty, "LMT", limit_price=lim, tif="DAY",
                                    rationale=f"rel cum volume {ratio:.2f} crossed {self.threshold}")
            if alert and late:
                expl["prefill_disabled_reason"] = "late data: alert shown, one-click order disabled"
            if alert and halted:
                expl["prefill_disabled_reason"] = "instrument halted"
            outs.append(SignalOutput(b.instrument_id, b.bar_end_utc, m, round(ratio, 4), "OK", alert, expl, order,
                                     self.name, self.version, inputs, late))
            st["prev_ratio"] = ratio
        return outs


def create(**params):
    return RelCumVolume(**params)
