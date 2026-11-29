"""Example: bring your own Python signal (contract v1).

Load it with:   python -m tradingiq serve --signal examples/my_signal.py

This toy signal scores each symbol by how far the last close is from today's open, in percent,
and alerts once when the move first exceeds THRESHOLD_PCT. Standard library only.
"""
from tradingiq.contract import OrderIntent, Requirements, SignalOutput

THRESHOLD_PCT = 1.5


class OpenMove:
    name = "open_move_pct"
    version = "0.1.0"
    requires = Requirements(bar_resolution="1m", lookback_sessions=0, fields=("open", "close"))

    def __init__(self, order_qty: int = 100):
        self.order_qty = order_qty

    def warmup(self, history, session_date):
        return {iid: {"open": None, "alerted": False, "prev": 0.0} for iid in history.universe()}

    def on_bar_close(self, state, bars, ctx):
        outs = []
        for b in bars:
            st = state.setdefault(b.instrument_id, {"open": None, "alerted": False, "prev": 0.0})
            if st["open"] is None:
                st["open"] = b.open or b.close
            move = (b.close / st["open"] - 1) * 100 if st["open"] else 0.0
            alert = not st["alerted"] and abs(st["prev"]) < THRESHOLD_PCT <= abs(move)
            st["alerted"] |= alert
            order = None
            if alert and b.instrument_id not in ctx.late:
                order = OrderIntent("BUY" if move > 0 else "SELL_SHORT", self.order_qty, "LMT",
                                    limit_price=round(b.close, 2), rationale=f"moved {move:.2f}% from open")
            outs.append(SignalOutput(
                b.instrument_id, b.bar_end_utc, b.minute_index, round(abs(move), 4), "OK", alert,
                {"formula": "abs(close / open - 1) * 100", "numerator": b.close, "denominator": st["open"],
                 "threshold": THRESHOLD_PCT, "prev_ratio": round(st["prev"], 4), "ratio": round(move, 4),
                 "source_bars": {"from_minute": 0, "to_minute": b.minute_index},
                 "late_data": b.instrument_id in ctx.late},
                order, self.name, self.version, f"{b.instrument_id}:{b.minute_index}:{b.seq}",
                b.instrument_id in ctx.late))
            st["prev"] = move
        return outs


def create(**params):
    params.pop("limit_offset_bps", None)
    return OpenMove(order_qty=params.get("order_qty", 100))
