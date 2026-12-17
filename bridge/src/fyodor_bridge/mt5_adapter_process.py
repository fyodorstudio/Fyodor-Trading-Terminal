from __future__ import annotations

from pathlib import Path
from queue import Empty
from time import time
from typing import Any

from . import trading
from .candle_activity import CandleTickReader, read_candle_replay, read_currency_activity, read_reaction_quotes
from .classic_clock import CLASSIC_SERVER, ClassicClock
from .currency_indices import SERVER, SYMBOLS, CurrencyIndexHistory
from .daily_range import estimate_daily_ranges, read_daily_ranges
from .market_data import read_market_watch, read_ohlc
from .live_strategies import LiveStrategies
from .trade_history import closed_trade_history
from .trading import reconcile_trade, submit_trade, trade_snapshot
from .volume_profile import VolumeProfileReader, volume_profile_days


def _last_error(mt5: Any, prefix: str) -> str:
    try:
        code, description = mt5.last_error()
        return f"{prefix}: [{code}] {description}"
    except Exception:
        return prefix


def run_mt5_adapter(
    command_queue: Any,
    response_queue: Any,
    terminal_path: str,
    initialize_timeout_ms: int,
    strategy_path: str | None = None,
) -> None:
    try:
        import MetaTrader5 as mt5
    except Exception as error:
        response_queue.put({"kind": "ready", "ok": False, "error": f"Unable to import MetaTrader5: {error}"})
        return

    try:
        initialized = bool(mt5.initialize(terminal_path, timeout=initialize_timeout_ms))
        if not initialized:
            response_queue.put({"kind": "ready", "ok": False, "error": _last_error(mt5, "MT5 initialize failed")})
            return

        terminal_info = mt5.terminal_info()
        if not terminal_info or not bool(getattr(terminal_info, "connected", False)):
            response_queue.put(
                {
                    "kind": "ready",
                    "ok": False,
                    "error": _last_error(mt5, "Terminal is running but broker connection is unavailable"),
                },
            )
            return
        if Path(terminal_info.path).resolve() != Path(terminal_path).resolve().parent:
            response_queue.put({"kind": "ready", "ok": False, "error": "MT5 attached to a different installation"})
            return

        account_info = mt5.account_info()
        if not account_info:
            response_queue.put({"kind": "ready", "ok": False, "error": "MT5 account is unavailable"})
            return
        identity = account_info.server, account_info.login
        classic_clock = ClassicClock() if account_info.server == CLASSIC_SERVER else None

        def account_matches():
            account = mt5.account_info()
            terminal = mt5.terminal_info()
            return account and terminal and terminal.connected and (account.server, account.login) == identity

        def refresh_clock():
            if classic_clock:
                expected_offset = trading._broker_offset(account_info.server, time())
                trading.classic_live_offset = classic_clock.observe(mt5, expected_offset)
                return trading.classic_live_offset
            if account_info.server in trading.CLOCK_PROFILES:
                return trading._broker_offset(account_info.server, time())
            return None

        index_history = CurrencyIndexHistory()
        tick_reader = CandleTickReader()
        profile_reader = VolumeProfileReader(index_history)
        strategies = LiveStrategies(Path(strategy_path)) if strategy_path else None
        response_queue.put(
            {
                "kind": "ready",
                "ok": True,
                "package_version": getattr(mt5, "__version__", None),
                "account_login": int(account_info.login),
                "account_server": str(account_info.server),
                "account_currency": str(account_info.currency).upper(),
                "clock_offset_seconds": refresh_clock(),
            },
        )

        while True:
            try:
                command = command_queue.get(timeout=0.5)
            except Empty:
                continue
            if command.get("operation") == "shutdown":
                return

            request_id = int(command["request_id"])
            operation = str(command["operation"])
            arguments = command.get("arguments", {})
            try:
                if not account_matches():
                    response_queue.put({"kind": "result", "request_id": request_id, "ok": False, "reconnect": True,
                                        "error": "The MT5 connection or account changed"})
                    return
                if operation == "connection-status":
                    result = {"clock_offset_seconds": refresh_clock()}
                elif operation == "market-watch":
                    result = read_market_watch(mt5, include_folders=account_info.server != SERVER)
                    account = mt5.account_info()
                    if account and account.server == SERVER:
                        result = [row for row in result if row["symbol"] not in SYMBOLS] + index_history.quotes(mt5, account)
                elif operation == "ohlc":
                    symbol = str(arguments["symbol"])
                    timeframe = str(arguments["timeframe"])
                    count = int(arguments["count"])
                    if symbol in SYMBOLS and account_info and account_info.server == SERVER:
                        result = index_history.read(mt5, symbol, timeframe, count, arguments.get("before"))
                    else:
                        result = read_ohlc(mt5, symbol, timeframe, int(arguments["start_pos"]), count,
                                           arguments.get("native_before"))
                elif operation == "daily-range-candles":
                    result = read_daily_ranges(mt5, account_info, **arguments)
                elif operation == "daily-range-estimate":
                    result = estimate_daily_ranges(mt5, account_info, **arguments)
                elif operation == "candle-ticks":
                    result = tick_reader.read(mt5, **arguments)
                elif operation == "candle-replay":
                    result = read_candle_replay(mt5, **arguments)
                elif operation == "reaction-quotes":
                    result = read_reaction_quotes(mt5, **arguments)
                elif operation == "currency-activity":
                    result = read_currency_activity(mt5, arguments["timeframe"], arguments["start"])
                elif operation == "volume-profile":
                    result = profile_reader.read(mt5, **arguments)
                elif operation == "volume-profile-days":
                    result = volume_profile_days(mt5, **arguments)
                elif operation == "trade-snapshot":
                    result = (strategies.snapshot if strategies else trade_snapshot)(mt5, **arguments)
                elif operation == 'trade-history':
                    refresh_clock()
                    result = (strategies.history if strategies else closed_trade_history)(mt5, **arguments)
                elif operation == "trade-submit":
                    refresh_clock()
                    result = (strategies.submit if strategies else submit_trade)(mt5, **arguments)
                elif operation == "trade-reconcile":
                    result = (strategies.reconcile if strategies else reconcile_trade)(mt5, **arguments)
                elif operation == 'trade-strategy-tick' and strategies:
                    refresh_clock()
                    result = strategies.tick(mt5)
                else:
                    raise RuntimeError(f"Unsupported MT5 adapter operation: {operation}")
            except Exception as error:
                response_queue.put({"kind": "result", "request_id": request_id, "ok": False, "error": str(error)})
            else:
                if not operation.startswith("trade-") and not account_matches():
                    response_queue.put({"kind": "result", "request_id": request_id, "ok": False, "reconnect": True,
                                        "error": "The MT5 connection or account changed during the read"})
                    return
                response_queue.put({"kind": "result", "request_id": request_id, "ok": True, "result": result})
    finally:
        try:
            mt5.shutdown()
        except Exception:
            pass
