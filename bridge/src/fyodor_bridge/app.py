from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress
from contextvars import ContextVar
import json
from pathlib import Path
from time import monotonic, perf_counter, time
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import FiniteFloat

from .calendar_ingestion import CalendarStore
from .candle_activity import MAX_TICK_HISTORY_CANDLES, MAX_TICK_HISTORY_SECONDS
from .contracts import CalendarIngestPayload
from .currency_indices import SERVER, STEPS
from .daily_range import FIRST_MONDAY, WEEK
from .market_data import TIMEFRAME_NAMES
from .mt5_worker import Mt5UnavailableError, Mt5Worker, SupersededRequest
from .mt5_terminals import Mt5Terminals
from .runtime_activity import ActivityLedger, HeartbeatRegistry, utc_milliseconds
from .settings import load_settings
from .trade_receipts import TradeReceipts
from .trading import LimitOrder, MarketOrder, PositionClose, PositionStops, PositionStrategyEdit, WorkingLimitCancel, WorkingLimitEdit, outcome
from .volume_profile import MAX_PROFILE_PAGE_SECONDS
from .volume_profile_history import DAY, ProfileHistory, VolumeProfileCache, fill_profile_slices, slice_profile, window_days
from .volume_profile_preload import PRELOAD_SYMBOL_GROUPS, PRELOAD_SYMBOLS, VolumeProfilePreload

API_VERSION = "1"
BRIDGE_VERSION = "1.0.0"
# MT5 returns cash indices with a leading $ (for example, $US100c).
MT5_SYMBOL_PATTERN = r"^[A-Za-z0-9._#$-]+$"
settings = load_settings()
activity = ActivityLedger()
heartbeat = HeartbeatRegistry()
calendar_store = CalendarStore(activity, settings.calendar_source, settings.calendar_publisher_key,
                               automatic=settings.calendar_source is None)
profile_data = Path(__file__).resolve().parents[3] / "storage" / "data"
mt5_worker = Mt5Worker(settings, activity)
terminals = Mt5Terminals(settings, activity, str(profile_data / 'mt5-live-strategy.sqlite3'))
request_terminal: ContextVar[str | None] = ContextVar("mt5_terminal", default=None)
request_tab: ContextVar[str] = ContextVar("mt5_tab", default="")
volume_profile_cache = VolumeProfileCache(profile_data / "volume-profile.sqlite3")
trade_receipts = TradeReceipts(profile_data / "mt5-trade-receipts.sqlite3")
started_at = utc_milliseconds()


@asynccontextmanager
async def lifespan(_: FastAPI):
    activity.append("Bridge", "Bridge started", f"API v{API_VERSION}", "success")
    terminals.start()
    discovery = asyncio.create_task(discover_terminals())
    try:
        yield
    finally:
        discovery.cancel()
        with suppress(asyncio.CancelledError):
            await discovery
        await profile_preload.stop()
        await run_in_threadpool(terminals.stop)
        activity.append("Bridge", "Bridge stopped")


async def discover_terminals():
    while True:
        await asyncio.sleep(settings.mt5_status_interval_seconds)
        await run_in_threadpool(terminals.discover)


app = FastAPI(
    title="Fyodor MT5 Bridge",
    version=BRIDGE_VERSION,
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.allowed_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Fyodor-Calendar-Protocol", "X-Fyodor-Trade", "X-Fyodor-Terminal", "X-Fyodor-Tab"],
)


@app.middleware("http")
async def bind_terminal(request: Request, call_next):
    selection = request.headers.get("x-fyodor-terminal")
    terminal_token = request_terminal.set(selection if selection is not None else terminals.default_id())
    tab = request.headers.get("x-fyodor-tab", "")[:64]
    tab_token = request_tab.set(tab)
    try:
        return await call_next(request)
    finally:
        request_terminal.reset(terminal_token)
        request_tab.reset(tab_token)


def active_worker() -> Mt5Worker:
    terminal_id = request_terminal.get()
    if terminal_id is None:
        return mt5_worker
    worker = terminals.workers.get(terminal_id)
    if worker is None:
        raise Mt5UnavailableError("The selected MT5 installation is unavailable. Choose a terminal in the footer.")
    return worker


def source_category(category: str) -> str:
    tab = request_tab.get()
    return f"{tab}:{category}" if tab else category


def source_heartbeat() -> HeartbeatRegistry:
    return terminals.operations.get(request_terminal.get(), heartbeat)


def bridge_error(error: Exception) -> HTTPException:
    if isinstance(error, SupersededRequest):
        return HTTPException(status_code=409, detail={"code": "superseded", "message": str(error)})
    if isinstance(error, Mt5UnavailableError):
        return HTTPException(status_code=503, detail={"code": "mt5-unavailable", "message": str(error)})
    message = str(error)
    if "history returned for" in message or "bars are available for" in message or "Unable to select" in message:
        return HTTPException(status_code=404, detail={"code": "ohlc-history-unavailable", "message": message})
    return HTTPException(status_code=502, detail={"code": "mt5-call-failed", "message": message})


@app.exception_handler(Mt5UnavailableError)
async def unavailable_terminal(request: Request, error: Mt5UnavailableError):
    return await http_exception_handler(request, bridge_error(error))


def require_trade_request(request: Request):
    origin = request.headers.get("origin")
    if request.headers.get("x-fyodor-trade") != "1" or (origin and origin not in settings.allowed_origins):
        raise HTTPException(status_code=403, detail={"message": "Trading is available from the local Fyodor app."})


@app.get("/api/v1/trading")
def get_trading(request: Request, symbol: str = Query(default="", max_length=64)):
    require_trade_request(request)
    try:
        data = active_worker().submit("trade-snapshot", "trade-snapshot", {"symbol": symbol}, priority=4, supersede=False)
        return trade_receipts.label_trades(data, data['positions'] + (data.get('limits') or []))
    except Exception as error:
        raise bridge_error(error) from error


@app.post("/api/v1/trading/orders")
def send_order(request: Request, payload: LimitOrder | MarketOrder):
    require_trade_request(request)
    return execute_trade(payload)


@app.get('/api/v1/trading/history')
def get_trade_history(request: Request, login: str = Query(pattern=r'^\d{1,20}$'),
                      server: str = Query(min_length=1, max_length=128), before: int | None = Query(default=None, ge=1, le=253402300799)):
    require_trade_request(request)
    try:
        data = active_worker().submit(source_category('trade-history'), 'trade-history',
                                     dict(login=login, server=server, before=before), priority=6)
        return trade_receipts.label_trades(data, data['rows'])
    except Exception as error:
        raise bridge_error(error) from error


@app.post('/api/v1/trading/close')
def close_position(request: Request, payload: PositionClose):
    require_trade_request(request)
    return execute_trade(payload)


@app.post("/api/v1/trading/stops")
def set_stops(request: Request, payload: PositionStops):
    require_trade_request(request)
    return execute_trade(payload)


@app.post("/api/v1/trading/limits/modify")
def modify_limit(request: Request, payload: WorkingLimitEdit):
    require_trade_request(request)
    return execute_trade(payload)


@app.post('/api/v1/trading/limits/cancel')
def cancel_limit(request: Request, payload: WorkingLimitCancel):
    require_trade_request(request)
    return execute_trade(payload)


@app.post("/api/v1/trading/strategy")
def update_position_strategy(request: Request, payload: PositionStrategyEdit):
    require_trade_request(request)
    return execute_trade(payload)


def execute_trade(payload: LimitOrder | MarketOrder | PositionClose | PositionStops | WorkingLimitCancel | WorkingLimitEdit | PositionStrategyEdit):
    data = payload.model_dump(mode="json", exclude_none=True)
    request_id = data["request_id"]
    try:
        worker = active_worker()
    except Mt5UnavailableError as error:
        return outcome("rejected", str(error))
    source = worker.snapshot()
    if (not source["connected"] or source["account_server"] != data["server"]
            or str(source["account_login"]) != data["login"]):
        return outcome("rejected", "The selected MT5 account is unavailable or changed. Reopen the trade ticket.")
    try:
        created, existing = trade_receipts.claim({**data, "_terminal_id": request_terminal.get()})
    except ValueError as error:
        raise HTTPException(status_code=409, detail={"message": str(error)}) from error
    if existing is not None:
        return existing
    try:
        result = worker.submit("trade-submit", "trade-submit", {"request": data, "created_at": created},
                                   priority=0, supersede=False)
    except Exception as error:
        result = outcome("unknown", f"The bridge could not verify the result: {error}")
    return trade_receipts.finish(request_id, result)


@app.get("/api/v1/trading/receipts/{request_id}")
def get_trade_receipt(request: Request, request_id: UUID):
    require_trade_request(request)
    record = trade_receipts.read(str(request_id))
    if record is None:
        raise HTTPException(status_code=404, detail={"message": "The bridge has no receipt for this request."})
    payload, created, result = record
    pinned_terminal = payload.pop("_terminal_id", None)
    source = active_worker().snapshot()
    if ((pinned_terminal is not None and pinned_terminal != request_terminal.get())
            or payload["server"] != source["account_server"] or payload["login"] != str(source["account_login"])):
        raise HTTPException(status_code=404, detail={"message": "This receipt belongs to another MT5 terminal."})
    if result["status"] in ("unknown", "placed"):
        try:
            verified = active_worker().submit("trade-reconcile", "trade-reconcile", {"request": payload, "created_at": created},
                                         priority=4, supersede=False)
        except Exception:
            return result
        if verified is not None:
            return trade_receipts.finish(str(request_id), verified, reconcile=True)
    return result


@app.get("/api/v1/health")
def get_health() -> dict[str, object]:
    now = utc_milliseconds()
    available = terminals.snapshots()
    terminal_id = request_terminal.get()
    selected = next((item for item in available if item["id"] == terminal_id), None)
    mt5 = selected or mt5_worker.snapshot()
    primary_source = calendar_store.primary_source
    if calendar_store.automatic or primary_source:
        calendar = calendar_store.health()
        primary_source = calendar["source_id"] or primary_source
    else:
        calendar_source = (mt5["account_server"] if selected else None) if terminal_id else mt5["account_server"] or SERVER
        calendar = calendar_store.health(calendar_source, allow_unscoped=calendar_source == SERVER)
    return {
        "api_version": API_VERSION,
        "bridge": {
            "status": "running",
            "version": BRIDGE_VERSION,
            "started_at": started_at,
            "now": now,
            "uptime_ms": now - started_at,
        },
        "mt5": mt5,
        "mt5_terminal_id": terminal_id,
        "mt5_terminals": available,
        "calendar": calendar,
        "calendar_source_id": primary_source,
        "calendar_publishers": calendar_store.publishers(),
        "operations": source_heartbeat().snapshot(),
    }


@app.get("/api/v1/activity")
def get_activity(after: int = Query(default=0, ge=0)) -> dict[str, object]:
    return activity.after(after)


@app.get("/api/v1/market-watch")
def get_market_watch() -> dict[str, object]:
    component = "market_watch"
    heartbeat = source_heartbeat()
    token = heartbeat.begin(component, "Reading visible MT5 symbols")
    try:
        worker = active_worker()
        generation = worker.snapshot()["generation"]
        symbols = worker.submit(source_category(component), "market-watch", priority=5)
        if worker.snapshot()["generation"] != generation:
            raise Mt5UnavailableError("The MT5 connection changed during Market Watch")
    except Exception as error:
        heartbeat.fail(component, token, str(error))
        raise bridge_error(error) from error
    duration = heartbeat.succeed(component, token, len(symbols))
    return {"symbols": symbols, "observed_at": utc_milliseconds(), "duration_ms": duration, "source_generation": generation}


@app.get("/api/v1/ohlc")
def get_ohlc(
    symbol: str = Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN),
    timeframe: str = Query(pattern="^(M1|M5|M15|M30|H1|H4|D1)$"),
    start_pos: int = Query(default=0, ge=0, le=10_000_000),
    count: int = Query(default=800, ge=2, le=5000),
    before: int | None = Query(default=None, ge=1, le=253402300799),
    trend_alert: bool = False,
    focused: bool = True,
) -> dict[str, object]:
    return _read_ohlc(symbol, timeframe, start_pos, count, before, trend_alert=trend_alert, focused=focused)


@app.get("/api/v1/chart/candles")
def get_pinned_chart_candles(
    symbol: str = Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN),
    timeframe: str = Query(pattern="^(M1|M5|M15|M30|H1|H4|D1)$"),
    pane: int = Query(ge=2, le=6),
    start_pos: int = Query(default=0, ge=0, le=10_000_000),
    count: int = Query(default=800, ge=2, le=5000),
    before: int | None = Query(default=None, ge=1, le=253402300799),
    focused: bool = False,
) -> dict[str, object]:
    return _read_ohlc(symbol, timeframe, start_pos, count, before, pane=pane, focused=focused)


@app.get("/api/v1/profile/candles")
def get_profile_candles(
    symbol: Literal["USDX", "EURX", "GBPX", "JPYX", "CHFX", "AUDX", "CADX", "NZDX"],
    timeframe: Literal["M15", "M30", "H1", "H4", "D1"],
    count: int = Query(default=10, ge=2, le=64),
) -> dict[str, object]:
    if active_worker().snapshot().get("account_server") != SERVER:
        raise HTTPException(status_code=422, detail={"message": "Currency-index profile history is available on Pepperstone."})
    return _read_ohlc(symbol, timeframe, 0, count, None, background=True)


def _read_ohlc(
    symbol: str, timeframe: str, start_pos: int, count: int, before: int | None, *,
    trend_alert: bool = False,
    background: bool = False,
    allow_missing_history: bool = False,
    pane: int | None = None,
    focused: bool = True,
) -> dict[str, object]:
    if timeframe not in TIMEFRAME_NAMES:
        raise HTTPException(status_code=422, detail={"code": "invalid-timeframe", "message": timeframe})
    component = "ohlc_background" if background else "ohlc" if focused else "ohlc_pinned"
    operation_name = f"Reading {symbol} {timeframe}"
    heartbeat = source_heartbeat()
    token = heartbeat.begin(component, operation_name)
    started = perf_counter()
    older = start_pos > 0 or before is not None
    if trend_alert:
        category, priority = f"ohlc-trend:{symbol}:{timeframe}", 6
    elif background:
        category, priority = "ohlc-background", 9
    elif pane is not None:
        category = f"ohlc-pane-{'history' if older else 'live'}:{pane}"
        priority = (8 if older else 1) if focused else (9 if older else 7)
    else:
        category = "ohlc-history" if older else "ohlc-live"
        priority = (8 if older else 1) if focused else (9 if older else 7)
    try:
        worker = active_worker()
        generation = worker.snapshot()["generation"]
        try:
            page = worker.submit(
                source_category(category),
                "ohlc",
                {
                    "symbol": symbol,
                    "timeframe": timeframe,
                    "start_pos": start_pos,
                    "count": count,
                    "before": before,
                    **({"native_before": before} if background and before is not None else {}),
                },
                priority=priority,
                supersede=not (trend_alert or background),
            )
        except Exception as error:
            if not allow_missing_history or bridge_error(error).status_code != 404:
                raise
            page = {"bars": [], "start_pos": start_pos, "next_start_pos": start_pos, "has_older": False}
        if worker.snapshot()["generation"] != generation:
            raise Mt5UnavailableError("The MT5 connection changed during the candle read")
    except Exception as error:
        heartbeat.fail(component, token, str(error))
        raise bridge_error(error) from error
    bars = page["bars"]
    duration = heartbeat.succeed(component, token, len(bars))
    return {
        "symbol": symbol,
        "timeframe": timeframe,
        "bars": bars,
        "start_pos": page["start_pos"],
        "next_start_pos": page["next_start_pos"],
        "has_older": page["has_older"],
        "next_before": page.get("next_before"),
        "observed_at": utc_milliseconds(),
        "duration_ms": max(duration, round((perf_counter() - started) * 1000)),
        "source_generation": generation,
    }


CandleTimeframe = Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
CandleStart = Annotated[int, Query(ge=1, le=253402214399)]


@app.get("/api/v1/technical/candles")
def get_technical_candles(
    timeframe: CandleTimeframe,
    symbol: str = Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN),
    count: int = Query(default=800, ge=2, le=5000),
    before: int | None = Query(default=None, ge=1, le=253402300799),
) -> dict[str, object]:
    return _read_ohlc(symbol, timeframe, 0, count, before, background=True, allow_missing_history=True)


@app.get("/api/v1/daily-range")
def get_daily_range(
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    week_start: Annotated[int, Query(ge=FIRST_MONDAY, le=253401782399)],
    lots: Annotated[FiniteFloat, Query(gt=0)],
    generation: Annotated[int, Query(ge=0)],
    sizing_generation: Annotated[int | None, Query(ge=0)] = None,
    sizing_terminal: Annotated[str | None, Query(pattern=r"^[0-9a-f]{24}$")] = None,
) -> dict[str, object]:
    if (week_start - FIRST_MONDAY) % WEEK:
        raise HTTPException(status_code=422, detail={"code": "invalid-week", "message": "Select a broker Monday."})
    try:
        source = active_worker()
        sizing = terminals.workers.get(sizing_terminal) if sizing_terminal else source
        expected = generation if sizing_generation is None else sizing_generation
        if sizing is None or source.snapshot()['generation'] != generation or sizing.snapshot()['generation'] != expected:
            raise Mt5UnavailableError("The MT5 chart or sizing account changed.")
        candles = source.submit(source_category('daily-range-candles'), 'daily-range-candles',
                                dict(symbol=symbol, week_start=week_start), priority=9)
        result = sizing.submit(source_category('daily-range-estimate'), 'daily-range-estimate',
                               dict(symbol=symbol, lots=lots, **candles), priority=9)
        if source.snapshot()['generation'] != generation or sizing.snapshot()['generation'] != expected:
            raise Mt5UnavailableError("The MT5 chart or sizing account changed during the read.")
        return result
    except Exception as error:
        raise bridge_error(error) from error


@app.get("/api/v1/candle-replay")
def get_candle_replay(
    symbol: Annotated[str, Query(min_length=1, max_length=64)],
    timeframe: CandleTimeframe,
    start: CandleStart,
    generation: Annotated[int, Query(ge=0)],
    detailed: bool = False,
) -> dict[str, object]:
    if active_worker().snapshot()["generation"] != generation:
        raise bridge_error(Mt5UnavailableError("MT5 session changed before the candle read"))
    try:
        result = active_worker().submit("candle-replay", "candle-replay",
                                   dict(symbol=symbol, timeframe=timeframe, start=start, detailed=detailed),
                                   priority=8, supersede=False)
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed during the candle read")
        return result
    except Exception as error:
        raise bridge_error(error) from error


@app.get("/api/v1/reaction-history")
def get_reaction_history(
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    before: CandleStart,
    generation: Annotated[int, Query(ge=0)],
    count: Annotated[int, Query(ge=2, le=5000)] = 5000,
) -> dict[str, object]:
    try:
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed before the reaction history read")
        page = active_worker().submit("reaction-history", "ohlc",
                                 dict(symbol=symbol, timeframe="H1", count=count, start_pos=0,
                                      before=before, native_before=before),
                                 priority=9, supersede=False)
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed during the reaction history read")
        return {"bars": page["bars"], "has_older": page["has_older"]}
    except Exception as error:
        raise bridge_error(error) from error


@app.get("/api/v1/reaction-quotes")
def get_reaction_quotes(
    symbol: Annotated[str, Query(min_length=1, max_length=64)],
    start_ms: Annotated[int, Query(ge=1, le=253402214399999)],
    end_ms: Annotated[int, Query(ge=1, le=253402214399999)],
    generation: Annotated[int, Query(ge=0)],
) -> dict[str, object]:
    if not 0 < end_ms - start_ms <= 300_000:
        raise HTTPException(status_code=422, detail="Reaction quote windows must be between 1 ms and 5 minutes")
    try:
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed before the reaction quote read")
        quotes = active_worker().submit("reaction-quotes", "reaction-quotes",
                                   dict(symbol=symbol, start_ms=start_ms, end_ms=end_ms),
                                   priority=8, supersede=False)
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed during the reaction quote read")
        return {"quotes": quotes}
    except Exception as error:
        raise bridge_error(error) from error


@app.get("/api/v1/candle-ticks")
async def get_candle_ticks(
    request: Request,
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    timeframe: CandleTimeframe,
    start: CandleStart,
) -> dict[str, object]:
    return await read_candle_ticks(request, symbol, timeframe, start)


@app.get("/api/v1/candle-tick-history")
async def get_candle_tick_history(
    request: Request,
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    timeframe: CandleTimeframe,
    start: Annotated[list[CandleStart], Query(min_length=1, max_length=MAX_TICK_HISTORY_CANDLES)],
) -> dict[str, object]:
    step = STEPS[timeframe]
    candles = sorted(set(start))
    if candles[-1] - candles[0] + step > max(step, MAX_TICK_HISTORY_SECONDS):
        raise HTTPException(status_code=422, detail="Tick history requires one bounded candle window")
    return await read_candle_ticks(request, symbol, timeframe, candles[0], candles)


async def read_candle_ticks(request, symbol, timeframe, start, history=None):
    arguments = dict(symbol=symbol, timeframe=timeframe, start=start, read_id=uuid4().hex, begin=True, history=history)
    priority = 7 if history is None else 9
    try:
        while not await request.is_disconnected():
            reading = await run_in_threadpool(
                active_worker().submit, "candle-ticks", "candle-ticks", arguments, priority=priority, supersede=False,
            )
            if reading is not None:
                return reading
            arguments["begin"] = False
    except Exception as error:
        raise bridge_error(error) from error
    raise HTTPException(status_code=499, detail="Candle tick read cancelled")


def read_volume_profile_page(symbol, start, end, generation, *, priority=10, slices=False, adapter_timeout=None):
    arguments = dict(symbol=symbol, start=start, end=end, read_id=uuid4().hex, begin=True)
    if slices:
        arguments["slices"] = True
    while active_worker().snapshot()["generation"] == generation:
        result = active_worker().submit("volume-profile", "volume-profile", arguments, priority=priority, supersede=False, adapter_timeout=adapter_timeout)
        if active_worker().snapshot()["generation"] != generation:
            break
        if result is not None:
            return result
        # Synthetic reads yield to higher-priority chart work between legs.
        arguments = {**arguments, "begin": False}
    raise Mt5UnavailableError("MT5 session changed during the volume profile read")


profile_preload = VolumeProfilePreload(volume_profile_cache, read_volume_profile_page)


def read_exact_window(scope, symbol, start, end, generation, observed_until, retry, split_ticks=False):
    cached = volume_profile_cache.read_window(scope, start, end, retry, directional=split_ticks)
    if cached is not None:
        return cached
    day = start // DAY * DAY
    closed = min(end, observed_until // 60 * 60)
    if observed_until // DAY * DAY != day or closed <= start or end > day + DAY:
        return read_volume_profile_page(symbol, start, end, generation)
    prefix = volume_profile_cache.read_slices(scope, day, retry)
    if start != day and prefix is None:
        return read_volume_profile_page(symbol, start, end, generation)

    def load(first, stop):
        return read_volume_profile_page(symbol, first, stop, generation, slices=True)

    snapshot = fill_profile_slices(volume_profile_cache, scope, day, closed, load, retry=retry, directional=split_ticks)
    if closed >= end:
        return slice_profile(snapshot, start, end)
    history = ProfileHistory(start, end, [((start, closed), slice_profile(snapshot, start, closed))])
    history.add(read_volume_profile_page(symbol, closed, end, generation))
    return dict(digits=history.digits, levels=history.levels.entries(),
                missing_minutes=None if history.incomplete else 0)


@app.get("/api/v1/volume-profile")
def get_volume_profile(
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    start: CandleStart,
    end: CandleStart,
    method: Literal["ticks"] = "ticks",
    broker_offset: Annotated[int, Query(ge=-50_400, le=50_400)] = 0,
    retry: bool = False,
    split_ticks: bool = False,
) -> dict[str, object]:
    if not 0 < end - start <= MAX_PROFILE_PAGE_SECONDS or start % 60 or end % 60:
        raise HTTPException(status_code=422, detail="Volume profile requires a minute-aligned window of at most one day")
    source = active_worker().snapshot()
    generation = source["generation"]
    try:
        result = None
        if source["account_server"] and source["account_login"] is not None:
            scope = (source["account_server"], source["account_login"], symbol)
            result = read_exact_window(scope, symbol, start, end, generation, int(time()) + broker_offset, retry, split_ticks)
        if result is None:
            result = read_volume_profile_page(symbol, start, end, generation)
        if active_worker().snapshot()["generation"] != generation:
            raise Mt5UnavailableError("MT5 session changed during the volume profile read")
    except Exception as error:
        raise bridge_error(error) from error
    return {**result, "source_generation": generation, "method": method}


@app.get("/api/v1/volume-profile/range")
async def get_volume_profile_range(
    request: Request,
    symbol: Annotated[str, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)],
    start: CandleStart,
    end: CandleStart,
    broker_offset: Annotated[int, Query(ge=-50_400, le=50_400)] = 0,
    retry: bool = False,
    method: Literal["ticks"] = "ticks",
    split_ticks: bool = False,
) -> StreamingResponse:
    day = MAX_PROFILE_PAGE_SECONDS
    chart_now = int(time()) + broker_offset
    today = chart_now // day * day
    if not start < end <= today or start % 60 or end % 60:
        raise HTTPException(status_code=422, detail="Historical profiles require completed dates and minute-aligned bounds")
    source = active_worker().snapshot()
    if not source["connected"] or source["account_login"] is None:
        raise bridge_error(Mt5UnavailableError("MT5 account is unavailable"))
    generation = source["generation"]
    scope = (source["account_server"], source["account_login"], symbol)

    def prepare():
        cached = volume_profile_cache.read(scope, start, end, retry, directional=split_ticks)
        return ProfileHistory(start, end, cached)

    def read_calendar():
        return active_worker().submit("volume-profile", "volume-profile-days", dict(symbol=symbol, start=start, end=end),
                                 priority=10, supersede=False)

    def read_and_save(first, stop, known_day, empty_page):
        day_start = first // day * day
        slices = volume_profile_cache.read_slices(scope, day_start) if (retry or split_ticks) and empty_page is None else None
        if slices is not None:
            def load(slice_start, slice_stop):
                return read_volume_profile_page(symbol, slice_start, slice_stop, generation, slices=True)

            snapshot = fill_profile_slices(volume_profile_cache, scope, day_start, day_start + day, load,
                                           retry=retry, directional=split_ticks)
            return slice_profile(snapshot, first, stop)
        if empty_page is None:
            page = read_volume_profile_page(symbol, first, stop, generation)
            if known_day and not page["levels"] and page["missing_minutes"] == 0:
                page["missing_minutes"] = None
        else:
            page = empty_page
        # Commit in the same operation as the read so switching the chart
        # cannot discard a day that finished loading while the request closed.
        volume_profile_cache.write_day(scope, first, stop, page, confirmed_empty=empty_page is not None)
        return page

    def frame(history, done):
        return json.dumps({**history.snapshot(generation, done=done), "method": method}, separators=(",", ":")) + "\n"

    async def stream():
        history = await run_in_threadpool(prepare)
        if not history.pending:
            yield await run_in_threadpool(frame, history, True)
            return
        yield await run_in_threadpool(frame, history, False)
        calendar = None
        if len(history.pending) >= 7 and not await request.is_disconnected():
            try:
                calendar = await run_in_threadpool(read_calendar)
            except Exception:
                pass
        dates = calendar["days"] if calendar else []
        trading_days = set(dates)
        empty = dict(digits=calendar["digits"], missing_minutes=0, levels=[]) if dates else None
        last_update = monotonic() - 1
        for first, stop in history.pending:
            if await request.is_disconnected() or active_worker().snapshot()["generation"] != generation:
                return
            try:
                closed_day = stop - first == day and dates and dates[0] <= first <= dates[-1] and first not in trading_days
                known_day = first in trading_days and stop - first == day
                page = await run_in_threadpool(read_and_save, first, stop, known_day, empty if closed_day else None)
            except Mt5UnavailableError:
                # Leave the remaining days unprocessed so a resumed range can retry.
                history.incomplete = True
                yield await run_in_threadpool(frame, history, True)
                return
            except Exception:
                page = None
            history.add(page, window_days(first, stop))
            if monotonic() - last_update >= 1:
                yield await run_in_threadpool(frame, history, False)
                last_update = monotonic()
        yield await run_in_threadpool(frame, history, True)

    return StreamingResponse(stream(), media_type="application/x-ndjson")


@app.get("/api/v1/volume-profile/preload")
async def get_volume_profile_preload():
    source = active_worker().snapshot()
    return {"job": profile_preload.status(source), "exact_ticks": True,
            "symbol_groups": PRELOAD_SYMBOL_GROUPS if source["account_server"] == SERVER else {}}


@app.post("/api/v1/volume-profile/preload")
async def start_volume_profile_preload(
    timeout_seconds: Annotated[int | None, Query(ge=1, le=600)] = None,
    start: Annotated[int | None, Query(ge=1, le=253402214399)] = None,
    broker_offset: Annotated[int, Query(ge=-50_400, le=50_400)] = 0,
    symbol: Annotated[str | None, Query(min_length=1, max_length=64, pattern=MT5_SYMBOL_PATTERN)] = None,
):
    source = active_worker().snapshot()
    if not source["connected"] or not source["account_server"] or source["account_login"] is None:
        raise bridge_error(Mt5UnavailableError("Connect MT5 to preload exact tick history"))
    if symbol is None and source["account_server"] != SERVER:
        raise HTTPException(status_code=422, detail={"message": "Select a symbol to preload from this MT5 terminal."})
    stop = (int(time()) + broker_offset) // 60 * 60
    if start is not None and (start >= stop or start % MAX_PROFILE_PAGE_SECONDS):
        raise HTTPException(status_code=422, detail={"message": "Choose a start date before the current broker minute"})
    try:
        job = profile_preload.start(active_worker(), source, (symbol,) if symbol else PRELOAD_SYMBOLS, start, stop, broker_offset, timeout_seconds)
    except ValueError as error:
        raise HTTPException(status_code=409, detail={"message": str(error)}) from error
    return {"job": job}


@app.post("/api/v1/volume-profile/preload/{action}")
async def control_volume_profile_preload(action: Literal["pause", "resume", "cancel"],
                                         timeout_seconds: Annotated[int | None, Query(ge=1, le=600)] = None):
    try:
        return {"job": profile_preload.control(active_worker(), active_worker().snapshot(), action, timeout_seconds)}
    except ValueError as error:
        raise HTTPException(status_code=409, detail={"message": str(error)}) from error


@app.get("/api/v1/currency-activity")
def get_currency_activity(timeframe: CandleTimeframe, start: CandleStart) -> dict[str, object]:
    try:
        rows = active_worker().submit(
            "currency-activity", "currency-activity", dict(timeframe=timeframe, start=start), priority=7, supersede=False,
        )
    except Exception as error:
        raise bridge_error(error) from error
    return {"rows": rows}


@app.get("/api/v1/calendar")
def get_calendar(source_id: str | None = None, instance_id: str | None = None) -> dict[str, object]:
    if calendar_store.automatic or calendar_store.primary_source or source_id is not None or instance_id is not None:
        return calendar_store.events(source_id, instance_id)
    source_id = active_worker().snapshot()["account_server"]
    if source_id is None and request_terminal.get() is None:
        source_id = SERVER
    return calendar_store.events(source_id, allow_unscoped=source_id == SERVER)


@app.post("/api/v1/calendar/ingest")
def ingest_calendar(payload: CalendarIngestPayload) -> dict[str, object]:
    component = "calendar"
    sole_connected_source = None
    if calendar_store.automatic and calendar_store.primary_source not in (None, payload.source_id):
        connected = [terminal for terminal in terminals.snapshots() if terminal["connected"]]
        if len(connected) == 1:
            sole_connected_source = connected[0]["account_server"]
    try:
        result = calendar_store.ingest(payload.model_dump(), sole_connected_source)
    except ValueError as error:
        token = heartbeat.begin(component, f"Receiving calendar {payload.kind}")
        heartbeat.fail(component, token, str(error))
        raise HTTPException(status_code=409, detail={"code": "calendar-transfer-invalid", "message": str(error)}) from error
    if result["accepted"]:
        token = heartbeat.begin(component, f"Receiving calendar {payload.kind}")
        heartbeat.succeed(component, token, int(result["event_count"]))
    return result
