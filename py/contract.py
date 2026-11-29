"""Signal contract v1: one module = one signal; the same code runs on historical, replay and live.

Everything here is plain dataclasses so a quant can write a signal with the standard library only.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field, asdict
from typing import Any, Literal, Optional, Protocol, Sequence

Status = Literal["OK", "WARMUP", "ZERO_BASELINE", "STALE", "ERROR"]
STATUSES = ("OK", "WARMUP", "ZERO_BASELINE", "STALE", "ERROR")


@dataclass(frozen=True)
class BarEvent:
    instrument_id: str          # internal permanent ID, never the ticker
    session_date: str           # YYYY-MM-DD (America/New_York trading date)
    minute_index: int           # 0 = 09:30-09:31 ET
    bar_start_utc: str
    bar_end_utc: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    source: str
    seq: int
    received_at_utc: str        # replay clock, never wall clock

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass(frozen=True)
class Requirements:
    bar_resolution: str = "1m"
    lookback_sessions: int = 20
    fields: tuple = ("volume",)
    session: str = "regular"
    adjust: str = "split"


@dataclass(frozen=True)
class OrderIntent:
    side: Literal["BUY", "SELL", "SELL_SHORT"]
    qty: int
    order_type: Literal["LMT", "MKT", "STP"]
    limit_price: Optional[float] = None
    stop_price: Optional[float] = None
    tif: str = "DAY"
    rationale: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass(frozen=True)
class SignalOutput:
    instrument_id: str
    as_of_utc: str                        # == bar_end_utc of the last bar used; never wall clock
    minute_index: int
    score: Optional[float]                # used for ranking
    status: Status
    alert: bool
    explanation: dict                     # numerator, denominator, threshold, prev value, inputs
    suggested_order: Optional[OrderIntent]  # always needs human approval
    signal_name: str
    signal_version: str
    inputs_digest: str
    late_data: bool = False

    def to_dict(self) -> dict:
        d = asdict(self)
        d["suggested_order"] = self.suggested_order.to_dict() if self.suggested_order else None
        return d


@dataclass
class Context:
    """What the runtime tells a signal at each bar close. Read-only by convention."""
    session_date: str
    minute_index: int
    as_of_utc: str
    calendar_version: str
    late: frozenset = field(default_factory=frozenset)       # instrument_ids whose data arrived late
    stale: frozenset = field(default_factory=frozenset)      # instrument_ids missing this minute
    halted: frozenset = field(default_factory=frozenset)
    last_price: dict = field(default_factory=dict)           # instrument_id -> last close
    corrections: tuple = ()                                  # corrected bars for minutes already evaluated
    minute_label: str = ""                                   # bar END time in ET, e.g. "09:33"


class PointInTimeHistory(Protocol):
    def sessions(self, instrument_id: str) -> Sequence[str]: ...
    def minute_volumes(self, instrument_id: str, session_date: str) -> Sequence[int]: ...
    def split_factor(self, instrument_id: str, from_session: str, to_session: str) -> float: ...
    def universe(self) -> Sequence[str]: ...


class Signal(Protocol):
    name: str
    version: str                          # semver; immutable once published
    requires: Requirements

    def warmup(self, history: PointInTimeHistory, session_date: str) -> Any: ...
    def on_bar_close(self, state: Any, bars: list, ctx: Context) -> list: ...


def digest(obj: Any) -> str:
    """Stable SHA-256 of any JSON-serialisable object (sorted keys, no whitespace)."""
    blob = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode()
    return hashlib.sha256(blob).hexdigest()
