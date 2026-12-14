from __future__ import annotations

import json
from pathlib import Path
import sqlite3
from math import isfinite
from time import time
from uuid import uuid4

from .candle_activity import read_ticks
from .live_strategy_rules import FRAME_SECONDS, account_units_per_usd, fixed_level, ma_crosses, milestone_stop, uses_usd
from .market_data import TIMEFRAME_NAMES
from .trading import (_account, _broker_offset, _clock_ready, _fresh_tick, _magic, _matches, _position, _trade_block,
                      outcome, reconcile_close, reconcile_trade, submit_trade, trade_snapshot)
from .trade_history import closed_trade_history

TRAIL_QUOTE_LOOKBACK = 10


class LiveStrategies:
    """Runs on the serialized MT5 adapter, including when the dock is closed."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        with self.db:
            self.db.execute('''CREATE TABLE IF NOT EXISTS live_strategy (
                server TEXT, login TEXT, kind TEXT, id TEXT, data TEXT,
                PRIMARY KEY (server, login, kind, id))''')
        self.ma_cache = {}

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

    def _attach(self, mt5, scope, position):
        identifier = str(position.identifier)
        state = self._get(scope, 'position', identifier)
        if state is not None:
            return state
        if not _clock_ready(scope[0]):
            return None
        pending = self._get(scope, 'entry', str(getattr(position, 'magic', 0)))
        if pending is None or pending['symbol'] != position.symbol or pending['side'] != self._side(mt5, position):
            return None
        if pending.get('order') and pending['order'] != identifier:
            return None
        if position.time + 2 < pending['since'] + _broker_offset(scope[0], pending['since']):
            return None
        state = dict(strategy=pending['strategy'], symbol=position.symbol, side=pending['side'], revision=1,
                     since=position.time, sl=position.sl, baseline=position.sl, best=0,
                     trail_since=getattr(position, 'time_msc', position.time * 1000),
                     ticket=str(position.ticket), entry_magic=str(position.magic))
        self._put(scope, 'position', identifier, state)
        return state

    def snapshot(self, mt5, symbol):
        data = trade_snapshot(mt5, symbol)
        scope = data['server'], data['login']
        states = self._rows(scope, 'position')
        for position in data['positions']:
            state = states.get(position['identifier'])
            if state is None or state['symbol'] != position['symbol'] or state['side'] != position['side']:
                continue
            position['strategy'] = state['strategy']
            position['strategy_revision'] = state['revision']
            position['strategy_status'] = state.get('status')
        data['strategy_exit'] = self._get(scope, 'exit', 'latest')
        return data

    def history(self, mt5, login, server, before):
        scope = server, login

        def frame_for(deal):
            record = self._get(scope, 'ma_exit', str(deal.magic)) or self._get(scope, 'exit', str(deal.ticket))
            return record['frame'] if record else None

        return closed_trade_history(mt5, login, server, before, frame_for)

    def submit(self, mt5, request, created_at):
        scope = request['server'], request['login']
        if 'close_side' in request:
            return self._manual_close(mt5, scope, request, created_at)
        if 'strategy_revision' in request:
            return self._edit(mt5, scope, request, created_at)
        if 'ticket' in request:
            return self._manual_stops(mt5, scope, request, created_at)
        strategy = request.get('strategy')
        if strategy is None:
            return submit_trade(mt5, request, created_at)
        key = str(_magic(request))

        def remember(trade, register):
            if register:
                self._put(scope, 'entry', key, dict(strategy=strategy, symbol=request['symbol'], side=request['side'], since=created_at))

        result = submit_trade(mt5, request, created_at, remember)
        if result['status'] == 'rejected':
            self._remove(scope, 'entry', key)
        elif result.get('order') and (pending := self._get(scope, 'entry', key)):
            self._put(scope, 'entry', key, dict(pending, order=result['order']))
        return result

    def _manual_close(self, mt5, scope, request, created_at):
        key = request['identifier']
        reserved = False
        def remember(*_):
            nonlocal reserved
            with self.db:
                row = self.db.execute('''INSERT OR IGNORE INTO live_strategy
                    SELECT ?, ?, 'manual_close', ?, ? WHERE NOT EXISTS (
                        SELECT 1 FROM live_strategy WHERE server=? AND login=? AND kind='position' AND id=?
                        AND json_type(data, '$.close_attempt') IS NOT NULL)''',
                    (*scope, key, json.dumps({'request': request}), *scope, key))
                reserved = bool(row.rowcount)
            if not reserved:
                return 'A close request for this position is still awaiting verification in MT5.'

        result = submit_trade(mt5, request, created_at, remember)
        if not reserved:
            return result
        if result['status'] in ('rejected', 'partial'):
            self._remove(scope, 'manual_close', key)
        elif result.get('order'):
            self._put(scope, 'manual_close', key, {'request': request, 'order': result['order']})
        return result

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
        if request['sl'] == request['previous_sl']:
            return submit_trade(mt5, request, created_at)
        state.pop('auto_sl', None)
        next_state = dict(state, strategy=dict(state['strategy'], slPaused=True), sl=request['sl'],
                          revision=state['revision'] + 1, status=None)
        return self._update_stops(mt5, scope, request, created_at, state, next_state)

    def _edit(self, mt5, scope, request, created_at):
        terminal, account = _account(mt5)
        if not _matches(account, request):
            return outcome('rejected', 'The MT5 account changed. Reopen Strategy.')
        if block := _trade_block(terminal, account):
            return outcome('rejected', block)
        position = _position(mt5, request)
        if position is None or (position.sl, position.tp) != (request['previous_sl'], request['previous_tp']):
            return outcome('rejected', 'The position changed in MT5. Reopen Strategy to review it.')
        state = self._attach(mt5, scope, position)
        if (state['revision'] if state else 0) != request['strategy_revision']:
            return outcome('rejected', 'This position’s strategy changed. Reopen Strategy to review it.')
        if (state and (state.get('close_attempt') or state.get('pending_stops'))) or self._get(scope, 'manual_close', request['identifier']):
            return outcome('rejected', 'A previous strategy request for this position is still awaiting verification.')
        strategy = request['strategy']
        old = state['strategy']['settings'] if state else {}
        new = strategy['settings']
        units_per_usd = account_units_per_usd(account.currency)
        if uses_usd(new) and not units_per_usd:
            return outcome('rejected', 'Dollar strategy settings require a USD or CNT account.')
        side = self._side(mt5, position)
        direction = 1 if side == 'buy' else -1
        info = mt5.symbol_info(position.symbol)
        if info is None:
            return outcome('rejected', 'MT5 symbol data is unavailable.')
        try:
            sl, tp = position.sl, position.tp
            if new['stop'] != old.get('stop') and ('stop' in old or new['stop']['amount']):
                sl = fixed_level(info, position, direction, new['stop'], profit=False, units_per_usd=units_per_usd)
            if new['target'] != old.get('target') and ('target' in old or new['target']['amount']):
                tp = fixed_level(info, position, direction, new['target'], profit=True, units_per_usd=units_per_usd)
        except (ValueError, ArithmeticError) as error:
            return outcome('rejected', str(error))
        now = time()
        broker_now = now + _broker_offset(account.server, now)
        next_state = dict(strategy=strategy, symbol=position.symbol, side=side, revision=request['strategy_revision'] + 1,
                          since=broker_now, trail_since=int(broker_now * 1000), sl=sl, baseline=sl, best=0,
                          ticket=str(position.ticket), edit_id=request['request_id'])
        if state:
            if new['maExit'] == old['maExit'] and strategy['chartTimeframe'] == state['strategy']['chartTimeframe']:
                next_state['since'] = state['since']
                for field in ('signal', 'exit_fills'):
                    if field in state:
                        next_state[field] = state[field]
            if (sl == position.sl and new['stop'] == old['stop'] and new['trail'] == old['trail'] and
                    strategy['slPaused'] == state['strategy']['slPaused']):
                next_state.update(baseline=state['baseline'], best=state['best'], trail_since=state['trail_since'])
            if 'entry_magic' in state:
                next_state['entry_magic'] = state['entry_magic']
        if (sl, tp) == (position.sl, position.tp):
            self._put(scope, 'position', request['identifier'], next_state)
            return outcome('done', 'Position strategy saved.')
        result = self._update_stops(mt5, scope, dict(request, sl=sl, tp=tp), created_at, state, next_state)
        return dict(result, message='Position strategy and levels saved.') if result['status'] == 'done' else result

    def _update_stops(self, mt5, scope, request, created_at, state, next_state):
        key = request['identifier']

        def remember(*_):
            pending = dict(request_id=request['request_id'], sl=request['sl'], tp=request['tp'], next_state=next_state)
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
        if 'strategy_revision' not in request:
            return reconcile_trade(mt5, request, created_at)
        scope = request['server'], request['login']
        state = self._get(scope, 'position', request['identifier'])
        if state and not state.get('pending_stops') and state.get('edit_id') == request['request_id']:
            return outcome('done', 'Position strategy saved.')
        return None

    def tick(self, mt5):
        terminal, account = _account(mt5)
        scope = self._scope(account)
        entries = self._rows(scope, 'entry')
        states = self._rows(scope, 'position')
        closes = self._rows(scope, 'manual_close')
        if not entries and not states and not closes:
            return
        rows = mt5.positions_get()
        if rows is None:
            return
        positions = {str(position.identifier): position for position in rows}
        for key, pending in closes.items():
            if key not in positions or reconcile_close(mt5, pending['request'], pending.get('order')):
                self._remove(scope, 'manual_close', key)
        for key, position in positions.items():
            if key not in states and (state := self._attach(mt5, scope, position)):
                states[key] = state
        if entries:
            orders = mt5.orders_get()
            if orders is not None:
                working = {str(order.magic) for order in orders}
                attached = {state.get('entry_magic') for state in states.values()}
                for magic, entry in entries.items():
                    if magic not in working and (magic in attached or time() - entry['since'] > 86400 * 7):
                        self._remove(scope, 'entry', magic)
        quotes = {}
        tick_windows = {}
        units_per_usd = account_units_per_usd(account.currency)
        blocked = _trade_block(terminal, account)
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
            if pending := state.get('pending_stops'):
                if (position.sl, position.tp) == (pending['sl'], pending['tp']):
                    state = pending['next_state']
                    self._put(scope, 'position', key, state)
            elif 'auto_sl' in state and position.sl == state['auto_sl']:
                state.pop('auto_sl')
                state.update(sl=position.sl, status=None)
                self._put(scope, 'position', key, state)
            elif position.sl != state['sl']:
                state.pop('auto_sl', None)
                state['strategy']['slPaused'] = True
                state.update(sl=position.sl, revision=state['revision'] + 1, status='SL+ paused after a manual stop change.')
                self._put(scope, 'position', key, state)
            if blocked:
                continue
            strategy = state['strategy']
            if not strategy['settings']['maExit']['enabled'] and (strategy['slPaused'] or
                    not strategy['settings']['trail']['milestones']['enabled']):
                continue
            if position.symbol not in quotes:
                quotes[position.symbol] = mt5.symbol_info_tick(position.symbol)
            quote = quotes[position.symbol]
            if _fresh_tick(quote, account.server):
                self._manage(mt5, scope, key, state, position, quote, tick_windows, units_per_usd)

    def _confirmed_cross(self, mt5, scope, position, rule, frame, since, through, direction):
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
        return next((stamp for stamp, sign in cached[1] if since < stamp <= through and sign == -direction), None)

    def _manage(self, mt5, scope, key, state, position, quote, tick_windows, units_per_usd):
        strategy = state['strategy']
        settings = strategy['settings']
        direction = 1 if state['side'] == 'buy' else -1
        ma = settings['maExit']
        if ma['enabled']:
            frame = ma['timeframe'] if ma['fixed'] else strategy['chartTimeframe']
            cross = state.get('signal') or self._confirmed_cross(mt5, scope, position, ma, frame, state['since'], quote.time_msc / 1000, direction)
            if cross:
                if time() >= state.get('retry', 0):
                    self._close(mt5, scope, key, state, position, frame, cross)
                return
        milestones = settings['trail']['milestones']
        if (strategy['slPaused'] or 'auto_sl' in state or 'pending_stops' in state or
                not milestones['enabled'] or not any(level['trigger'] > 0 for level in milestones['levels'])):
            return
        executable = quote.bid if direction == 1 else quote.ask
        if position.symbol not in tick_windows:
            through = quote.time_msc // 1000 + 1
            try:
                tick_windows[position.symbol] = read_ticks(mt5, position.symbol, through - TRAIL_QUOTE_LOOKBACK, through)
            except RuntimeError:
                tick_windows[position.symbol] = ()
        field = 'bid' if direction == 1 else 'ask'
        observed = (float(row[field]) for row in tick_windows[position.symbol]
                    if state['trail_since'] <= row['time_msc'] <= quote.time_msc)
        best = max(((price - position.price_open) * direction for price in observed if price > 0 and isfinite(price)),
                   default=(executable - position.price_open) * direction)
        best = max(best, (executable - position.price_open) * direction)
        if best > state['best']:
            state['best'] = best
            self._put(scope, 'position', key, state)
        if time() < state.get('retry', 0):
            return
        info = mt5.symbol_info(position.symbol)
        if info is None:
            return
        try:
            stop = milestone_stop(info, position, settings, direction, state['best'], state['baseline'], units_per_usd)
        except (ValueError, ArithmeticError):
            return
        if stop is None or (position.sl and (stop - position.sl) * direction <= 0):
            return
        if (executable - stop) * direction <= max(info.trade_stops_level, info.trade_freeze_level) * info.point:
            return
        request = dict(login=scope[1], server=scope[0], symbol=position.symbol, ticket=str(position.ticket), identifier=key,
                       previous_sl=position.sl, previous_tp=position.tp, sl=stop, tp=position.tp)

        def remember(*_):
            self._put(scope, 'position', key, dict(state, auto_sl=stop, status='Verifying the SL+ update in MT5.'))

        result = submit_trade(mt5, request, time(), remember)
        if result['status'] == 'rejected':
            self._put(scope, 'position', key, dict(state, retry=time() + 10, status=result['message']))

    def _close(self, mt5, scope, key, state, position, frame, signal):
        magic = uuid4().int & ((1 << 63) - 1) or 1
        managed = dict(state, signal=signal)
        attempt = dict(magic=magic, frame=frame, volume=position.volume)
        request = dict(login=scope[1], server=scope[0], symbol=position.symbol, ticket=str(position.ticket), identifier=key,
                       close_magic=magic, position_type=position.type, volume=position.volume, sl=0, tp=0)

        contended = False
        def remember(*_):
            nonlocal contended
            pending = dict(managed, close_attempt=attempt, status='Verifying the MA exit in MT5.')
            with self.db:
                row = self.db.execute('''UPDATE live_strategy SET data=?
                    WHERE server=? AND login=? AND kind='position' AND id=? AND json_type(data, '$.close_attempt') IS NULL
                    AND NOT EXISTS (SELECT 1 FROM live_strategy WHERE server=? AND login=? AND kind='manual_close' AND id=?)''',
                    (json.dumps(pending), *scope, key, *scope, key))
                contended = not row.rowcount
                if not contended:
                    self.db.execute('INSERT OR REPLACE INTO live_strategy VALUES (?, ?, ?, ?, ?)',
                                    (*scope, 'ma_exit', str(magic), json.dumps(dict(frame=frame))))
            if contended:
                return 'A close request for this position is still awaiting verification in MT5.'

        result = submit_trade(mt5, request, time(), remember)
        if contended:
            return
        if result['status'] == 'rejected':
            self._remove(scope, 'ma_exit', str(magic))
            self._put(scope, 'position', key, dict(managed, retry=time() + 10, status=result['message']))
        else:
            attempt['result'] = result['status']
            if result.get('order'):
                attempt['order'] = result['order']
            status = 'MT5 has not confirmed the MA exit. Verify the position in MT5.' if result['status'] == 'unknown' else 'Verifying the MA exit in MT5.'
            self._put(scope, 'position', key, dict(managed, close_attempt=attempt, status=status))

    def _settle_close(self, mt5, scope, key, state, position):
        attempt = state['close_attempt']
        deals = mt5.history_deals_get(position=int(key))
        fills = [deal for deal in (deals or ()) if deal.magic == attempt['magic'] and deal.entry == mt5.DEAL_ENTRY_OUT]
        volume = sum(deal.volume for deal in fills)
        if volume <= 0:
            if deals is not None and position is not None and self._close_order_finished(mt5, attempt):
                state.pop('close_attempt')
                state.update(retry=time() + 10, status='MT5 ended the MA exit without a fill. Retrying on a fresh quote.')
                self._put(scope, 'position', key, state)
            return state
        previous = state.get('exit_fills', dict(volume=0, value=0))
        total = dict(volume=previous['volume'] + volume, value=previous['value'] + sum(deal.price * deal.volume for deal in fills))
        last = max(fills, key=lambda deal: deal.time_msc)
        if position is None:
            record = dict(symbol=state['symbol'], ticket=state['ticket'], frame=attempt['frame'], signalTime=state['signal'],
                          time=last.time_msc / 1000, price=total['value'] / total['volume'], volume=total['volume'])
            self._put(scope, 'exit', str(last.ticket), record)
            latest = self._get(scope, 'exit', 'latest')
            if latest is None or record['time'] >= latest['time']:
                self._put(scope, 'exit', 'latest', record)
            self._remove(scope, 'position', key)
            return None
        if position.volume <= attempt['volume'] - volume + 1e-9 and (attempt.get('result') == 'partial' or self._close_order_finished(mt5, attempt)):
            state.pop('close_attempt')
            state.update(exit_fills=total, retry=0)
            self._put(scope, 'position', key, state)
        return state

    @staticmethod
    def _close_order_finished(mt5, attempt):
        if 'order' not in attempt:
            return False
        orders = mt5.history_orders_get(ticket=int(attempt['order']))
        return any(order.magic == attempt['magic'] and order.state in (
            mt5.ORDER_STATE_CANCELED, mt5.ORDER_STATE_REJECTED, mt5.ORDER_STATE_EXPIRED) for order in orders or ())
