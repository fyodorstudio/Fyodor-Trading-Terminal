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

from .currency_indices import SERVER, SYMBOLS

QUOTE_MAX_AGE = 20
DISPATCH_MAX_AGE = 15
CLOCK_PROFILES = json.loads((Path(__file__).resolve().parents[3] / "config" / "broker-clock-profiles.json").read_text())


class TradeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: UUID
    login: str = Field(pattern=r"^\d{1,20}$")
    server: str = Field(min_length=1, max_length=128)
    symbol: str = Field(min_length=1, max_length=64)
    sl: FiniteFloat = Field(ge=0)
    tp: FiniteFloat = Field(ge=0)


class MarketOrder(TradeRequest):
    side: Literal["buy", "sell"]
    volume: FiniteFloat = Field(gt=0)
    comment: str = Field(default="", max_length=31)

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


def _can_trade(terminal, account):
    return terminal.trade_allowed and not terminal.tradeapi_disabled and account.trade_allowed and account.trade_expert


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
    return 10800 if start <= now < end else 7200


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


def trade_snapshot(mt5, symbol):
    terminal, account = _account(mt5)
    positions = mt5.positions_get()
    if positions is None:
        raise RuntimeError("MT5 positions are unavailable")
    info = _symbol_info(mt5, account, symbol) if symbol else None
    tick = mt5.symbol_info_tick(symbol) if info else None
    quote = None
    if tick and all(isfinite(value) for value in (tick.bid, tick.ask)):
        quote = {"bid": tick.bid, "ask": tick.ask, "digits": info.digits, "fresh": _fresh_tick(tick, account.server),
                 "price_step": info.trade_tick_size or info.point,
                 "volume_min": info.volume_min, "volume_max": info.volume_max, "volume_step": info.volume_step,
                 "buy": info.trade_mode in (1, 4), "sell": info.trade_mode in (2, 4)}
    formats = {}
    rows = []
    for position in positions:
        if position.symbol not in formats:
            position_info = mt5.symbol_info(position.symbol)
            formats[position.symbol] = (position_info.digits, position_info.trade_tick_size or position_info.point) if position_info else (8, None)
        digits, price_step = formats[position.symbol]
        rows.append({
            "ticket": str(position.ticket), "identifier": str(position.identifier), "symbol": position.symbol,
            "time": position.time, "side": "buy" if position.type == mt5.POSITION_TYPE_BUY else "sell",
            "volume": position.volume, "entry": position.price_open, "current": position.price_current,
            "sl": position.sl, "tp": position.tp, "profit": position.profit, "comment": position.comment,
            "digits": digits, "price_step": price_step,
        })
    current = mt5.account_info()
    if not current or not _matches(current, {"login": str(account.login), "server": account.server}):
        raise RuntimeError("MT5 account changed while reading positions")
    return {
        "login": str(account.login), "server": account.server, "currency": account.currency,
        "netting": account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING,
        "can_trade": _can_trade(terminal, account), "symbol": symbol, "quote": quote, "positions": rows,
    }


def _aligned(value, step):
    if step <= 0:
        return False
    ticks = Decimal(str(value)) / Decimal(str(step))
    return abs(ticks - round(ticks)) <= Decimal("0.000001")


def _stop_error(info, tick, buy, sl, tp, freeze=False):
    reference = tick.bid if buy else tick.ask
    distance = info.trade_stops_level * info.point
    freeze_distance = info.trade_freeze_level * info.point if freeze else 0
    for label, price, sign in (("S/L", sl, -1 if buy else 1), ("T/P", tp, 1 if buy else -1)):
        if not price:
            continue
        if not _aligned(price, info.trade_tick_size or info.point):
            return f"{label} must match the broker's price tick size."
        gap = (price - reference) * sign
        if gap <= 0 or (gap < distance and not isclose(gap, distance, abs_tol=info.point / 1000)):
            return f"{label} must be on the correct side of {'Bid' if buy else 'Ask'} and at least {info.trade_stops_level} points away."
        if freeze_distance and (gap <= freeze_distance or isclose(gap, freeze_distance, abs_tol=info.point / 1000)):
            return f"{label} is within the broker's freeze distance."
    return None


def _magic(request):
    # A request-specific identifier lets us find the broker result even if the adapter dies.
    return UUID(request["request_id"]).int & ((1 << 63) - 1) or 1


def _position(mt5, request):
    positions = mt5.positions_get(ticket=int(request["ticket"]))
    if positions is None:
        raise RuntimeError("Unable to verify the MT5 position")
    return next((row for row in positions if str(row.identifier) == request["identifier"] and row.symbol == request["symbol"]), None)


def submit_trade(mt5, request, created_at):
    def rejected(message, **details):
        return outcome("rejected", message, **details)

    terminal, account = _account(mt5)
    if not _matches(account, request):
        return rejected("The MT5 account changed. Review the ticket again.")
    if not _can_trade(terminal, account):
        return rejected("MT5 is blocking trading through its Python API. Check terminal and account trading permissions.")
    symbol = request["symbol"]
    info = _symbol_info(mt5, account, symbol)
    if not info or not mt5.symbol_select(symbol, True):
        return rejected("This symbol is unavailable for trading.")
    tick = mt5.symbol_info_tick(symbol)
    if not _fresh_tick(tick, account.server):
        return rejected("MT5 has no fresh Bid/Ask quote for this symbol.")

    sl, tp = request["sl"], request["tp"]
    editing = "ticket" in request
    if editing:
        position = _position(mt5, request)
        if position is None:
            return rejected("The MT5 position is no longer open.")
        if position.sl != request["previous_sl"] or position.tp != request["previous_tp"]:
            return rejected("The position levels changed in MT5. Reopen the editor to review them.")
        if (sl, tp) == (position.sl, position.tp):
            return outcome("done", "Position levels are already set.")
        buy = position.type == mt5.POSITION_TYPE_BUY
        trade = {"action": mt5.TRADE_ACTION_SLTP, "position": position.ticket, "symbol": symbol, "sl": sl, "tp": tp}
    else:
        buy = request["side"] == "buy"
        if info.trade_mode not in ((1, 4) if buy else (2, 4)):
            return rejected("The broker does not allow this order side on this symbol.")
        volume = request["volume"]
        if not info.volume_min <= volume <= info.volume_max or not _aligned(volume - info.volume_min, info.volume_step):
            return rejected(f"Volume must be {info.volume_min:g}–{info.volume_max:g} lots in {info.volume_step:g} increments.")
        # On a netting account, increasing exposure would otherwise clear existing protection.
        if account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING:
            positions = mt5.positions_get(symbol=symbol)
            if positions is None:
                return rejected("Unable to verify the existing netting position.")
            if positions and (positions[0].type == mt5.POSITION_TYPE_BUY) == buy:
                sl, tp = sl or positions[0].sl, tp or positions[0].tp
        execution = info.trade_exemode
        # Request/instant accept FOK regardless of the symbol flags. Flags 1 and 2
        # represent FOK and IOC respectively, and differ from ORDER_FILLING values.
        if execution in (0, 1) or info.filling_mode & 1:
            filling = mt5.ORDER_FILLING_FOK
        elif info.filling_mode & 2:
            filling = mt5.ORDER_FILLING_IOC
        elif execution != mt5.SYMBOL_TRADE_EXECUTION_MARKET:
            filling = mt5.ORDER_FILLING_RETURN
        else:
            return rejected("The broker has no supported market-order fill policy for this symbol.")
        trade = {"action": mt5.TRADE_ACTION_DEAL, "symbol": symbol, "volume": volume,
                 "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL, "type_filling": filling,
                 "sl": sl, "tp": tp, "comment": request["comment"], "magic": _magic(request)}
        if execution != mt5.SYMBOL_TRADE_EXECUTION_MARKET:
            trade["price"] = tick.ask if buy else tick.bid

    validated_sl = 0 if editing and sl == position.sl else sl
    validated_tp = 0 if editing and tp == position.tp else tp
    error = _stop_error(info, tick, buy, validated_sl, validated_tp, freeze=editing)
    if error:
        return rejected(error)
    check = mt5.order_check(trade)
    if check is None:
        return rejected(f"MT5 order check failed: {mt5.last_error()}")
    if check.retcode != 0:
        return rejected(f"MT5 check: {check.comment} ({check.retcode}).", retcode=check.retcode)
    terminal, account = _account(mt5)
    if not _matches(account, request) or not _can_trade(terminal, account):
        return rejected("MT5 account or trading permissions changed before submission.")
    if editing:
        latest = _position(mt5, request)
        if latest is None or (latest.sl, latest.tp) != (position.sl, position.tp):
            return rejected("The MT5 position changed before submission. Reopen the editor to review it.")
    if time() - created_at >= DISPATCH_MAX_AGE or not _fresh_tick(tick, account.server):
        return rejected("The trade request expired before submission. Review the latest quote and try again.")
    result = mt5.order_send(trade)
    if result is None:
        return outcome("unknown", f"MT5 did not confirm the result: {mt5.last_error()}")
    code = result.retcode
    details = {"retcode": code, "order": str(result.order) if result.order else None,
               "deal": str(result.deal) if result.deal else None, "volume": result.volume, "price": result.price}
    if code == mt5.TRADE_RETCODE_DONE:
        return outcome("done", "Position levels updated." if editing else "Order filled.", **details)
    if code == mt5.TRADE_RETCODE_DONE_PARTIAL and trade.get("type_filling") != mt5.ORDER_FILLING_RETURN:
        return outcome("partial", "Order partially filled.", **details)
    if code in (mt5.TRADE_RETCODE_PLACED, mt5.TRADE_RETCODE_DONE_PARTIAL):
        return outcome("placed", "Order accepted. Waiting for its final result in MT5.", **details)
    if code in (mt5.TRADE_RETCODE_TIMEOUT, mt5.TRADE_RETCODE_CONNECTION, mt5.TRADE_RETCODE_ERROR):
        return outcome("unknown", f"MT5 could not confirm the result: {result.comment} ({code}).", **details)
    return rejected(f"MT5: {result.comment} ({code}).", **details)


def reconcile_trade(mt5, request, created_at):
    _, account = _account(mt5)
    if not _matches(account, request):
        return None
    if "ticket" in request:
        position = _position(mt5, request)
        if position and (position.sl, position.tp) == (request["sl"], request["tp"]):
            return outcome("done", "Position levels verified in MT5.")
        return None

    # Include both UTC and broker wall-clock history timestamps in the search.
    first, last = int(created_at) - 86400, int(time()) + 86400
    magic = _magic(request)
    kind = mt5.ORDER_TYPE_BUY if request["side"] == "buy" else mt5.ORDER_TYPE_SELL
    orders = mt5.history_orders_get(first, last)
    order = next((row for row in orders or () if row.magic == magic and row.symbol == request["symbol"] and row.type == kind), None)
    if order is None:
        return None
    deals = mt5.history_deals_get(ticket=order.ticket)
    if not deals and order.state == mt5.ORDER_STATE_REJECTED:
        return outcome("rejected", "Order was rejected in MT5.", order=str(order.ticket))
    if deals is None:
        return None
    if order.state not in (mt5.ORDER_STATE_FILLED, mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_EXPIRED):
        return None
    fills = [deal for deal in deals if deal.symbol == request["symbol"] and deal.type == kind and deal.volume > 0]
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
