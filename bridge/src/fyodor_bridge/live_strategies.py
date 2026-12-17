from __future__ import annotations

import json
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import sqlite3
from time import time
from uuid import uuid4

import numpy as np

from .candle_activity import read_ticks
from .live_strategy_rules import (FRAME_SECONDS, account_units_per_usd, active_rollover_cutoff, fixed_level, latest_ma,
                                  independent_milestone, level_amount, ma_crosses, milestone_stop,
                                  pending_milestone_levels, same_reached_milestones, uses_cash, validate_independent_prices)
from .market_data import TIMEFRAME_NAMES
from .trading import (QUOTE_MAX_AGE, _account, _broker_offset, _clock_ready, _fresh_tick, _limit_terms, _magic, _matches,
                      _milestone_can_close, _position, _trade_block, _working_limit,
                      outcome, reconcile_close, reconcile_trade, submit_trade, trade_snapshot)
from .trade_history import closed_trade_history

TRAIL_PAGE_SECONDS = 30 * 60
TRAIL_PAGES_PER_PASS = 4
STOP_VERIFICATION_SECONDS = 20
TRAIL_STATE_FIELDS = ('baseline', 'best', 'trail_since', 'trail_cursor', 'trail_basis', 'sl_retry_at', 'trail_after',
                      'milestone_stop', 'milestone_steps', 'milestone_trigger', 'milestone_retry_at')


class LiveStrategies:
    """Runs on the serialized MT5 adapter, including when the dock is closed."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.lock_root = path.with_suffix('.accounts')
        with self.db:
            self.db.execute('''CREATE TABLE IF NOT EXISTS live_strategy (
                server TEXT, login TEXT, kind TEXT, id TEXT, data TEXT,
                PRIMARY KEY (server, login, kind, id))''')
        self.ma_cache = {}
        self.ma_touch_samples = {}

    @contextmanager
    def _account_write(self, scope, *, timeout=0):
        # The reservation uses a separate file so history reads and other accounts can proceed.
        self.lock_root.mkdir(parents=True, exist_ok=True)
        key = sha256(json.dumps(scope).encode()).hexdigest()
        lock = sqlite3.connect(self.lock_root / f'{key}.sqlite3', timeout=timeout)
        try:
            try:
                lock.execute('BEGIN IMMEDIATE')
            except sqlite3.OperationalError as error:
                if error.sqlite_errorcode not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                    raise
                yield False
            else:
                yield True
        finally:
            lock.close()

    def _get(self, scope, kind, key):
        row = self.db.execute('SELECT data FROM live_strategy WHERE server=? AND login=? AND kind=? AND id=?',
                              (*scope, kind, key)).fetchone()
        return json.loads(row[0]) if row else None

    def _rows(self, scope, kind):
        return {key: json.loads(data) for key, data in self.db.execute(
            'SELECT id, data FROM live_strategy WHERE server=? AND login=? AND kind=?', (*scope, kind))}

    def _put(self, scope, kind, key, state):
        with self.db:
            self.db.execute('INSERT OR REPLACE INTO live_strategy VALUES (?, ?, ?, ?, ?)',
                            (*scope, kind, key, json.dumps(state, allow_nan=False)))

    def _remove(self, scope, kind, key):
        with self.db:
            self.db.execute('DELETE FROM live_strategy WHERE server=? AND login=? AND kind=? AND id=?', (*scope, kind, key))

    @staticmethod
    def _scope(account):
        return account.server, str(account.login)

    @staticmethod
    def _side(mt5, position):
        return 'buy' if position.type == mt5.POSITION_TYPE_BUY else 'sell'

    @staticmethod
    def _trail_basis(position, state):
        cash = state['strategy']['settings']['stop']['unit'] != 'pips'
        return [position.price_open, position.volume if cash else None]

    @staticmethod
    def _priced_strategy(strategy, info, position, direction, units_per_usd, *, sl=None, tp=None):
        if info is None:
            return strategy
        settings = dict(strategy['settings'])
        for field, price in (('stop', sl), ('target', tp)):
            if price is None:
                continue
            distance = settings[field]
            try:
                amount = level_amount(info, position, direction, price, distance['unit'],
                                      profit=field == 'target', units_per_usd=units_per_usd)
            except (ValueError, ArithmeticError):
                # Exact broker prices remain usable when cash estimates are temporarily unavailable.
                continue
            settings[field] = dict(distance, amount=amount)
        return dict(strategy, settings=settings)

    @staticmethod
    def _unfilled_entry(mt5, entry, magic):
        orders = mt5.history_orders_get(ticket=int(entry['order']))
        return any(str(order.magic) == magic and order.state in (
            mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_REJECTED, mt5.ORDER_STATE_EXPIRED)
            and order.volume_current == order.volume_initial for order in orders or ())

    def _status(self, scope, key, state, message):
        if state.get('status') != message:
            state['status'] = message
            self._put(scope, 'position', key, state)

    def _attach(self, mt5, scope, position):
        identifier = str(position.identifier)
        state = self._get(scope, 'position', identifier)
        if state is not None:
            return state
        if not _clock_ready(scope[0]):
            return None
        account = mt5.account_info()
        if not account or self._scope(account) != scope:
            return None
        override = self._get(scope, 'limit', identifier)
        if override and override.get('pending'):
            return None
        pending = (override if override and override.get('strategy') else
                   self._get(scope, 'entry', str(getattr(position, 'magic', 0))))
        if pending is None or pending['symbol'] != position.symbol or pending['side'] != self._side(mt5, position):
            return None
        if pending.get('order') and pending['order'] != identifier:
            return None
        if account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING and not pending.get('order'):
            # A lost reply leaves only the request magic. Verify it belongs to the order that created this net position.
            opening = mt5.history_orders_get(ticket=int(identifier))
            if not any(order.magic == position.magic for order in opening or ()):
                return None
        if position.time + 2 < pending['since'] + _broker_offset(scope[0], pending['since']):
            return None
        units_per_usd = account_units_per_usd(account.currency)
        direction = 1 if pending['side'] == 'buy' else -1
        strategy = self._priced_strategy(pending['strategy'], mt5.symbol_info(position.symbol), position, direction, units_per_usd,
                                        sl=position.sl, tp=position.tp)
        state = dict(strategy=strategy, symbol=position.symbol, side=pending['side'], revision=1,
                     since=position.time, sl=position.sl, baseline=position.sl, best=0,
                     ma_touch_since=getattr(position, 'time_msc', position.time * 1000),
                     chart_initial_sl=position.sl, chart_fixed_sl=position.sl,
                     trail_since=getattr(position, 'time_msc', position.time * 1000),
                     ticket=str(position.ticket), entry_magic=str(position.magic))
        state['trail_basis'] = self._trail_basis(position, state)
        self._put(scope, 'position', identifier, state)
        return state

    def snapshot(self, mt5, symbol):
        data = trade_snapshot(mt5, symbol)
        scope = data['server'], data['login']
        states = self._rows(scope, 'position')
        units_per_usd = account_units_per_usd(data['currency'])
        infos = {}
        for position in data['positions']:
            state = states.get(position['identifier'])
            if state is None or state['symbol'] != position['symbol'] or state['side'] != position['side']:
                continue
            position['strategy'] = state['strategy']
            position['strategy_revision'] = state['revision']
            position['strategy_status'] = state.get('status') or data.get('trade_block')
            if 'chart_initial_sl' in state:
                position['strategy_initial_sl'] = state['chart_initial_sl']
            if 'chart_fixed_sl' in state:
                position['strategy_fixed_sl'] = state['chart_fixed_sl']
            if state.get('chart_stop_steps'):
                position['strategy_stop_steps'] = state['chart_stop_steps']
            settings = state['strategy']['settings']
            if state['strategy'].get('independentSl'):
                position['milestone_stop'] = state.get('milestone_stop')
                position['milestone_steps'] = state.get('milestone_steps', [])
                continue
            if settings['trail']['milestones']['enabled']:
                symbol = position['symbol']
                if symbol not in infos:
                    infos[symbol] = mt5.symbol_info(symbol)
                basis = [position['entry'], position['volume'] if settings['stop']['unit'] != 'pips' else None]
                best = state['best'] if state.get('trail_basis', basis) == basis else 0
                position['strategy_favorable_move'] = best
                try:
                    if infos[symbol] is not None and (guides := pending_milestone_levels(infos[symbol], position, settings, best, units_per_usd)):
                        position['strategy_pending_milestones'] = guides
                except (ValueError, ArithmeticError):
                    pass  # An unavailable cash estimate does not hide broker positions or their levels.
        entries = self._rows(scope, 'entry')
        overrides = self._rows(scope, 'limit')
        for limit in data['limits'] or ():
            saved = overrides.get(limit['ticket']) or entries.get(limit['opening_magic'])
            if saved and (saved['symbol'], saved['side']) == (limit['symbol'], limit['side']):
                limit['strategy'] = saved.get('strategy')
                limit['strategy_revision'] = saved.get('revision', 0)
                if saved.get('pending'):
                    limit['strategy_status'] = 'Verifying the working limit strategy in MT5.'
        data['strategy_exit'] = self._get(scope, 'exit', 'latest')
        return data

    def history(self, mt5, login, server, before):
        scope = server, login

        def strategy_for(deal):
            return self._get(scope, 'ma_exit', str(deal.magic)) or self._get(scope, 'exit', str(deal.ticket)) or {}

        return closed_trade_history(mt5, login, server, before, strategy_for)

    def submit(self, mt5, request, created_at):
        scope = request['server'], request['login']
        with self._account_write(scope, timeout=2) as acquired:
            if not acquired:
                return outcome('rejected', 'Fyodor is processing another request on this MT5 account. Review the position again.')
            return self._submit(mt5, scope, request, created_at)

    def _submit(self, mt5, scope, request, created_at):
        if 'close_side' in request:
            return self._manual_close(mt5, scope, request, created_at)
        if 'strategy_revision' in request:
            return self._edit(mt5, scope, request, created_at)
        if 'order_ticket' in request:
            return self._edit_limit(mt5, scope, request, created_at)
        if 'ticket' in request:
            return self._manual_stops(mt5, scope, request, created_at)
        strategy = request.get('strategy')
        if strategy is None:
            return submit_trade(mt5, request, created_at)
        key = str(_magic(request))

        def remember(_, register):
            if register:
                self._put(scope, 'entry', key, dict(strategy=strategy, symbol=request['symbol'], side=request['side'], since=created_at))

        result = submit_trade(mt5, request, created_at, remember)
        if result['status'] == 'rejected':
            self._remove(scope, 'entry', key)
        elif result.get('order') and (pending := self._get(scope, 'entry', key)):
            self._put(scope, 'entry', key, dict(pending, order=result['order']))
        return result

    @staticmethod
    def _limit_milestone_error(mt5, account, request, volume, settings):
        if not settings['trail']['milestones']['enabled']:
            return None
        symbol = request['symbol']
        info = mt5.symbol_info(symbol)
        if info is None:
            return 'MT5 symbol data is unavailable.'
        try:
            validate_independent_prices(info, symbol, request['limit_price'], volume, settings,
                                        1 if request['side'] == 'buy' else -1, account_units_per_usd(account.currency))
        except (ValueError, ArithmeticError) as error:
            return str(error)
        return None

    def _manual_close(self, mt5, scope, request, created_at):
        key = request['identifier']
        state = self._get(scope, 'position', key)
        if self._get(scope, 'manual_close', key) or (state and state.get('close_attempt')):
            return outcome('rejected', 'A close request for this position is still awaiting verification in MT5.')

        def remember(*_):
            self._put(scope, 'manual_close', key, {'request': request})

        result = submit_trade(mt5, request, created_at, remember)
        if result['status'] in ('rejected', 'partial'):
            self._remove(scope, 'manual_close', key)
        elif result.get('order'):
            self._put(scope, 'manual_close', key, {'request': request, 'order': result['order']})
        return result

    def _edit_limit(self, mt5, scope, request, created_at):
        strategy = request.get('strategy')
        terminal, account = _account(mt5)
        if not _matches(account, request):
            return outcome('rejected', 'The MT5 account changed. Reopen Strategy.')
        if block := _trade_block(terminal, account):
            return outcome('rejected', block)
        key = request['order_ticket']
        saved = self._get(scope, 'limit', key)
        if saved and saved.get('pending'):
            return outcome('rejected', 'A previous edit to this limit is still awaiting verification in MT5.')
        if strategy is None:
            if request['limit_price'] == request['previous_price']:
                return submit_trade(mt5, request, created_at)
            order = _working_limit(mt5, request)
            if order is None:
                return outcome('rejected', 'The MT5 limit order is no longer working.')
            original = self._working_limit_strategy(scope, request, order, saved)
            return submit_trade(mt5, request, created_at, working_limit_strategy=original)
        if not strategy.get('independentSl'):
            return outcome('rejected', 'Use Trade Entry to configure this working limit strategy.')
        if uses_cash(strategy['settings'], include_fixed=False) and not account_units_per_usd(account.currency):
            return outcome('rejected', 'Cash milestones require a USD or CNT account.')
        order = _working_limit(mt5, request)
        if order is None or order.volume_current != order.volume_initial:
            return outcome('rejected', 'The limit has already filled or ended. Edit the open position separately.')
        previous = (request['previous_price'], request['previous_sl'], request['previous_tp'])
        if _limit_terms(order) != previous:
            return outcome('rejected', 'The limit changed in MT5. Reopen Strategy.')
        revision = saved.get('revision', 0) if saved else 0
        if revision != request['limit_strategy_revision']:
            return outcome('rejected', 'The working limit strategy changed. Reopen Strategy.')
        original = self._working_limit_strategy(scope, request, order, saved)
        old = (original or {}).get('settings', {})
        new = strategy['settings']
        if request['limit_price'] == order.price_open and (new['trail'] != old.get('trail') or
                                                          new['stop']['unit'] != old.get('stop', {}).get('unit')):
            if error := self._limit_milestone_error(mt5, account, request, order.volume_current, new):
                return outcome('rejected', error)
        next_state = dict(strategy=strategy, revision=revision + 1, symbol=request['symbol'], side=request['side'],
                          since=order.time_setup - _broker_offset(scope[0], created_at), order=key, edit_id=request['request_id'],
                          edited_at=time())
        terms = (request['limit_price'], request['sl'], request['tp'])
        if terms == previous:
            self._put(scope, 'limit', key, next_state)
            return outcome('done', 'Working limit strategy saved.', order=key)

        def remember(*_):
            current = saved or dict(symbol=request['symbol'], side=request['side'], revision=0, since=next_state['since'],
                                    edited_at=time(), strategy=original)
            self._put(scope, 'limit', key, dict(current, pending=dict(request=request, next_state=next_state)))

        exact = dict(request, unfilled_limit=True)
        result = submit_trade(mt5, exact, created_at, remember, working_limit_strategy=strategy)
        if result['status'] == 'done':
            self._put(scope, 'limit', key, next_state)
        elif result['status'] == 'rejected':
            if saved is None:
                self._remove(scope, 'limit', key)
            else:
                self._put(scope, 'limit', key, saved)
        return result

    def _working_limit_strategy(self, scope, request, order, saved):
        current = saved or self._get(scope, 'entry', str(order.magic))
        if current and (current['symbol'], current['side']) == (request['symbol'], request['side']):
            return current.get('strategy')
        return None

    def _settle_limit(self, mt5, scope, key, saved):
        request = saved['pending']['request']
        working = _working_limit(mt5, request)
        order = working or _working_limit(mt5, request, history=True)
        if order and _limit_terms(order) == (request['limit_price'], request['sl'], request['tp']):
            state = saved['pending']['next_state']
            self._put(scope, 'limit', key, state)
            return state
        if order and not working:
            state = dict(saved, rejected_id=request['request_id'], edited_at=time())
            state.pop('pending')
            self._put(scope, 'limit', key, state)
            return state
        return None

    def _manual_stops(self, mt5, scope, request, created_at):
        if self._get(scope, 'manual_close', request['identifier']):
            return outcome('rejected', 'A close request for this position is still awaiting verification in MT5.')
        _, account = _account(mt5)
        position = _position(mt5, request) if _matches(account, request) else None
        state = self._attach(mt5, scope, position) if position is not None else None
        if state is None or state['side'] != self._side(mt5, position):
            return submit_trade(mt5, request, created_at)
        if state.get('pending_stops') or state.get('close_attempt'):
            return outcome('rejected', 'A previous strategy request for this position is still awaiting verification.')
        if self._confirm_auto_stop(state, position.sl):
            self._put(scope, 'position', request['identifier'], state)
        stop_changed = request['sl'] != request['previous_sl']
        target_changed = request['tp'] != request['previous_tp']
        if not stop_changed and not target_changed:
            return submit_trade(mt5, request, created_at)
        direction = 1 if state['side'] == 'buy' else -1
        strategy = self._priced_strategy(state['strategy'], mt5.symbol_info(position.symbol), position, direction,
                                        account_units_per_usd(account.currency), sl=request['sl'] if stop_changed else None,
                                        tp=request['tp'] if target_changed else None)
        next_state = dict(state, strategy=strategy, revision=state['revision'] + 1, status=None)
        if stop_changed:
            independent = strategy.get('independentSl')
            if not independent:
                pause = bool(state.get('auto_sl') or state.get('chart_stop_steps') or not request['sl'] or
                             (request['sl'] - position.price_open) * direction >= 0)
                next_state['strategy'] = dict(strategy, slPaused=strategy['slPaused'] or pause)
            next_state.pop('auto_sl', None)
            fixed_sl = request['sl'] if independent or (request['sl'] - position.price_open) * direction < 0 else 0
            next_state.update(sl=request['sl'], baseline=request['sl'], chart_fixed_sl=fixed_sl)
        exact = dict(request, stop_basis=[position.price_open, position.volume, position.type])
        return self._update_stops(mt5, scope, exact, created_at, state, next_state, keep_active=bool(strategy.get('independentSl')))

    def _edit(self, mt5, scope, request, created_at):
        terminal, account = _account(mt5)
        if not _matches(account, request):
            return outcome('rejected', 'The MT5 account changed. Reopen Strategy.')
        if block := _trade_block(terminal, account):
            return outcome('rejected', block)
        position = _position(mt5, request)
        if position is None or (position.sl, position.tp) != (request['previous_sl'], request['previous_tp']):
            return outcome('rejected', 'The position changed in MT5. Reopen Strategy to review it.')
        side = self._side(mt5, position)
        basis = request.get('position_basis')
        if basis and (position.price_open, position.volume, side) != (basis['entry'], basis['volume'], basis['side']):
            return outcome('rejected', 'The position’s fill or size changed in MT5. Reopen Strategy to review it.')
        state = self._attach(mt5, scope, position)
        if (state['revision'] if state else 0) != request['strategy_revision']:
            return outcome('rejected', 'This position’s strategy changed. Reopen Strategy to review it.')
        if (state and (state.get('close_attempt') or state.get('pending_stops'))) or self._get(scope, 'manual_close', request['identifier']):
            return outcome('rejected', 'A previous strategy request for this position is still awaiting verification.')
        if state and self._confirm_auto_stop(state, position.sl):
            self._put(scope, 'position', request['identifier'], state)
        strategy = request['strategy']
        independent = strategy.get('independentSl', False)
        was_independent = bool(state and state['strategy'].get('independentSl'))
        if was_independent and not independent:
            return outcome('rejected', 'Manage this position’s SL+ rules in Trade Entry.')
        if independent and state and state.get('auto_sl'):
            return outcome('rejected', 'A previous MT5 stop update is still awaiting verification.')
        old = state['strategy']['settings'] if state else {}
        new = strategy['settings']
        units_per_usd = account_units_per_usd(account.currency)
        broker_prices = basis is not None or request.get('preserve_levels')
        if uses_cash(new, include_fixed=not broker_prices) and not units_per_usd:
            return outcome('rejected', 'Dollar strategy settings require a USD or CNT account.')
        direction = 1 if side == 'buy' else -1
        info = mt5.symbol_info(position.symbol)
        if info is None:
            return outcome('rejected', 'MT5 symbol data is unavailable.')
        sl, tp = position.sl, position.tp
        fixed_sl = state.get('chart_fixed_sl', state.get('chart_initial_sl', sl)) if state else sl
        same_trail = bool(state and independent == was_independent and new['stop']['unit'] == old['stop']['unit'] and
                          new['trail'] == old['trail'])
        try:
            if independent and not same_trail:
                validate_independent_prices(info, position.symbol, position.price_open, position.volume, new, direction, units_per_usd)
            if broker_prices:
                if basis is not None:
                    sl, tp = request['sl'], request['tp']
                    if independent:
                        fixed_sl = sl
                    elif sl != position.sl:
                        fixed_sl = sl if sl and (sl - position.price_open) * direction < 0 else 0
                strategy = self._priced_strategy(strategy, info, position, direction, units_per_usd, sl=fixed_sl, tp=tp)
                new = strategy['settings']
            else:
                if new['stop'] != old.get('stop') and (old.get('stop', {}).get('amount') or new['stop']['amount']):
                    fixed_sl = sl = fixed_level(info, position, direction, new['stop'], profit=False, units_per_usd=units_per_usd)
                if new['target'] != old.get('target') and (old.get('target', {}).get('amount') or new['target']['amount']):
                    tp = fixed_level(info, position, direction, new['target'], profit=True, units_per_usd=units_per_usd)
        except (ValueError, ArithmeticError) as error:
            return outcome('rejected', str(error))
        now = time()
        broker_now = now + _broker_offset(account.server, now)
        next_state = dict(strategy=strategy, symbol=position.symbol, side=side, revision=request['strategy_revision'] + 1,
                          since=broker_now, trail_since=int(broker_now * 1000), sl=sl, baseline=sl, best=0,
                          ma_touch_since=int(broker_now * 1000),
                          ticket=str(position.ticket), edit_id=request['request_id'], chart_initial_sl=sl, chart_fixed_sl=fixed_sl)
        next_state['trail_basis'] = self._trail_basis(position, next_state)
        keep_independent_trail = bool(state and independent and was_independent and (
            same_trail or (state.get('trail_basis') == next_state['trail_basis'] and
                           same_reached_milestones(info, position, old, new, direction, state['best'],
                                                   state.get('milestone_trigger', 0), units_per_usd))))
        if new.get('closeBeforeRollover'):
            if old.get('closeBeforeRollover'):
                for field in ('rollover_since', 'rollover_retry_at'):
                    if field in state:
                        next_state[field] = state[field]
            else:
                next_state['rollover_since'] = now
        if state:
            next_state['chart_initial_sl'] = state.get('chart_initial_sl', next_state['chart_initial_sl'])
            if not independent and 'chart_stop_steps' in state:
                next_state['chart_stop_steps'] = state['chart_stop_steps']
            if new['maExit'] == old['maExit'] and strategy['chartTimeframe'] == state['strategy']['chartTimeframe']:
                next_state['since'] = state['since']
                for field in ('signal', 'ma_retry_at'):
                    if field in state:
                        next_state[field] = state[field]
            if 'exit_fills' in state:
                next_state['exit_fills'] = state['exit_fills']
            if new.get('maTouch') == old.get('maTouch'):
                for field in ('ma_touch_since', 'ma_touch_signal', 'ma_touch_retry_at'):
                    if field in state:
                        next_state[field] = state[field]
            if keep_independent_trail or (same_trail and not independent and sl == position.sl and strategy['slPaused'] == state['strategy']['slPaused']):
                for field in TRAIL_STATE_FIELDS:
                    if field in state:
                        next_state[field] = state[field]
            if 'entry_magic' in state:
                next_state['entry_magic'] = state['entry_magic']
        if not independent and basis is not None and sl != position.sl:
            reached = state['best'] if state and same_trail and state.get('trail_basis') == next_state['trail_basis'] else 0
            quote = mt5.symbol_info_tick(position.symbol)
            if quote is not None:
                executable = quote.bid if direction == 1 else quote.ask
                reached = max(0, reached, (executable - position.price_open) * direction)
            next_state.update(best=reached, trail_after=reached)
        if (sl, tp) == (position.sl, position.tp):
            self._put(scope, 'position', request['identifier'], next_state)
            return outcome('done', 'Position strategy saved.')
        exact = dict(request, sl=sl, tp=tp, stop_basis=[position.price_open, position.volume, position.type])
        result = self._update_stops(mt5, scope, exact, created_at, state, next_state, keep_active=independent and same_trail)
        return dict(result, message='Position strategy and levels saved.') if result['status'] == 'done' else result

    def _update_stops(self, mt5, scope, request, created_at, state, next_state, *, keep_active):
        key = request['identifier']

        def remember(*_):
            pending = dict(request_id=request['request_id'], sl=request['sl'], tp=request['tp'], next_state=next_state,
                           submitted_at=time(), strategy_edit=True, keep_active=keep_active)
            self._put(scope, 'position', key, dict(state or next_state, pending_stops=pending,
                                                    status='Verifying a stop update in MT5.'))

        result = submit_trade(mt5, request, created_at, remember)
        if result['status'] == 'done':
            self._put(scope, 'position', key, next_state)
        elif result['status'] == 'rejected':
            pending = self._get(scope, 'position', key)
            if pending and pending.get('pending_stops', {}).get('request_id') == request['request_id']:
                if state is None:
                    self._remove(scope, 'position', key)
                else:
                    self._put(scope, 'position', key, state)
        return result

    def reconcile(self, mt5, request, created_at):
        if 'order_ticket' in request and request.get('strategy'):
            _, account = _account(mt5)
            if not _matches(account, request):
                return None
            scope = self._scope(account)
            key = request['order_ticket']
            with self._account_write(scope) as acquired:
                saved = self._get(scope, 'limit', key) if acquired else None
                if saved and saved.get('pending', {}).get('request', {}).get('request_id') == request['request_id']:
                    saved = self._settle_limit(mt5, scope, key, saved)
                if saved and saved.get('edit_id') == request['request_id'] and not saved.get('pending'):
                    return outcome('done', 'Working limit strategy verified.', order=key)
                if saved and saved.get('rejected_id') == request['request_id']:
                    return outcome('rejected', 'The limit ended before MT5 verified the edit.', order=key)
            return None
        if 'strategy_revision' not in request:
            return reconcile_trade(mt5, request, created_at)
        _, account = _account(mt5)
        if not _matches(account, request):
            return None
        scope = self._scope(account)
        with self._account_write(scope) as acquired:
            if not acquired:
                return None
            state = self._get(scope, 'position', request['identifier'])
            if state and not state.get('pending_stops') and state.get('edit_id') == request['request_id']:
                return outcome('done', 'Position strategy saved.')
            positions = mt5.positions_get(symbol=request['symbol'])
            if positions is not None and not any(str(row.identifier) == request['identifier'] for row in positions):
                return outcome('rejected', 'The position closed before the strategy edit could be verified in MT5.')
        return None

    def tick(self, mt5):
        terminal, account = _account(mt5)
        scope = self._scope(account)
        with self._account_write(scope) as acquired:
            if acquired:
                self._tick(mt5, scope, terminal, account)

    def _tick(self, mt5, scope, terminal, account):
        entries = self._rows(scope, 'entry')
        states = self._rows(scope, 'position')
        closes = self._rows(scope, 'manual_close')
        limits = self._rows(scope, 'limit')
        if not entries and not states and not closes and not limits:
            self.ma_touch_samples.clear()
            return
        rows = mt5.positions_get()
        if rows is None:
            return
        positions = {str(position.identifier): position for position in rows}
        self.ma_touch_samples = {identity: sample for identity, sample in self.ma_touch_samples.items()
                                 if identity[0] == scope and identity[1] in positions}
        for key, saved in limits.items():
            if saved.get('pending'):
                try:
                    self._settle_limit(mt5, scope, key, saved)
                except RuntimeError:
                    continue
        for key, pending in closes.items():
            if key not in positions or reconcile_close(mt5, pending['request'], pending.get('order')):
                self._remove(scope, 'manual_close', key)
        for key, position in positions.items():
            if key not in states and (state := self._attach(mt5, scope, position)):
                states[key] = state
        if entries or limits:
            orders = mt5.orders_get()
            if orders is not None:
                active_tickets = {str(order.ticket) for order in orders} if limits else set()
                for key, saved in limits.items():
                    if (key not in active_tickets and not saved.get('pending') and
                            (key not in positions or key in states) and time() - saved['edited_at'] > 3600):
                        self._remove(scope, 'limit', key)
                working = {str(order.magic) for order in orders}
                attached = {state.get('entry_magic') for state in states.values()}
                for magic in attached - working - {None}:
                    if magic in entries:
                        self._remove(scope, 'entry', magic)
                observed = {str(getattr(position, 'magic', 0)) for position in positions.values()}
                for magic in entries.keys() - working - attached - observed:
                    entry = entries[magic]
                    if entry.get('order') and time() - entry['since'] > 3600 and self._unfilled_entry(mt5, entry, magic):
                        self._remove(scope, 'entry', magic)
        quotes = {}
        tick_windows = {}
        ma_levels = {}
        units_per_usd = account_units_per_usd(account.currency)
        blocked = _trade_block(terminal, account)
        now = time()
        cutoff = (active_rollover_cutoff(now) if not blocked and _clock_ready(scope[0]) and
                  any(s['strategy']['settings'].get('closeBeforeRollover') for s in states.values()) else None)
        broker_cutoff = cutoff + _broker_offset(scope[0], cutoff) if cutoff is not None else None
        for key, state in states.items():
            position = positions.get(key)
            if key in closes and position is not None:
                continue
            if state.get('close_attempt'):
                state = self._settle_close(mt5, scope, key, state, position)
                if state is None or state.get('close_attempt'):
                    continue
            if position is None or state['symbol'] != position.symbol or state['side'] != self._side(mt5, position):
                self._remove(scope, 'position', key)
                continue
            waiting_for_stop_edit = False
            if pending := state.get('pending_stops'):
                if (position.sl, position.tp) == (pending['sl'], pending['tp']):
                    next_state = pending['next_state']
                    if pending.get('keep_active'):
                        for field in TRAIL_STATE_FIELDS:
                            if field in state:
                                next_state[field] = state[field]
                            else:
                                next_state.pop(field, None)
                    state = next_state
                    self._put(scope, 'position', key, state)
                else:
                    if time() >= pending.get('submitted_at', 0) + STOP_VERIFICATION_SECONDS:
                        self._status(scope, key, state, 'MT5 has not verified the requested stop edit. Review the position in MT5.')
                    waiting_for_stop_edit = not pending.get('keep_active') and pending.get(
                        'strategy_edit', pending['next_state'].get('edit_id') == pending['request_id'])
            elif self._confirm_auto_stop(state, position.sl):
                self._put(scope, 'position', key, state)
            elif position.sl != state['sl']:
                state.pop('auto_sl', None)
                if state['strategy'].get('independentSl'):
                    state.update(sl=position.sl, chart_fixed_sl=position.sl, revision=state['revision'] + 1)
                else:
                    state['strategy']['slPaused'] = True
                    state.update(sl=position.sl, revision=state['revision'] + 1, status='SL+ paused after a manual stop change.')
                self._put(scope, 'position', key, state)
            elif 'auto_sl' in state and not isinstance(state['auto_sl'], dict):
                state['auto_sl'] = dict(price=state['auto_sl'], submitted_at=time())
                self._put(scope, 'position', key, state)
            if blocked:
                continue
            strategy = state['strategy']
            settings = strategy['settings']
            rollover_due = (broker_cutoff is not None and strategy['settings'].get('closeBeforeRollover') and
                            position.time < broker_cutoff and state.get('rollover_since', 0) < cutoff)
            touch_enabled = (settings.get('maTouch') or {}).get('enabled')
            if not rollover_due and not touch_enabled and not settings['maExit']['enabled'] and (strategy['slPaused'] or
                    not settings['trail']['milestones']['enabled']):
                continue
            if position.symbol not in quotes:
                quotes[position.symbol] = mt5.symbol_info_tick(position.symbol)
            quote = quotes[position.symbol]
            if _fresh_tick(quote, account.server):
                if waiting_for_stop_edit:
                    # While the new strategy is unverified, honor protection already armed for this entry.
                    trail_basis = state.get('trail_basis')
                    if (strategy.get('independentSl') and not strategy['slPaused'] and
                            trail_basis and trail_basis[0] == position.price_open):
                        self._close_at_milestone(mt5, scope, key, state, position, quote, state['side'] == 'buy')
                elif rollover_due:
                    if (quote.time_msc >= broker_cutoff * 1000 and now >= state.get('rollover_retry_at', 0) and
                            active_rollover_cutoff(time()) == cutoff):
                        self._close(mt5, scope, key, state, position, None, broker_cutoff, rollover_cutoff=cutoff)
                else:
                    self._manage(mt5, scope, key, state, position, quote, tick_windows, units_per_usd, ma_levels)
            elif not pending and 'auto_sl' not in state:
                self._status(scope, key, state, 'Strategy is waiting for a fresh MT5 quote.')

    def _confirmed_cross(self, mt5, scope, position, rule, frame, since, through):
        native_frame = getattr(mt5, TIMEFRAME_NAMES[frame])
        latest = mt5.copy_rates_from_pos(position.symbol, native_frame, 1, 1)
        if latest is None or not len(latest):
            return None
        latest_time = int(latest[-1]['time'])
        step = FRAME_SECONDS[frame]
        if latest_time + step <= since:
            return None
        first, second = rule['first'], rule['second']
        cache_key = (*scope, position.symbol, frame, first['mode'], first['length'], second['mode'], second['length'])
        cached = self.ma_cache.get(cache_key)
        if cached is None or cached[0] != latest_time:
            length = max(first['length'], second['length'])
            rates = mt5.copy_rates_from_pos(position.symbol, native_frame, 1, min(5000, max(length + 2, length * 3)))
            if rates is None or len(rates) <= length:
                return None
            if len(self.ma_cache) >= 128:
                self.ma_cache.clear()
            cached = int(rates[-1]['time']), ma_crosses(rates, first, second, step)
            self.ma_cache[cache_key] = cached
        return next(((stamp, sign) for stamp, sign in reversed(cached[1]) if since < stamp <= through), None)

    def _ma_touch_level(self, mt5, symbol, rule, through, cache_key):
        frame, length = rule['timeframe'], rule['length']
        native_frame = getattr(mt5, TIMEFRAME_NAMES[frame])
        latest = mt5.copy_rates_from_pos(symbol, native_frame, 1, 1)
        if latest is None or not len(latest):
            return None
        latest_time = int(latest[-1]['time'])
        confirmed_at = latest_time + FRAME_SECONDS[frame]
        if confirmed_at > through:
            return None
        cached = self.ma_cache.get(cache_key)
        if cached and cached[0] == latest_time:
            return confirmed_at, cached[1]
        count = length if rule['mode'] == 'simple' else min(5000, length * 3)
        rates = latest if count == 1 else mt5.copy_rates_from_pos(symbol, native_frame, 1, count)
        if rates is None or not len(rates) or int(rates[-1]['time']) != latest_time:
            return None
        value = latest_ma(rates, rule)
        if value is not None:
            if len(self.ma_cache) >= 128:
                self.ma_cache.clear()
            self.ma_cache[cache_key] = latest_time, value
            return confirmed_at, value
        return None

    def _touched_ma(self, mt5, scope, key, state, position, quote, direction, levels, ma_levels, tick_windows):
        since = state.get('ma_touch_since', int(state['since'] * 1000))
        identity = scope, key
        timestamp = quote.time_msc
        if timestamp < since:
            return None
        field = 'bid' if direction == 1 else 'ask'
        price = getattr(quote, field)
        previous = self.ma_touch_samples.get(identity)
        if previous and previous[0] == since and timestamp < previous[1]:
            return None
        self.ma_touch_samples[identity] = since, timestamp, price
        info = mt5.symbol_info(position.symbol)
        if info is None:
            return None
        tolerance = (info.trade_tick_size or info.point) / 2
        through = timestamp / 1000
        previous_is_fresh = (previous and previous[0] == since and 0 <= timestamp - previous[1] <= QUOTE_MAX_AGE * 1000)
        for rule in levels:
            cache_key = (*scope, position.symbol, rule['timeframe'], rule['mode'], rule['length'])
            if cache_key not in ma_levels:
                ma_levels[cache_key] = self._ma_touch_level(mt5, position.symbol, rule, through, cache_key)
            target = ma_levels[cache_key]
            if target is None:
                continue
            confirmed_at, level = target
            reached = abs(price - level) <= tolerance
            crossed = (previous_is_fresh and previous[1] >= confirmed_at * 1000 and
                       (previous[2] - level) * (price - level) < 0)
            if reached or crossed:
                return dict(frame=rule['timeframe'], time=through)
            if not previous_is_fresh or previous[1] == timestamp:
                continue
            # Recover a touch that bounced back between fresh strategy polls.
            window = position.symbol, previous[1] // 1000, timestamp // 1000 + 1
            if window not in tick_windows:
                try:
                    tick_windows[window] = read_ticks(mt5, *window)
                except RuntimeError:
                    tick_windows[window] = None
            ticks = tick_windows[window]
            if ticks is None or not len(ticks):
                continue
            stamps, prices = ticks['time_msc'], ticks[field]
            valid = ((max(previous[1], confirmed_at * 1000) <= stamps) & (stamps <= timestamp) &
                     np.isfinite(ticks['bid']) & np.isfinite(ticks['ask']) & (ticks['bid'] > 0) & (ticks['ask'] >= ticks['bid']))
            if np.any(valid & ((prices >= level - tolerance) if price < level else (prices <= level + tolerance))):
                return dict(frame=rule['timeframe'], time=through)
        return None

    @staticmethod
    def _auto_stop(state):
        stop = state['auto_sl']
        return stop if isinstance(stop, dict) else dict(price=stop, submitted_at=0)

    def _confirm_auto_stop(self, state, sl):
        if 'auto_sl' not in state or (confirmed := self._auto_stop(state))['price'] != sl:
            return False
        state.pop('auto_sl')
        if 'chart_time' in confirmed:
            steps = state.get('chart_stop_steps', [])
            state['chart_stop_steps'] = [*steps[-999:], dict(time=confirmed['chart_time'], price=sl)]
        state.update(sl=sl, status=None)
        return True

    def _capture_trail(self, mt5, scope, key, state, position, quote, tick_windows, direction):
        through = quote.time_msc
        basis = self._trail_basis(position, state)
        previous_basis = state.get('trail_basis')
        updated = getattr(position, 'time_update_msc', 0)
        changed = previous_basis != basis
        # Older records have no basis fingerprint. Discard their extrema if MT5 reports a later fill.
        if changed and (previous_basis is not None or updated > state['trail_since']):
            since = min(through, max(state['trail_since'], updated or through))
            state.update(trail_since=since, trail_cursor=since, best=0, baseline=position.sl)
            state.pop('trail_after', None)
            if not previous_basis or previous_basis[0] != basis[0]:
                state.pop('milestone_stop', None)
                state.pop('milestone_steps', None)
            state.pop('milestone_trigger', None)
            if 'auto_sl' in state:
                state['auto_sl'] = dict(self._auto_stop(state), obsolete=True)
        state['trail_basis'] = basis
        start = max(state['trail_since'], state.get('trail_cursor', state['trail_since']))
        if changed:
            self._put(scope, 'position', key, state)
        if through < start:
            return 'SL+ is waiting for the broker quote clock to catch up.'
        field = 'bid' if direction == 1 else 'ask'
        if through == state.get('trail_cursor'):
            sampled = (getattr(quote, field) - position.price_open) * direction
            if sampled > state['best']:
                state['best'] = sampled
                self._put(scope, 'position', key, state)
            return None
        best = state['best']
        cursor = state.get('trail_cursor')
        history_unavailable = False
        for _ in range(TRAIL_PAGES_PER_PASS):
            end = min(through, start + TRAIL_PAGE_SECONDS * 1000)
            window = position.symbol, start // 1000, end // 1000 + 1
            if window not in tick_windows:
                try:
                    tick_windows[window] = read_ticks(mt5, *window)
                except RuntimeError:
                    tick_windows[window] = None
            ticks = tick_windows[window]
            if ticks is None:
                history_unavailable = True
                break
            stamps, prices = ticks['time_msc'], ticks[field]
            eligible = prices[(start <= stamps) & (stamps <= end) & (prices > 0) & np.isfinite(prices)]
            if len(eligible):
                peak = float(eligible.max() if direction == 1 else eligible.min())
                best = max(best, (peak - position.price_open) * direction)
            cursor = end
            if cursor == through:
                break
            start = end
        best = max(best, (getattr(quote, field) - position.price_open) * direction)
        if (state.get('trail_cursor'), state['best']) != (cursor, best):
            state.update(trail_cursor=cursor, best=best)
            self._put(scope, 'position', key, state)
        if history_unavailable:
            return 'SL+ is waiting for MT5 quote history after reconnect.'
        if cursor != through:
            return 'SL+ is catching up on MT5 quote history after reconnect.'
        return None

    def _manage(self, mt5, scope, key, state, position, quote, tick_windows, units_per_usd, ma_levels):
        strategy = state['strategy']
        settings = strategy['settings']
        direction = 1 if state['side'] == 'buy' else -1
        touch = settings.get('maTouch') or {}
        if touch.get('enabled'):
            signal = state.get('ma_touch_signal') or self._touched_ma(
                mt5, scope, key, state, position, quote, direction, touch['levels'], ma_levels, tick_windows)
            if signal and time() >= state.get('ma_touch_retry_at', 0):
                state['ma_touch_signal'] = signal
                self._close(mt5, scope, key, state, position, signal['frame'], signal['time'], ma_touch=True)
                return
        ma = settings['maExit']
        if ma['enabled']:
            frame = ma['timeframe'] if ma['fixed'] else strategy['chartTimeframe']
            cross = self._confirmed_cross(mt5, scope, position, ma, frame, state['since'], quote.time_msc / 1000)
            if cross and cross[1] == -direction:
                if time() >= state.get('ma_retry_at', state.get('retry', 0)):
                    self._close(mt5, scope, key, state, position, frame, cross[0])
                    return
            elif cross and cross[0] > state.get('signal', cross[0]):
                state.pop('signal', None)
                state.pop('ma_retry_at', None)
                state.pop('retry', None)
                state['status'] = None
                self._put(scope, 'position', key, state)
        milestones = settings['trail']['milestones']
        if (strategy['slPaused'] or ('pending_stops' in state and not state['pending_stops'].get('keep_active')) or
                not milestones['enabled'] or not any(level['trigger'] > 0 for level in milestones['levels'])):
            return
        history_status = self._capture_trail(mt5, scope, key, state, position, quote, tick_windows, direction)
        if quote.time_msc < max(state['trail_since'], state.get('trail_cursor', 0)):
            self._status(scope, key, state, history_status)
            return
        if strategy.get('independentSl'):
            self._manage_independent_stop(mt5, scope, key, state, position, quote, direction, units_per_usd, history_status)
            return
        executable = quote.bid if direction == 1 else quote.ask
        if time() < state.get('sl_retry_at', 0):
            return
        pending = self._auto_stop(state) if 'auto_sl' in state else None
        if pending and time() < pending['submitted_at'] + STOP_VERIFICATION_SECONDS:
            return
        if pending and pending.get('obsolete'):
            state.pop('auto_sl')
            self._put(scope, 'position', key, state)
            pending = None
        info = mt5.symbol_info(position.symbol)
        if info is None:
            return
        try:
            # An uncertain modification is retried at the same price after comparing with the current broker SL.
            stop = pending['price'] if pending else milestone_stop(
                info, position, settings, direction, state['best'], state['baseline'], units_per_usd, state.get('trail_after'))
        except (ValueError, ArithmeticError):
            self._status(scope, key, state, 'SL+ could not price the stop with the current symbol data.')
            return
        if stop is None or (position.sl and (stop - position.sl) * direction <= 0):
            if pending:
                state.pop('auto_sl')
                self._put(scope, 'position', key, state)
            if history_status or time() >= state.get('ma_retry_at', 0):
                self._status(scope, key, state, history_status)
            return
        if (executable - stop) * direction <= max(info.trade_stops_level, info.trade_freeze_level) * info.point:
            self._status(scope, key, state, 'SL+ reached a milestone. Waiting for a quote that permits the tighter stop.')
            return
        request = dict(login=scope[1], server=scope[0], symbol=position.symbol, ticket=str(position.ticket), identifier=key,
                       previous_sl=position.sl, previous_tp=position.tp, sl=stop, tp=position.tp,
                       stop_basis=[position.price_open, position.volume, position.type])

        def remember(*_):
            self._put(scope, 'position', key, dict(state, auto_sl=dict(price=stop, submitted_at=time(), chart_time=quote.time_msc / 1000),
                                                    status='Verifying the SL+ update in MT5.'))

        result = submit_trade(mt5, request, time(), remember)
        if result['status'] == 'rejected':
            self._put(scope, 'position', key, dict(state, sl_retry_at=time() + 10, status=result['message']))

    def _manage_independent_stop(self, mt5, scope, key, state, position, quote, direction, units_per_usd, history_status):
        stop = state.get('milestone_stop')
        info = mt5.symbol_info(position.symbol)
        if info is not None:
            try:
                armed = independent_milestone(info, position, state['strategy']['settings'], direction,
                                              state['best'], state.get('milestone_trigger', 0), units_per_usd)
            except (ValueError, ArithmeticError):
                armed = None
                history_status = 'SL+ could not price new milestones with the current symbol data.'
            if armed:
                trigger, level = armed
                if stop is None or (level - stop) * direction > 0:
                    stop = level
                    steps = state.get('milestone_steps', [])
                    state['milestone_steps'] = [*steps[-999:], dict(time=quote.time_msc / 1000, price=level)]
                state.update(milestone_stop=stop, milestone_trigger=trigger)
                self._put(scope, 'position', key, state)
        if self._close_at_milestone(mt5, scope, key, state, position, quote, direction == 1):
            return
        if time() >= state.get('milestone_retry_at', 0) and ('pending_stops' not in state or history_status):
            self._status(scope, key, state, history_status)

    def _close_at_milestone(self, mt5, scope, key, state, position, quote, buy):
        stop = state.get('milestone_stop')
        if stop and time() >= state.get('milestone_retry_at', 0) and _milestone_can_close(position, quote, buy, stop):
            self._close(mt5, scope, key, state, position, None, quote.time_msc / 1000, milestone=stop)
            return True
        return False

    def _close(self, mt5, scope, key, state, position, frame, signal, *, rollover_cutoff=None, milestone=None, ma_touch=False):
        magic = uuid4().int & ((1 << 63) - 1) or 1
        managed = dict(state, signal=signal)
        details = dict(reason='milestone') if milestone is not None else dict(reason='rollover') if frame is None else dict(frame=frame)
        if ma_touch:
            details['reason'] = 'ma_touch'
        attempt = dict(magic=magic, volume=position.volume, **details)
        label, retry_key = self._close_reason(details)
        request = dict(login=scope[1], server=scope[0], symbol=position.symbol, ticket=str(position.ticket), identifier=key,
                       close_magic=magic, close_reason=details.get('reason'),
                       position_type=position.type, volume=position.volume, sl=0, tp=0)
        if milestone is not None:
            request.update(milestone_stop=milestone, position_entry=position.price_open)

        def remember(*_):
            if rollover_cutoff is not None and active_rollover_cutoff(time()) != rollover_cutoff:
                return 'The scheduled close window ended before MT5 could submit the request.'
            pending = dict(managed, close_attempt=attempt, status=f'Verifying the {label} in MT5.')
            with self.db:
                self.db.executemany('INSERT OR REPLACE INTO live_strategy VALUES (?, ?, ?, ?, ?)', [
                    (*scope, 'position', key, json.dumps(pending)),
                    (*scope, 'ma_exit', str(magic), json.dumps(details)),
                ])

        result = submit_trade(mt5, request, time(), remember)
        if result['status'] == 'rejected':
            self._remove(scope, 'ma_exit', str(magic))
            self._put(scope, 'position', key, dict(managed, status=result['message'], **{retry_key: time() + 10}))
        else:
            attempt['result'] = result['status']
            if result.get('order'):
                attempt['order'] = result['order']
            status = (f'MT5 has not confirmed the {label}. Verify the position in MT5.' if result['status'] == 'unknown'
                      else f'Verifying the {label} in MT5.')
            self._put(scope, 'position', key, dict(managed, close_attempt=attempt, status=status))

    @staticmethod
    def _close_reason(details):
        return {'rollover': ('scheduled close', 'rollover_retry_at'), 'milestone': ('SL+ exit', 'milestone_retry_at'),
                'ma_touch': ('MA price-touch exit', 'ma_touch_retry_at')}.get(
            details.get('reason'), ('MA exit', 'ma_retry_at'))

    def _settle_close(self, mt5, scope, key, state, position):
        attempt = state['close_attempt']
        label, retry_key = self._close_reason(attempt)
        deals = mt5.history_deals_get(position=int(key))
        fills = [deal for deal in (deals or ()) if deal.magic == attempt['magic'] and deal.entry == mt5.DEAL_ENTRY_OUT]
        volume = sum(deal.volume for deal in fills)
        if volume <= 0:
            if deals is not None and position is not None and self._close_order_finished(mt5, key, attempt):
                state.pop('close_attempt')
                status = f'MT5 ended the {label} without a fill.'
                state.update(status=status, **{retry_key: time() + 10})
                self._put(scope, 'position', key, state)
            return state
        previous = state.get('exit_fills', dict(volume=0, value=0))
        total = dict(volume=previous['volume'] + volume, value=previous['value'] + sum(deal.price * deal.volume for deal in fills))
        last = max(fills, key=lambda deal: deal.time_msc)
        if position is None:
            details = {field: attempt[field] for field in ('reason', 'frame') if field in attempt}
            record = dict(symbol=state['symbol'], ticket=state['ticket'], signalTime=state['signal'],
                          time=last.time_msc / 1000, price=total['value'] / total['volume'], volume=total['volume'], **details)
            self._put(scope, 'exit', str(last.ticket), record)
            latest = self._get(scope, 'exit', 'latest')
            if latest is None or record['time'] >= latest['time']:
                self._put(scope, 'exit', 'latest', record)
            self._remove(scope, 'position', key)
            return None
        if position.volume <= attempt['volume'] - volume + 1e-9 and (attempt.get('result') == 'partial' or self._close_order_finished(mt5, key, attempt)):
            state.pop('close_attempt')
            state.update(exit_fills=total, **{retry_key: 0})
            self._put(scope, 'position', key, state)
        return state

    @staticmethod
    def _close_order_finished(mt5, key, attempt):
        orders = (mt5.history_orders_get(ticket=int(attempt['order'])) if 'order' in attempt
                  else mt5.history_orders_get(position=int(key)))
        return any(order.magic == attempt['magic'] and order.state in (
            mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_REJECTED, mt5.ORDER_STATE_EXPIRED) for order in orders or ())
