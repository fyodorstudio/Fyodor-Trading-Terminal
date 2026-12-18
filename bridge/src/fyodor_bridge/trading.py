from __future__ import annotations

from calendar import monthrange
from datetime import datetime, timezone
from decimal import Decimal
import json
from math import isclose, isfinite
from pathlib import Path
from time import time
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, field_validator

from .classic_clock import CLASSIC_SERVER

from .currency_indices import SERVER, SYMBOLS
from .live_strategy_rules import LiveStrategy, account_units_per_usd, uses_cash, validate_independent_prices

QUOTE_MAX_AGE = 20
DISPATCH_MAX_AGE = 15
SYMBOL_ORDER_LIMIT = 2
SYMBOL_EXPIRATION_GTC = 1
SYMBOL_EXPIRATION_DAY = 2
CLOCK_PROFILES = json.loads((Path(__file__).resolve().parents[3] / "config" / "broker-clock-profiles.json").read_text())
classic_live_offset: int | None = None


class TradeIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: UUID
    login: str = Field(pattern=r"^\d{1,20}$")
    server: str = Field(min_length=1, max_length=128)
    symbol: str = Field(min_length=1, max_length=64)


class TradeRequest(TradeIdentity):
    sl: FiniteFloat = Field(ge=0)
    tp: FiniteFloat = Field(ge=0)


class NetPositionBasis(BaseModel):
    ticket: str = Field(pattern=r"^\d{1,20}$")
    identifier: str = Field(pattern=r"^\d{1,20}$")
    side: Literal["buy", "sell"]
    entry: FiniteFloat = Field(gt=0)
    volume: FiniteFloat = Field(gt=0)
    sl: FiniteFloat = Field(ge=0)
    tp: FiniteFloat = Field(ge=0)


class NetPositionReview(BaseModel):
    position: NetPositionBasis | None = None


class MarketOrder(TradeRequest):
    side: Literal["buy", "sell"]
    volume: FiniteFloat = Field(gt=0)
    comment: str = Field(default="", max_length=31)
    strategy: LiveStrategy | None = None
    net_position: NetPositionReview | None = None

    @field_validator("comment")
    @classmethod
    def single_line(cls, value):
        if any(not character.isprintable() for character in value):
            raise ValueError("Comment must contain printable characters only")
        return value


class PositionStops(TradeRequest):
    ticket: str = Field(pattern=r"^\d{1,20}$")
    identifier: str = Field(pattern=r"^\d{1,20}$")
    previous_sl: FiniteFloat = Field(ge=0)
    previous_tp: FiniteFloat = Field(ge=0)


class PositionClose(TradeIdentity):
    ticket: str = Field(pattern=r"^\d{1,20}$")
    identifier: str = Field(pattern=r"^\d{1,20}$")
    close_side: Literal['buy', 'sell']
    volume: FiniteFloat = Field(gt=0)


class PositionBasis(BaseModel):
    entry: FiniteFloat = Field(gt=0)
    volume: FiniteFloat = Field(gt=0)
    side: Literal['buy', 'sell']


class PositionStrategyEdit(PositionStops):
    strategy: LiveStrategy
    strategy_revision: int = Field(ge=0)
    preserve_levels: bool = False
    position_basis: PositionBasis | None = None


class LimitOrder(MarketOrder):
    limit_price: FiniteFloat = Field(gt=0)


class WorkingLimitEdit(TradeRequest):
    order_ticket: str = Field(pattern=r"^\d{1,20}$")
    side: Literal["buy", "sell"]
    limit_price: FiniteFloat = Field(gt=0)
    previous_price: FiniteFloat = Field(gt=0)
    previous_sl: FiniteFloat = Field(ge=0)
    previous_tp: FiniteFloat = Field(ge=0)
    strategy: LiveStrategy | None = None
    limit_strategy_revision: int = Field(default=0, ge=0)


class WorkingLimitCancel(TradeIdentity):
    cancel_order_ticket: str = Field(pattern=r"^\d{1,20}$")
    side: Literal['buy', 'sell']


def outcome(status, message, **details):
    return {"status": status, "message": message, **details}


def _account(mt5):
    terminal = mt5.terminal_info()
    account = mt5.account_info()
    if not terminal or not terminal.connected or not account:
        raise RuntimeError("MT5 account is unavailable")
    return terminal, account


def _matches(account, request):
    return str(account.login) == request["login"] and account.server == request["server"]


def _clock_ready(server):
    return server != CLASSIC_SERVER or classic_live_offset is not None


def _trade_block(terminal, account, *, require_clock=True):
    if require_clock and not _clock_ready(account.server):
        return "Trading is paused until the EGlobalTrade-Classic clock is confirmed by live MT5 quotes."
    if not account.trade_allowed:
        return "The connected MT5 account is read-only or the broker has disabled trading."
    if not account.trade_expert:
        return "The broker blocks algorithmic trading on this MT5 account."
    if terminal.tradeapi_disabled:
        return "In MT5, open Tools → Options → Expert Advisors and uncheck ‘Disable automatic trading through the external Python API’."
    if not terminal.trade_allowed:
        return "Turn on Algo Trading in the MT5 toolbar to send orders from Fyodor. Manual MT5 trades can still work with this switch off."
    return None


def _broker_offset(server, now):
    profile = CLOCK_PROFILES.get(server)
    if profile is None:
        return 0
    date = datetime.fromtimestamp(now, timezone.utc)
    year = date.year
    rule = profile["rule"]
    if rule == "fixed":
        return profile["offsetSeconds"]

    def last_sunday(month):
        end = datetime(year, month, monthrange(year, month)[1], 1, tzinfo=timezone.utc)
        return end.timestamp() - (end.weekday() + 1) % 7 * 86400

    def sunday(month, ordinal, hour):
        first = datetime(year, month, 1, hour, tzinfo=timezone.utc)
        return first.timestamp() + ((6 - first.weekday()) % 7 + (ordinal - 1) * 7) * 86400

    start, end = (sunday(3, 2, 7), sunday(11, 1, 6)) if rule == "us-ny-close" else (last_sunday(3), last_sunday(10))
    winter = profile.get("winterOffsetSeconds", 7200)
    return winter + 3600 if start <= now < end else winter


def _fresh_tick(tick, server):
    if not tick or not (isfinite(tick.ask) and isfinite(tick.bid) and 0 < tick.bid <= tick.ask):
        return False
    now = time()
    age = now + _broker_offset(server, now) - tick.time_msc / 1000
    return -5 <= age <= QUOTE_MAX_AGE


def _symbol_info(mt5, account, symbol):
    if account.server == SERVER and symbol in SYMBOLS:
        return None
    return mt5.symbol_info(symbol)


def _format_info(info):
    return {"digits": info.digits, "price_step": info.trade_tick_size or info.point,
            "tick_profit": info.trade_tick_value_profit, "tick_loss": info.trade_tick_value_loss} if info else {
                "digits": 8, "price_step": None, "tick_profit": None, "tick_loss": None}


def _limit_time(info):
    if not info.order_mode & SYMBOL_ORDER_LIMIT:
        return None
    if info.expiration_mode & SYMBOL_EXPIRATION_GTC:
        return "day" if info.order_gtc_mode else "gtc"
    return "day" if info.expiration_mode & SYMBOL_EXPIRATION_DAY else None


def opening_source(mt5, row, kind, order):
    reason = getattr(row, 'reason', None)
    source = next((label for code, label in (('CLIENT', 'desktop'), ('MOBILE', 'mobile'), ('WEB', 'web'),
                                              ('EXPERT', 'automation'))
                   if reason is not None and reason == getattr(mt5, f'{kind}_REASON_{code}', None)), 'unknown')
    return {'opened_from': source, 'opening_magic': str(getattr(row, 'magic', 0)), 'opening_order': str(order)}


def trade_snapshot(mt5, symbol):
    terminal, account = _account(mt5)
    positions = mt5.positions_get()
    if positions is None:
        raise RuntimeError("MT5 positions are unavailable")
    orders = mt5.orders_get()
    info = _symbol_info(mt5, account, symbol) if symbol else None
    tick = mt5.symbol_info_tick(symbol) if info else None
    quote = None
    if tick and all(isfinite(value) for value in (tick.bid, tick.ask)):
        quote = {**_format_info(info), "bid": tick.bid, "ask": tick.ask, "fresh": _fresh_tick(tick, account.server),
                 "limit_time": _limit_time(info), "stop_distance": info.trade_stops_level * info.point,
                 "freeze_distance": info.trade_freeze_level * info.point,
                 "volume_min": info.volume_min, "volume_max": info.volume_max, "volume_step": info.volume_step,
                 "buy": info.trade_mode in (1, 4), "sell": info.trade_mode in (2, 4)}
    formats = {symbol: _format_info(info)} if info else {}

    def format_symbol(name):
        if name not in formats:
            formats[name] = _format_info(mt5.symbol_info(name))
        return formats[name]

    rows = []
    fresh_quotes = {symbol: _fresh_tick(tick, account.server)}
    for position in positions:
        if position.symbol not in fresh_quotes:
            fresh_quotes[position.symbol] = _fresh_tick(mt5.symbol_info_tick(position.symbol), account.server)
        rows.append({
            "ticket": str(position.ticket), "identifier": str(position.identifier), "symbol": position.symbol,
            "time": position.time, "side": "buy" if position.type == mt5.POSITION_TYPE_BUY else "sell",
            "volume": position.volume, "entry": position.price_open, "current": position.price_current,
            "sl": position.sl, "tp": position.tp, "profit": position.profit, "comment": position.comment,
            "close_quote_fresh": fresh_quotes[position.symbol],
            **opening_source(mt5, position, 'POSITION', position.identifier),
            **format_symbol(position.symbol),
        })
    pending = [{"ticket": str(order.ticket), "symbol": order.symbol, "time": order.time_setup,
                "side": "buy" if order.type == mt5.ORDER_TYPE_BUY_LIMIT else "sell", "volume": order.volume_current,
                "entry": order.price_open, "current": order.price_current, "sl": order.sl, "tp": order.tp,
                "comment": order.comment, **opening_source(mt5, order, 'ORDER', order.ticket), **format_symbol(order.symbol)}
               for order in orders or () if order.type in (mt5.ORDER_TYPE_BUY_LIMIT, mt5.ORDER_TYPE_SELL_LIMIT)]
    current = mt5.account_info()
    if not current or not _matches(current, {"login": str(account.login), "server": account.server}):
        raise RuntimeError("MT5 account changed while reading positions")
    metrics = {}
    for field in ("balance", "equity", "margin", "margin_free", "margin_level"):
        value = getattr(current, field, None)
        metrics[field] = value if isinstance(value, (int, float)) and isfinite(value) else None
    digits = getattr(current, "currency_digits", None)
    block = _trade_block(terminal, account)
    return {
        "login": str(account.login), "server": account.server, "currency": account.currency,
        "account_metrics": metrics, "currency_digits": digits if isinstance(digits, int) else 2,
        "netting": account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING,
        "can_trade": not block, "can_cancel_order": not _trade_block(terminal, account, require_clock=False),
        "trade_block": block, "symbol": symbol, "quote": quote, "positions": rows,
        "limits": pending if orders is not None else None,
    }


def _aligned(value, step):
    if step <= 0:
        return False
    ticks = Decimal(str(value)) / Decimal(str(step))
    return abs(ticks - round(ticks)) <= Decimal("0.000001")


def _stop_error(info, reference, buy, sl, tp, label, freeze=False):
    distance = info.trade_stops_level * info.point
    freeze_distance = info.trade_freeze_level * info.point if freeze else 0
    for field, price, sign in (("S/L", sl, -1 if buy else 1), ("T/P", tp, 1 if buy else -1)):
        if not price:
            continue
        if not _aligned(price, info.trade_tick_size or info.point):
            return f"{field} must match the broker's price tick size."
        gap = (price - reference) * sign
        if gap <= 0 or (gap < distance and not isclose(gap, distance, abs_tol=info.point / 1000)):
            return f"{field} must be on the correct side of {label} and at least {info.trade_stops_level} points away."
        if freeze_distance and (gap <= freeze_distance or isclose(gap, freeze_distance, abs_tol=info.point / 1000)):
            return f"{field} is within the broker's freeze distance."
    return None


def _magic(request):
    # A request-specific identifier lets us find the broker result even if the adapter dies.
    return UUID(request["request_id"]).int & ((1 << 63) - 1) or 1


def _position(mt5, request):
    positions = mt5.positions_get(ticket=int(request["ticket"]))
    if positions is None:
        raise RuntimeError("Unable to verify the MT5 position")
    return next((row for row in positions if str(row.identifier) == request["identifier"] and row.symbol == request["symbol"]), None)


def _matches_net_position(mt5, positions, expected):
    if positions is None:
        return False
    if expected is None:
        return not positions
    if len(positions) != 1:
        return False
    row = positions[0]
    side = 'buy' if row.type == mt5.POSITION_TYPE_BUY else 'sell'
    return (str(row.ticket), str(row.identifier), side, row.price_open, row.volume, row.sl, row.tp) == (
        expected['ticket'], expected['identifier'], expected['side'], expected['entry'], expected['volume'], expected['sl'], expected['tp'])


def _limit_entry_error(info, tick, buy, entry):
    if not _aligned(entry, info.trade_tick_size or info.point):
        return "Limit entry must match the broker's price tick size."
    gap = tick.ask - entry if buy else entry - tick.bid
    distance = info.trade_stops_level * info.point
    if gap <= 0 or (gap < distance and not isclose(gap, distance, abs_tol=info.point / 1000)):
        return f"Limit entry must be {'below Ask' if buy else 'above Bid'} by at least {info.trade_stops_level} points."
    return None


def _working_limit(mt5, request, *, history=False):
    read = mt5.history_orders_get if history else mt5.orders_get
    ticket = int(request.get('cancel_order_ticket') or request['order_ticket'])
    orders = read(ticket=ticket)
    if orders is None:
        raise RuntimeError("Unable to verify the MT5 limit order.")
    kind = mt5.ORDER_TYPE_BUY_LIMIT if request["side"] == "buy" else mt5.ORDER_TYPE_SELL_LIMIT
    return next((row for row in orders if row.ticket == ticket and row.symbol == request["symbol"]
                 and row.type == kind), None)


def _cancel_result(mt5, request):
    order = _working_limit(mt5, request, history=True)
    if order is None:
        return None
    ticket = request['cancel_order_ticket']
    if order.state == mt5.ORDER_STATE_CANCELED:
        message = 'Limit order canceled.'
        if 0 < order.volume_current < order.volume_initial:
            message = 'Remaining limit volume canceled. Manage the filled volume under open positions.'
        return outcome('done', message, order=ticket)
    if order.state == mt5.ORDER_STATE_FILLED:
        return outcome('rejected', 'The limit order filled before cancellation. Check open positions.', order=ticket)
    if order.state in (mt5.ORDER_STATE_EXPIRED, mt5.ORDER_STATE_REJECTED):
        return outcome('rejected', 'The limit order is no longer working.', order=ticket)
    return None


def _cancel_limit(mt5, request, created_at):
    order = _working_limit(mt5, request)
    if order is None:
        return _cancel_result(mt5, request) or outcome('rejected', 'The limit order is no longer working.')
    terminal, account = _account(mt5)
    if not _matches(account, request):
        return outcome('rejected', 'The MT5 account changed before cancellation.')
    if block := _trade_block(terminal, account, require_clock=False):
        return outcome('rejected', block)
    if time() - created_at >= DISPATCH_MAX_AGE:
        return outcome('rejected', 'The cancel request expired. Review the latest order and try again.')
    result = mt5.order_send({'action': mt5.TRADE_ACTION_REMOVE, 'order': order.ticket})
    if result is None:
        return outcome('unknown', 'MT5 did not confirm cancellation. Check the order in MT5.')
    code = result.retcode
    if code == mt5.TRADE_RETCODE_DONE:
        message = ('Remaining limit volume canceled. Manage the filled volume under open positions.'
                   if order.volume_current < order.volume_initial else 'Limit order canceled.')
        return outcome('done', message, order=request['cancel_order_ticket'], retcode=code)
    if code in (mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_TIMEOUT, mt5.TRADE_RETCODE_CONNECTION, mt5.TRADE_RETCODE_ERROR):
        return outcome('unknown', f'MT5 has not confirmed cancellation ({code}). Check the order in MT5.', retcode=code)
    return _cancel_result(mt5, request) or outcome('rejected', f'MT5: {result.comment} ({code}).', retcode=code)


def _limit_terms(order):
    return order.price_open, order.sl, order.tp


def _limit_order_version(order):
    return _limit_terms(order), order.type_time, order.time_expiration


def _market_filling(mt5, info):
    if info.trade_exemode in (0, 1) or info.filling_mode & 1:
        return mt5.ORDER_FILLING_FOK
    if info.filling_mode & 2:
        return mt5.ORDER_FILLING_IOC
    if info.trade_exemode != mt5.SYMBOL_TRADE_EXECUTION_MARKET:
        return mt5.ORDER_FILLING_RETURN
    return None


def _milestone_can_close(position, tick, buy, stop):
    direction = 1 if buy else -1
    price = tick.bid if buy else tick.ask
    return ((price - stop) * direction <= 0
            and not (position.sl and (price - position.sl) * direction <= 0)
            and not (position.tp and (price - position.tp) * direction >= 0))


def submit_trade(mt5, request, created_at, before_send=None, *, working_limit_strategy=None):
    def rejected(message, **details):
        return outcome("rejected", message, **details)

    terminal, account = _account(mt5)
    if not _matches(account, request):
        return rejected("The MT5 account changed. Review the ticket again.")
    if 'cancel_order_ticket' in request:
        return _cancel_limit(mt5, request, created_at)
    if block := _trade_block(terminal, account):
        return rejected(block)
    if request.get('strategy') and uses_cash(request['strategy']['settings']) and not account_units_per_usd(account.currency):
        return rejected('Dollar strategy settings require a USD or CNT account.')
    symbol = request["symbol"]
    info = _symbol_info(mt5, account, symbol)
    if not info or not mt5.symbol_select(symbol, True):
        return rejected("This symbol is unavailable for trading.")
    tick = mt5.symbol_info_tick(symbol)
    if not _fresh_tick(tick, account.server):
        return rejected("MT5 has no fresh Bid/Ask quote for this symbol.")

    sl, tp = request.get('sl', 0), request.get('tp', 0)
    entry = request.get("limit_price")
    manual_close = 'close_side' in request
    closing = manual_close or 'close_magic' in request
    editing = "ticket" in request and not closing
    editing_limit = "order_ticket" in request
    net_review = request.get('net_position')
    netting = account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING
    if net_review is not None and (not netting or entry is not None):
        return rejected('The reviewed net position no longer applies. Review the ticket again.')
    register = True
    if closing:
        position = _position(mt5, request)
        expected_side = (mt5.POSITION_TYPE_BUY if request['close_side'] == 'buy' else mt5.POSITION_TYPE_SELL
                         ) if manual_close else request['position_type']
        if position is None or position.type != expected_side or position.volume != request['volume']:
            return rejected("The MT5 position changed before closing.")
        buy = position.type != mt5.POSITION_TYPE_BUY
        filling = _market_filling(mt5, info)
        if filling is None:
            return rejected("The broker has no supported fill policy for closing this position.")
        comment = ('Fyodor manual close' if manual_close else
                   {'rollover': 'Fyodor scheduled close', 'milestone': 'Fyodor SL+ exit',
                    'ma_touch': 'Fyodor MA touch'}.get(request.get('close_reason'), 'Fyodor MA exit'))
        trade = {"action": mt5.TRADE_ACTION_DEAL, "position": position.ticket, "symbol": symbol,
                 "volume": position.volume, "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL,
                 "type_filling": filling, "magic": _magic(request) if manual_close else request['close_magic'],
                 "comment": comment}
        if info.trade_exemode != mt5.SYMBOL_TRADE_EXECUTION_MARKET:
            trade['price'] = tick.ask if buy else tick.bid
    elif editing:
        position = _position(mt5, request)
        if position is None:
            return rejected("The MT5 position is no longer open.")
        if position.sl != request["previous_sl"] or position.tp != request["previous_tp"]:
            return rejected("The position levels changed in MT5. Reopen the editor to review them.")
        if (sl, tp) == (position.sl, position.tp):
            return outcome("done", "Position levels are already set.")
        buy = position.type == mt5.POSITION_TYPE_BUY
        trade = {"action": mt5.TRADE_ACTION_SLTP, "position": position.ticket, "symbol": symbol, "sl": sl, "tp": tp}
    elif editing_limit:
        order = _working_limit(mt5, request)
        if order is None:
            return rejected("The MT5 limit order is no longer working.")
        if _limit_terms(order) != (request["previous_price"], request["previous_sl"], request["previous_tp"]):
            return rejected("The limit order changed in MT5. Reopen the editor to review it.")
        if request.get('unfilled_limit') and order.volume_current != order.volume_initial:
            return rejected('The limit has partially filled. Edit the open position separately.')
        if _limit_terms(order) == (entry, sl, tp):
            return outcome("done", "Limit order already has those levels.", order=request["order_ticket"])
        if account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING and (not sl or not tp):
            return rejected("Netting limit orders need both SL and TP because a fill can replace position levels.")
        buy = request["side"] == "buy"
        if error := _limit_entry_error(info, tick, buy, entry):
            return rejected(error)
        trade = {"action": mt5.TRADE_ACTION_MODIFY, "order": order.ticket, "price": entry, "sl": sl, "tp": tp,
                 "type_time": order.type_time, "expiration": order.time_expiration}
    else:
        buy = request["side"] == "buy"
        if info.trade_mode not in ((1, 4) if buy else (2, 4)):
            return rejected("The broker does not allow this order side on this symbol.")
        volume = request["volume"]
        if not info.volume_min <= volume <= info.volume_max or not _aligned(volume - info.volume_min, info.volume_step):
            return rejected(f"Volume must be {info.volume_min:g}–{info.volume_max:g} lots in {info.volume_step:g} increments.")
        # On a netting account, increasing exposure would otherwise clear existing protection.
        if netting and entry is not None:
            if request.get('strategy') and not request['strategy'].get('independentSl'):
                return rejected("Strategy limit orders require MT5 hedging mode.")
            if not sl or not tp:
                return rejected("Netting limit orders need both SL and TP because a fill can replace position levels.")
        if entry is None and netting:
            positions = mt5.positions_get(symbol=symbol)
            if positions is None:
                return rejected("Unable to verify the existing netting position.")
            if net_review is not None and not _matches_net_position(mt5, positions, net_review.get('position')):
                return rejected('The net position changed. Review the ticket again.')
            if positions and (positions[0].type == mt5.POSITION_TYPE_BUY) == buy:
                sl, tp = ((positions[0].sl, positions[0].tp) if request.get('strategy') else
                          (sl or positions[0].sl, tp or positions[0].tp))
            register = not positions
        execution = info.trade_exemode
        # Request/instant accept FOK regardless of the symbol flags. Flags 1 and 2
        # represent FOK and IOC respectively, and differ from ORDER_FILLING values.
        if entry is not None:
            limit_time = _limit_time(info)
            if limit_time is None:
                return rejected("The broker does not support limit orders with an available expiration for this symbol.")
            if error := _limit_entry_error(info, tick, buy, entry):
                return rejected(error)
            filling = mt5.ORDER_FILLING_RETURN
        else:
            filling = _market_filling(mt5, info)
            if filling is None:
                return rejected("The broker has no supported market-order fill policy for this symbol.")
        trade = {"action": mt5.TRADE_ACTION_DEAL, "symbol": symbol, "volume": volume,
                 "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, "type_filling": filling,
                 "sl": sl, "tp": tp, "comment": request["comment"], "magic": _magic(request)}
        if entry is not None:
            expiration = mt5.ORDER_TIME_GTC if info.expiration_mode & SYMBOL_EXPIRATION_GTC else mt5.ORDER_TIME_DAY
            trade.update(action=mt5.TRADE_ACTION_PENDING, price=entry, type_time=expiration,
                         type=mt5.ORDER_TYPE_BUY_LIMIT if buy else mt5.ORDER_TYPE_SELL_LIMIT)
        elif execution != mt5.SYMBOL_TRADE_EXECUTION_MARKET:
            trade["price"] = tick.ask if buy else tick.bid

    validated_sl = 0 if closing or (editing and sl == position.sl) else sl
    validated_tp = 0 if closing or (editing and tp == position.tp) else tp
    reference = entry if entry is not None else (tick.bid if buy else tick.ask)
    reference_label = "the limit entry" if entry is not None else ("Bid" if buy else "Ask")
    error = _stop_error(info, reference, buy, validated_sl, validated_tp, reference_label, freeze=editing)
    if error:
        return rejected(error)
    check = mt5.order_check(trade)
    if check is None:
        return rejected(f"MT5 order check failed: {mt5.last_error()}")
    if check.retcode != 0:
        return rejected(f"MT5 check: {check.comment} ({check.retcode}).", retcode=check.retcode)
    terminal, account = _account(mt5)
    if not _matches(account, request):
        return rejected("The MT5 account changed before submission.")
    if block := _trade_block(terminal, account):
        return rejected(block)
    if editing:
        latest = _position(mt5, request)
        if latest is None or (latest.sl, latest.tp) != (position.sl, position.tp):
            return rejected("The MT5 position changed before submission. Reopen the editor to review it.")
        if 'stop_basis' in request and [latest.price_open, latest.volume, latest.type] != request['stop_basis']:
            return rejected('The MT5 fill changed before the stop update. Review the position.')
    if closing:
        latest = _position(mt5, request)
        if latest is None or latest.type != position.type or latest.volume != position.volume:
            return rejected("The MT5 position changed before closing.")
    if editing_limit:
        latest_order = _working_limit(mt5, request)
        if latest_order is None or _limit_order_version(latest_order) != _limit_order_version(order):
            return rejected("The MT5 limit order changed before submission. Reopen the editor to review it.")
        if request.get('unfilled_limit') and latest_order.volume_current != latest_order.volume_initial:
            return rejected('The limit has partially filled. Edit the open position separately.')
    latest_tick = mt5.symbol_info_tick(symbol)
    if time() - created_at >= DISPATCH_MAX_AGE or not _fresh_tick(latest_tick, account.server):
        return rejected("The trade request expired before submission. Review the latest quote and try again.")
    if 'milestone_stop' in request and (latest.price_open != request['position_entry'] or
            not _milestone_can_close(latest, latest_tick, not buy, request['milestone_stop'])):
        return rejected('The quote or position changed before the SL+ exit. Waiting for the next eligible quote.')
    if entry is not None and (error := _limit_entry_error(info, latest_tick, buy, entry)):
        return rejected(error)
    if entry is None:
        reference = latest_tick.bid if buy else latest_tick.ask
        if error := _stop_error(info, reference, buy, validated_sl, validated_tp, reference_label, freeze=editing):
            return rejected(error)
    if net_review is not None:
        if account.margin_mode == mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING or not _matches_net_position(
                mt5, mt5.positions_get(symbol=symbol), net_review.get('position')):
            return rejected('The net position changed before submission. Review the ticket again.')
    elif register and entry is None and not closing and not editing and request.get('strategy') and \
            account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING and mt5.positions_get(symbol=symbol) != ():
        return rejected('The net position changed before submission. Review the ticket again.')
    milestone_strategy = None
    if working_limit_strategy and editing_limit and entry != latest_order.price_open:
        milestone_strategy = working_limit_strategy
        milestone_volume = latest_order.volume_current
    elif register and not (closing or editing or editing_limit):
        milestone_strategy = request.get('strategy')
        milestone_volume = volume
    if milestone_strategy and milestone_strategy.get('independentSl'):
        milestone_entry = entry if entry is not None else trade.get('price', latest_tick.ask if buy else latest_tick.bid)
        try:
            validate_independent_prices(info, symbol, milestone_entry, milestone_volume, milestone_strategy['settings'],
                                        1 if buy else -1, account_units_per_usd(account.currency))
        except (ValueError, ArithmeticError) as error:
            return rejected(str(error))
    if before_send is not None and (message := before_send(trade, register)):
        return rejected(message)
    result = mt5.order_send(trade)
    if result is None:
        return outcome("unknown", f"MT5 did not confirm the result: {mt5.last_error()}")
    code = result.retcode
    details = {"retcode": code, "order": str(result.order) if result.order else None,
               "deal": str(result.deal) if result.deal else None, "volume": result.volume, "price": result.price}
    if editing_limit and code == mt5.TRADE_RETCODE_DONE:
        return outcome("done", "Limit order updated.", retcode=code, order=request["order_ticket"])
    if editing_limit and code == mt5.TRADE_RETCODE_PLACED:
        return outcome("placed", "MT5 accepted the edit. Check the order for the final levels.", order=request["order_ticket"])
    if entry is not None and not editing_limit and code in (mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL):
        if not (result.order or result.deal):
            return outcome("placed", "MT5 accepted the limit request. Check its order ticket in MT5.", **details)
        return outcome("done", "Limit order accepted by MT5.", **details)
    if code == mt5.TRADE_RETCODE_DONE:
        return outcome("done", "Position closed." if closing else "Position levels updated." if editing else "Order filled.", **details)
    if code == mt5.TRADE_RETCODE_DONE_PARTIAL and trade.get("type_filling") != mt5.ORDER_FILLING_RETURN:
        return outcome("partial", "Position partially closed." if closing else "Order partially filled.", **details)
    if code in (mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_DONE_PARTIAL):
        return outcome("placed", "Order accepted. Waiting for its final result in MT5.", **details)
    if code in (mt5.TRADE_RETCODE_TIMEOUT, mt5.TRADE_RETCODE_CONNECTION, mt5.TRADE_RETCODE_ERROR):
        return outcome("unknown", f"MT5 could not confirm the result: {result.comment} ({code}).", **details)
    return rejected(f"MT5: {result.comment} ({code}).", **details)


def reconcile_close(mt5, request, order_ticket=None):
    magic = _magic(request)
    deals = mt5.history_deals_get(position=int(request['identifier']))
    expected_kind = mt5.DEAL_TYPE_SELL if request['close_side'] == 'buy' else mt5.DEAL_TYPE_BUY
    fills = [deal for deal in deals or () if deal.magic == magic and deal.symbol == request['symbol'] and
             deal.entry == mt5.DEAL_ENTRY_OUT and deal.type == expected_kind and deal.volume > 0]
    volume = sum(deal.volume for deal in fills)
    if volume + 1e-9 >= request['volume']:
        status = 'done'
    else:
        if deals is None:
            return None
        orders = (mt5.history_orders_get(ticket=int(order_ticket)) if order_ticket else
                  mt5.history_orders_get(position=int(request['identifier'])))
        finished = (mt5.ORDER_STATE_FILLED, mt5.ORDER_STATE_REJECTED, mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_EXPIRED)
        if not any(order.magic == magic and order.state in finished for order in orders or ()):
            return None
        if not volume:
            return outcome('rejected', 'MT5 ended the close request without a fill.')
        status = 'partial'
    last = max(fills, key=lambda deal: (deal.time_msc, deal.ticket))
    return outcome(status, 'Close verified in MT5.' if status == 'done' else 'Partial close verified in MT5.',
                   volume=volume, price=sum(deal.price * deal.volume for deal in fills) / volume,
                   order=str(last.order), deal=str(last.ticket))


def reconcile_trade(mt5, request, created_at):
    _, account = _account(mt5)
    if not _matches(account, request):
        return None
    if 'close_side' in request:
        return reconcile_close(mt5, request)
    if 'cancel_order_ticket' in request:
        return _cancel_result(mt5, request)
    if "order_ticket" in request:
        order = _working_limit(mt5, request) or _working_limit(mt5, request, history=True)
        if order and _limit_terms(order) == (request["limit_price"], request["sl"], request["tp"]):
            return outcome("done", "Updated limit levels verified in MT5.", order=request["order_ticket"])
        return None
    if "ticket" in request:
        position = _position(mt5, request)
        if position and (position.sl, position.tp) == (request["sl"], request["tp"]):
            return outcome("done", "Position levels verified in MT5.")
        return None

    # Include both UTC and broker wall-clock history timestamps in the search.
    first, last = int(created_at) - 86400, int(time()) + 86400
    magic = _magic(request)
    buy = request["side"] == "buy"
    deal_kind = mt5.DEAL_TYPE_BUY if buy else mt5.DEAL_TYPE_SELL
    limit = "limit_price" in request
    kind = ((mt5.ORDER_TYPE_BUY_LIMIT if buy else mt5.ORDER_TYPE_SELL_LIMIT) if limit
            else (mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL))

    def matches_order(row):
        return row.magic == magic and row.symbol == request["symbol"] and row.type == kind

    if limit:
        active = next((row for row in mt5.orders_get(symbol=request["symbol"]) or () if matches_order(row)), None)
        if active is not None:
            return outcome("done", "Working limit order verified in MT5.", order=str(active.ticket))
    orders = mt5.history_orders_get(first, last)
    order = next((row for row in orders or () if matches_order(row)), None)
    if order is None:
        return None
    deals = mt5.history_deals_get(ticket=order.ticket)
    if not deals and order.state == mt5.ORDER_STATE_REJECTED:
        return outcome("rejected", "Order was rejected in MT5.", order=str(order.ticket))
    if deals is None:
        return None
    if order.state not in (mt5.ORDER_STATE_FILLED, mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_EXPIRED):
        return None
    fills = [deal for deal in deals if deal.symbol == request["symbol"] and deal.type == deal_kind and deal.volume > 0]
    if not fills:
        if order.state != mt5.ORDER_STATE_FILLED and order.volume_current == order.volume_initial:
            return outcome("rejected", "Order ended without a fill in MT5.", order=str(order.ticket))
        return None
    volume = sum(deal.volume for deal in fills)
    if not isclose(volume, order.volume_initial - order.volume_current) and not isclose(volume, order.volume_initial):
        return None
    status = "done" if isclose(volume, request["volume"]) else "partial"
    return outcome(status, "Fill verified in MT5." if status == "done" else "Partial fill verified in MT5.",
                   volume=volume, price=sum(deal.price * deal.volume for deal in fills) / volume, order=str(order.ticket))
