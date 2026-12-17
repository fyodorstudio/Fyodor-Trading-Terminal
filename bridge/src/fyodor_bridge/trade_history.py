from __future__ import annotations

from collections import defaultdict
from math import isclose
from time import time

from .candle_activity import candle_time
from .trading import _account, _matches, _broker_offset, opening_source

HISTORY_WINDOW = 30 * 86400


def _deal_time(deal):
    return getattr(deal, 'time_msc', 0) or deal.time * 1000


def _exit_reason(mt5, deal):
    labels = (('SL', 'Stop loss'), ('TP', 'Take profit'), ('SO', 'Stop out'),
              ('CLIENT', 'Manual · MT5 Desktop'), ('MOBILE', 'Manual · MT5 Mobile'), ('WEB', 'Manual · MT5 Web'),
              ('EXPERT', 'MT5 automation'))
    return next((label for code, label in labels if deal.reason == getattr(mt5, f'DEAL_REASON_{code}', None)), 'Unknown')


def _closed_lifecycles(mt5, deals, first, before, strategy_for):
    opening, balance = None, 0.0
    entered, exited, entry_value, exit_value, realized = 0.0, 0.0, 0.0, 0.0, 0.0
    exit_fills = []
    for deal in sorted(deals, key=lambda row: (_deal_time(row), row.ticket)):
        if deal.type not in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL) or deal.volume <= 0:
            continue
        if opening is None and deal.entry != mt5.DEAL_ENTRY_IN:
            continue
        charges = sum(getattr(deal, name, 0) for name in ('commission', 'fee'))
        result = sum(getattr(deal, name, 0) for name in ('profit', 'swap'))
        remainder = deal.volume
        if opening is not None and deal.entry in (mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY, mt5.DEAL_ENTRY_INOUT):
            volume = min(balance, remainder)
            if volume > 0:
                balance -= volume
                remainder -= volume
                realized += result + charges * volume / deal.volume
                exited += volume
                exit_value += deal.price * volume
                strategy = strategy_for(deal)
                reason = {'rollover': 'Scheduled close', 'milestone': 'SL+ milestone'}.get(strategy.get('reason')) or _exit_reason(mt5, deal)
                if strategy.get('reason') == 'ma_touch':
                    reason = f"MA price touch ({strategy['frame']})"
                elif strategy.get('frame'):
                    reason = f"MA crossover ({strategy['frame']})"
                exit_fills.append(dict(magic=str(deal.magic), reason=reason, frame=strategy.get('frame')))
                if isclose(balance, 0, abs_tol=1e-9):
                    timestamp = _deal_time(deal) / 1000
                    if first <= timestamp < before:
                        yield dict(ticket=str(opening.position_id), exit_deal=str(deal.ticket), symbol=opening.symbol,
                                   side='buy' if opening.type == mt5.DEAL_TYPE_BUY else 'sell', volume=entered,
                                   time=_deal_time(opening) / 1000, close_time=timestamp,
                                   entry=entry_value / entered, exit=exit_value / exited, profit=realized, exit_fills=exit_fills,
                                   **opening_source(mt5, opening, 'DEAL', opening.order))
                    opening, balance = None, 0.0
                    entered, exited, entry_value, exit_value, realized = 0.0, 0.0, 0.0, 0.0, 0.0
                    exit_fills = []
        if deal.entry in (mt5.DEAL_ENTRY_IN, mt5.DEAL_ENTRY_INOUT) and remainder > 1e-9:
            opening = opening if opening is not None else deal
            balance += remainder
            entered += remainder
            entry_value += remainder * deal.price
            realized += charges * remainder / deal.volume


def closed_trade_history(mt5, login, server, before=None, strategy_for=None):
    _, account = _account(mt5)
    identity = {'login': login, 'server': server}
    if not _matches(account, identity):
        raise RuntimeError('The MT5 account changed while loading closed trades.')
    now = time()
    end = before if before is not None else int(now + _broker_offset(server, now)) + 1
    first = max(0, end - HISTORY_WINDOW)
    deals = mt5.history_deals_get(candle_time(first), candle_time(end))
    if deals is None:
        raise RuntimeError('MT5 deal history is unavailable.')
    groups = defaultdict(list)
    for deal in deals:
        if deal.position_id:
            groups[deal.position_id].append(deal)
    exits = (mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY, mt5.DEAL_ENTRY_INOUT)
    rows = []
    digits = {}
    for identifier, group in groups.items():
        if not any(deal.entry in exits and first <= _deal_time(deal) / 1000 < end for deal in group):
            continue
        history = mt5.history_deals_get(position=identifier)
        if history is None:
            raise RuntimeError('MT5 position history is unavailable.')
        for row in _closed_lifecycles(mt5, history, first, end, strategy_for or (lambda _: {})):
            symbol = row['symbol']
            if symbol not in digits:
                digits[symbol] = getattr(mt5.symbol_info(symbol), 'digits', 8)
            rows.append(dict(row, digits=digits[symbol]))
    _, current = _account(mt5)
    if not _matches(current, identity):
        raise RuntimeError('The MT5 account changed while loading closed trades.')
    rows.sort(key=lambda row: (row['close_time'], int(row['exit_deal'])), reverse=True)
    return dict(identity, currency=account.currency, rows=rows, next_before=first or None)
