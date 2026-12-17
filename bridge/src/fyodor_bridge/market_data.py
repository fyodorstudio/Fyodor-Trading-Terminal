from __future__ import annotations

from datetime import datetime, timezone
from math import isfinite
from typing import Any


TIMEFRAME_NAMES = {
    "M1": "TIMEFRAME_M1",
    "M5": "TIMEFRAME_M5",
    "M15": "TIMEFRAME_M15",
    "M30": "TIMEFRAME_M30",
    "H1": "TIMEFRAME_H1",
    "H4": "TIMEFRAME_H4",
    "D1": "TIMEFRAME_D1",
}


def _last_error(mt5: Any, prefix: str) -> RuntimeError:
    try:
        code, description = mt5.last_error()
        return RuntimeError(f"{prefix}: [{code}] {description}")
    except Exception:
        return RuntimeError(prefix)


def read_market_watch(mt5: Any, include_folders: bool = True) -> list[dict[str, object]]:
    symbols = mt5.symbols_get()
    if symbols is None:
        raise _last_error(mt5, "Unable to read Market Watch")

    rows: list[dict[str, object]] = []
    folder_order: dict[str, int] = {}
    for symbol in symbols:
        if not bool(getattr(symbol, "visible", False)):
            continue
        bid = float(getattr(symbol, "bid", 0.0) or 0.0)
        ask = float(getattr(symbol, "ask", 0.0) or 0.0)
        point = float(getattr(symbol, "point", 0.0) or 0.0)
        digits = getattr(symbol, "digits", None)
        last_chart = getattr(symbol, "chart_mode", 0) == getattr(mt5, "SYMBOL_CHART_MODE_LAST", 1)
        range_price = float(getattr(symbol, "last", 0.0) or 0.0) if last_chart else bid
        session_open = float(getattr(symbol, "session_open", 0.0) or 0.0)
        daily_change = ((bid - session_open) / session_open * 100) if session_open else 0.0
        tick_time_ms = getattr(symbol, "time_msc", 0) or (getattr(symbol, "time", 0) or 0) * 1000
        row = {
            "symbol": str(symbol.name),
            "description": str(getattr(symbol, "description", "") or symbol.name),
            "bid": bid,
            "ask": ask,
            "point": point if isfinite(point) and point > 0 else None,
            "daily_range_price": range_price if isfinite(range_price) and range_price > 0 else None,
            "tick_time_ms": int(tick_time_ms) if tick_time_ms > 0 else None,
            "daily_change": daily_change,
            "precision": int(digits) if digits is not None else 5,
        }
        if include_folders:
            folder = (getattr(symbol, "path", "") or "").rpartition("\\")[0]
            folder_order.setdefault(folder, len(folder_order))
            row["folder"] = folder
        rows.append(row)

    rows.sort(key=lambda row: (folder_order.get(str(row.get("folder", "")), 0), str(row["symbol"])))
    return rows


def read_ohlc(
    mt5: Any,
    symbol: str,
    timeframe: str,
    start_pos: int,
    count: int,
    before: int | None = None,
) -> dict[str, object]:
    mt5_timeframe_name = TIMEFRAME_NAMES[timeframe]
    mt5_timeframe = getattr(mt5, mt5_timeframe_name)
    if not mt5.symbol_select(symbol, True):
        raise _last_error(mt5, f"Unable to select {symbol}")
    rates = (mt5.copy_rates_from_pos(symbol, mt5_timeframe, start_pos, count + 1) if before is None else
             mt5.copy_rates_from(symbol, mt5_timeframe, datetime.fromtimestamp(before - 1, timezone.utc), count + 1))
    if rates is None:
        raise _last_error(mt5, f"No {timeframe} history returned for {symbol}")

    has_older = len(rates) > count
    selected_rates = rates[-count:] if has_older else rates
    bars = [
        {
            "time": int(rate["time"]),
            "open": float(rate["open"]),
            "high": float(rate["high"]),
            "low": float(rate["low"]),
            "close": float(rate["close"]),
            "tick_volume": int(rate["tick_volume"]),
        }
        for rate in selected_rates
    ]
    if not bars:
        raise _last_error(mt5, f"No {timeframe} bars are available for {symbol}")
    return {
        "bars": bars,
        "start_pos": start_pos,
        "next_start_pos": start_pos + len(bars),
        "has_older": has_older,
    }
