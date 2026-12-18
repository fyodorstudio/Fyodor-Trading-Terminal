import subprocess
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from time import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import MetaTrader5 as constants
import numpy as np

from fyodor_bridge.classic_clock import CLASSIC_SERVER
from fyodor_bridge.trading import _broker_offset
from fyodor_bridge.trade_receipts import TradeReceipts
from fyodor_bridge.trade_history import closed_trade_history
from fyodor_bridge.live_strategies import LiveStrategies, TRAIL_PAGES_PER_PASS, TRAIL_PAGE_SECONDS
from fyodor_bridge.live_strategy_rules import LiveStrategy, active_rollover_cutoff, fixed_level, independent_milestone, pending_milestone_levels
from fyodor_bridge.trading import LimitOrder, MarketOrder, _magic, outcome, reconcile_trade, submit_trade, trade_snapshot


class TradingTest(unittest.TestCase):
    def setUp(self):
        self.mt5 = MagicMock()
        for name in dir(constants):
            if name.isupper():
                setattr(self.mt5, name, getattr(constants, name))
        self.mt5.terminal_info.return_value = SimpleNamespace(connected=True, trade_allowed=True, tradeapi_disabled=False)
        self.account = SimpleNamespace(login=123, server="Demo", trade_allowed=True, trade_expert=True, currency="USD",
                                       margin_mode=constants.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING)
        self.mt5.account_info.return_value = self.account
        self.info = SimpleNamespace(digits=5, volume_min=0.01, volume_max=10, volume_step=0.01, trade_tick_size=0.00001,
                                    point=0.00001, trade_stops_level=10, trade_freeze_level=5, trade_mode=4, trade_exemode=2,
                                    filling_mode=2, trade_tick_value_profit=1.0, trade_tick_value_loss=1.0,
                                    order_mode=127, expiration_mode=1, order_gtc_mode=0)
        self.mt5.symbol_info.return_value = self.info
        self.mt5.symbol_select.return_value = True
        self.tick = SimpleNamespace(time_msc=int(time() * 1000), bid=1.1, ask=1.1002)
        self.mt5.symbol_info_tick.return_value = self.tick
        self.mt5.copy_ticks_range.return_value = np.empty(0, dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        self.mt5.last_error.return_value = (0, '')
        self.mt5.positions_get.return_value = ()
        self.mt5.orders_get.return_value = ()
        self.mt5.order_check.return_value = SimpleNamespace(retcode=0)
        self.mt5.order_send.return_value = SimpleNamespace(retcode=constants.TRADE_RETCODE_DONE, order=25, deal=26,
                                                           volume=0.02, price=1.1002, comment="Test broker result")
        self.order = MarketOrder(request_id=uuid4(), login="123", server="Demo", symbol="EURUSD",
                                 side="buy", volume=0.02, sl=1.099, tp=1.102, comment="test").model_dump(mode="json")

    def _strategy(self):
        return dict(chartTimeframe='H1', slPaused=False, settings=dict(stop=dict(amount=12, unit='pips'),
            target=dict(amount=30, unit='pips'), trail=dict(milestones=dict(enabled=False, levels=[]),
            repeat=dict(enabled=False, interval=0, move=0)), maExit=dict(enabled=False, fixed=False,
            first=dict(mode='exponential', length=2), second=dict(mode='simple', length=3))))

    def _strategies(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        manager = LiveStrategies(Path(directory.name) / 'strategies.sqlite3')
        self.addCleanup(manager.db.close)
        return manager

    def _restart_strategies(self, manager):
        path = Path(manager.db.execute('PRAGMA database_list').fetchone()[2])
        restarted = LiveStrategies(path)
        self.addCleanup(restarted.db.close)
        return restarted

    def _quote(self, bid):
        self.tick.bid, self.tick.ask = bid, bid + .0001
        self.tick.time_msc = max(self.tick.time_msc + 1, int(time() * 1000) + 10)

    def _arm_trail(self, manager, *, unit='pips', trigger=5, age=0):
        position = self._broker_position(self.order, 25)
        self.mt5.positions_get.return_value = (position,)
        strategy = self._strategy()
        strategy['settings']['stop'] = dict(unit=unit, amount=0)
        strategy['settings']['target']['amount'] = 0
        strategy['settings']['trail']['milestones'] = dict(enabled=True, levels=[dict(trigger=trigger, lock=0)])
        with patch('fyodor_bridge.live_strategies.time', return_value=time() - age):
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        return position, strategy

    def _broker_position(self, request, identifier, **overrides):
        row = dict(ticket=identifier, identifier=identifier, symbol='EURUSD', type=constants.POSITION_TYPE_BUY,
                   sl=request['sl'], tp=request['tp'], magic=_magic(request), time=int(time()),
                   price_open=1.1002, price_current=1.101, volume=.02, profit=1., comment='strategy fixture')
        return SimpleNamespace(**dict(row, **overrides))

    def _strategy_edit(self, position, strategy, revision):
        return dict(request_id=str(uuid4()), login='123', server='Demo', symbol=position.symbol, ticket=str(position.ticket),
                    identifier=str(position.identifier), sl=position.sl, tp=position.tp, previous_sl=position.sl,
                    previous_tp=position.tp, strategy=strategy, strategy_revision=revision)

    def test_sl_plus_recovers_missing_ticks_and_waits_for_a_valid_stop_after_restart(self):
        manager = self._strategies()
        position, _ = self._arm_trail(manager, age=90)
        self._quote(1.10023)
        self.mt5.copy_ticks_range.return_value = np.array([(self.tick.time_msc - 45_000, 1.1008, 1.1009)],
                                                         dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        self.assertIn('Waiting for a quote', restarted.snapshot(self.mt5, 'EURUSD')['positions'][0]['strategy_status'])
        self.mt5.order_send.assert_not_called()

        restarted = self._restart_strategies(restarted)
        self._quote(1.1005)
        restarted.tick(self.mt5)
        request = self.mt5.order_send.call_args.args[0]
        self.assertEqual(request['sl'], position.price_open, 'Persisted catch-up peaks still qualify below the trigger.')

    def _independent_strategy(self, unit='usd', scale=1):
        strategy = self._strategy()
        strategy['independentSl'] = True
        strategy['settings']['stop'] = dict(unit=unit, amount=0)
        strategy['settings']['target']['amount'] = 0
        strategy['settings']['trail']['milestones'] = dict(enabled=True, levels=[
            dict(trigger=trigger * scale, lock=lock * scale) for trigger, lock in ((5, 0), (10, 5), (15, 10), (20, 15))])
        return LiveStrategy.model_validate(strategy).model_dump(mode='json')

    def test_trade_entry_milestones_and_manual_profit_lock_are_independent(self):
        manager = self._strategies()
        self._quote(1.1002)
        position = self._broker_position(self.order, 25, sl=1.0977, tp=0)
        self.mt5.positions_get.return_value = (position,)
        strategy = self._independent_strategy()
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self._quote(1.1027)
        manager.tick(self.mt5)
        first_step = dict(time=self.tick.time_msc / 1000, price=position.price_open)
        self._quote(1.1102)
        manager.tick(self.mt5)
        steps = [first_step, dict(time=self.tick.time_msc / 1000, price=1.1077)]
        armed = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual(armed['milestone_stop'], 1.1077)
        self.assertEqual(armed['milestone_steps'], steps)
        self.assertEqual(position.sl, 1.0977)
        self.mt5.order_send.assert_not_called()

        manual = dict(self._strategy_edit(position, strategy, 1), sl=1.1092,
                      position_basis=dict(entry=position.price_open, volume=position.volume, side='buy'))
        self.assertEqual(manager.submit(self.mt5, manual, time())['status'], 'done')
        position.sl = manual['sl']
        self.assertEqual(self.mt5.order_send.call_args.args[0]['sl'], 1.1092)
        self._quote(1.1085)
        manager.tick(self.mt5)
        self.mt5.order_send.assert_called_once()
        snapshot = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual((snapshot['sl'], snapshot['milestone_stop']), (1.1092, 1.1077))
        self.assertEqual(snapshot['milestone_steps'], steps)

        # MT5 owns a broker stop already crossed by the quote, even if the adapter receives a gapped quote.
        self._quote(1.107)
        manager.tick(self.mt5)
        self.mt5.order_send.assert_called_once()
        position.sl = 1.0977
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        close = self.mt5.order_send.call_args.args[0]
        self.assertEqual((close['action'], close['position'], close['comment']), (constants.TRADE_ACTION_DEAL, 25, 'Fyodor SL+ exit'))
        self.assertNotIn('sl', close)
        self.mt5.positions_get.return_value = ()
        self.mt5.history_deals_get.return_value = [SimpleNamespace(magic=close['magic'], entry=constants.DEAL_ENTRY_OUT,
            ticket=26, volume=.02, price=1.107, time_msc=self.tick.time_msc)]
        restarted.tick(self.mt5)
        restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2)
        self.assertEqual(restarted.snapshot(self.mt5, 'EURUSD')['strategy_exit']['reason'], 'milestone')

    def test_independent_short_cent_stop_rechecks_the_ask_and_survives_reconnect(self):
        manager = self._strategies()
        self.account.currency = 'CNT'
        self.info.trade_tick_value_profit = self.info.trade_tick_value_loss = 100
        position = self._broker_position(self.order, 25, type=constants.POSITION_TYPE_SELL, sl=1.1027, tp=0)
        self.mt5.positions_get.return_value = (position,)
        strategy = self._independent_strategy('cnt', 100)
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self._quote(1.09009)
        manager.tick(self.mt5)
        self.assertEqual(manager.snapshot(self.mt5, 'EURUSD')['positions'][0]['milestone_stop'], 1.0927)
        self._quote(1.0926)
        recovered = SimpleNamespace(**dict(vars(self.tick), bid=1.0923, ask=1.0924))
        self.mt5.symbol_info_tick.side_effect = [self.tick, self.tick, recovered]
        manager.tick(self.mt5)
        self.mt5.order_send.assert_not_called()
        self.mt5.symbol_info_tick.side_effect = None
        self._quote(1.09265)
        with patch('fyodor_bridge.live_strategies.time', return_value=time() + 11):
            self._restart_strategies(manager).tick(self.mt5)
        trade = self.mt5.order_send.call_args.args[0]
        self.assertEqual((trade['type'], trade['position']), (constants.ORDER_TYPE_BUY, 25))

    def test_editing_future_milestones_preserves_armed_stop_and_steps(self):
        manager = self._strategies()
        position = self._broker_position(self.order, 25, sl=1.0977, tp=0)
        self.mt5.positions_get.return_value = (position,)
        self._quote(1.1002)
        strategy = self._independent_strategy()
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self._quote(1.1102)
        manager.tick(self.mt5)
        armed = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual(armed['milestone_stop'], 1.1077)

        self._quote(1.108)
        levels = strategy['settings']['trail']['milestones']['levels']
        levels.append(dict(trigger=25, lock=20))
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 1), time())['status'], 'done')
        saved = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual(saved['milestone_stop'], armed['milestone_stop'])
        self.assertEqual(saved['milestone_steps'], armed['milestone_steps'])

        self._quote(1.113)
        manager.tick(self.mt5)
        advanced = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual(advanced['milestone_stop'], 1.1102)
        self.assertEqual(advanced['milestone_steps'][:-1], armed['milestone_steps'])
        self.assertEqual(advanced['sl'], position.sl)
        self.mt5.order_send.assert_not_called()

    def test_pending_combined_edit_keeps_the_armed_milestone_executable(self):
        manager = self._strategies()
        position = self._broker_position(self.order, 25, sl=1.0977, tp=0)
        self.mt5.positions_get.return_value = (position,)
        self._quote(1.1002)
        strategy = self._independent_strategy()
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self._quote(1.1052)
        manager.tick(self.mt5)
        self.assertEqual(manager.snapshot(self.mt5, 'EURUSD')['positions'][0]['milestone_stop'], 1.1027)

        strategy['settings']['trail']['milestones']['levels'][-1] = dict(trigger=30, lock=20)
        edit = dict(self._strategy_edit(position, strategy, 1), tp=1.13,
                    position_basis=dict(entry=position.price_open, volume=position.volume, side='buy'))
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.assertEqual(manager.submit(self.mt5, edit, time())['status'], 'unknown')
        self._quote(1.116)
        manager.tick(self.mt5)
        row = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertEqual((row['strategy_revision'], row['milestone_stop']), (1, 1.1027))

        self._quote(1.1026)
        manager.tick(self.mt5)
        self.assertEqual([call.args[0]['action'] for call in self.mt5.order_send.call_args_list],
                         [constants.TRADE_ACTION_SLTP, constants.TRADE_ACTION_DEAL])
        self.assertEqual(self.mt5.order_send.call_args.args[0]['comment'], 'Fyodor SL+ exit')
        manager.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2, 'An unverified close is never submitted twice')
        self.mt5.positions_get.return_value = None
        self.assertIsNone(manager.reconcile(self.mt5, edit, time()), 'An unavailable snapshot cannot establish that the position closed')
        self.mt5.positions_get.return_value = ()
        receipt = manager.reconcile(self.mt5, edit, time())
        self.assertEqual(receipt['status'], 'rejected')
        self.assertIn('position closed', receipt['message'])

    def test_cash_milestone_arms_on_the_tick_selected_in_trade_entry(self):
        self.info.trade_tick_value_profit = self.info.trade_tick_value_loss = .123456789123
        position = self._broker_position(self.order, 25, price_open=1.1, volume=.03)
        strategy = self._independent_strategy()
        # This cash amount is the chart conversion of 1.20000 for the same basis.
        strategy['settings']['trail']['milestones']['levels'] = [dict(trigger=37.0370367369, lock=0)]
        for price, armed in ((1.19999, False), (1.2, True)):
            with self.subTest(price=price):
                self.assertEqual(independent_milestone(self.info, position, strategy['settings'], 1, price - position.price_open, 0, 1)
                                 is not None, armed)

    def test_rejects_unpriceable_independent_milestone_at_save(self):
        manager = self._strategies()
        position = self._broker_position(self.order, 25, sl=1.0977, tp=0)
        self.mt5.positions_get.return_value = (position,)
        for side, trigger, lock in ((constants.POSITION_TYPE_BUY, 5, -5000), (constants.POSITION_TYPE_SELL, 5000, 0)):
            with self.subTest(side=side):
                position.type = side
                strategy = self._independent_strategy()
                strategy['settings']['trail']['milestones']['levels'] = [dict(trigger=trigger, lock=lock)]
                result = manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())
                self.assertEqual(result['status'], 'rejected')
                self.assertIn('Milestone 1', result['message'])
                row = manager.snapshot(self.mt5, 'EURUSD')['positions'][0]
                self.assertNotIn('strategy_revision', row)
        self.mt5.order_send.assert_not_called()

    def test_entries_reject_unpriceable_milestones_before_dispatch(self):
        manager = self._strategies()
        strategy = self._independent_strategy()
        strategy['settings']['trail']['milestones']['levels'] = [dict(trigger=5, lock=-5000)]
        for terms in ({}, {'limit_price': 1.0995}):
            with self.subTest(terms=terms):
                request = dict(self.order, **terms, request_id=str(uuid4()), strategy=strategy)
                result = manager.submit(self.mt5, request, time())
                self.assertEqual(result['status'], 'rejected')
                self.assertIn('Milestone 1', result['message'])
                self.assertIsNone(manager._get(('Demo', '123'), 'entry', str(_magic(request))))
        self.mt5.order_send.assert_not_called()

    def test_price_only_limit_move_validates_the_saved_milestones(self):
        manager = self._strategies()
        strategy = self._independent_strategy('pips')
        strategy['settings']['trail']['milestones']['levels'] = [dict(trigger=5, lock=-10974)]
        self.mt5.orders_get.return_value = (SimpleNamespace(ticket=25, symbol='EURUSD', type=constants.ORDER_TYPE_BUY_LIMIT,
            price_open=1.098, sl=0., tp=0., type_time=constants.ORDER_TIME_GTC, time_expiration=0,
            volume_current=.02, volume_initial=.02, time_setup=int(time()) - 10, price_current=1.1, magic=0, comment=''),)
        edit = dict(request_id=str(uuid4()), login='123', server='Demo', symbol='EURUSD', side='buy', order_ticket='25',
                    previous_price=1.098, previous_sl=0., previous_tp=0., limit_price=1.098, sl=0., tp=0.)
        save = dict(edit, strategy=strategy, limit_strategy_revision=0)
        self.assertEqual(manager.submit(self.mt5, save, time())['status'], 'done')

        rejected = manager.submit(self.mt5, dict(edit, request_id=str(uuid4()), limit_price=1.097), time())
        self.assertEqual(rejected['status'], 'rejected')
        self.assertIn('Milestone 1', rejected['message'])
        self.mt5.order_send.assert_not_called()
        self.assertEqual(manager.submit(self.mt5, dict(edit, request_id=str(uuid4()), limit_price=1.0978), time())['status'], 'done')
        row = manager.snapshot(self.mt5, 'EURUSD')['limits'][0]
        self.assertEqual(row['strategy'], strategy)

    def test_working_limit_strategy_recovers_a_lost_edit_and_follows_a_new_net_position(self):
        manager = self._strategies()
        self.account.margin_mode = constants.ACCOUNT_MARGIN_MODE_RETAIL_NETTING
        strategy = self._independent_strategy()
        strategy['settings']['closeBeforeRollover'] = True
        order = SimpleNamespace(ticket=25, symbol='EURUSD', type=constants.ORDER_TYPE_BUY_LIMIT,
            price_open=1.098, sl=1.097, tp=1.099, type_time=constants.ORDER_TIME_GTC, time_expiration=0,
            volume_current=.02, volume_initial=.02, time_setup=int(time()) - 10, price_current=1.1, magic=0, comment='')
        self.mt5.orders_get.return_value = (order,)
        edit = dict(request_id=str(uuid4()), login='123', server='Demo', symbol='EURUSD', side='buy', order_ticket='25',
                    previous_price=1.098, previous_sl=1.097, previous_tp=1.099, limit_price=1.0985, sl=1.097, tp=1.099,
                    strategy=strategy, limit_strategy_revision=0)
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.assertEqual(manager.submit(self.mt5, edit, time())['status'], 'unknown')
        self.assertIsNone(manager.snapshot(self.mt5, 'EURUSD')['limits'][0]['strategy'])

        order.price_open = 1.0985
        self.mt5.orders_get.return_value = ()
        self.mt5.history_orders_get.return_value = (order,)
        existing = self._broker_position(self.order, 24, magic=order.magic)
        filled = self._broker_position(self.order, 25, magic=order.magic, price_open=order.price_open, sl=order.sl, tp=order.tp)
        self.mt5.positions_get.return_value = (existing,)
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        self.assertNotIn('strategy', restarted.snapshot(self.mt5, 'EURUSD')['positions'][0])
        self.mt5.positions_get.return_value = (filled,)
        restarted.tick(self.mt5)
        self.assertEqual(restarted.reconcile(self.mt5, edit, time())['status'], 'done')
        position = restarted.snapshot(self.mt5, 'EURUSD')['positions'][0]
        self.assertTrue(position['strategy']['independentSl'])
        self.assertTrue(position['strategy']['settings']['closeBeforeRollover'])
        self.assertEqual((position['entry'], position['sl'], position['milestone_stop']), (1.0985, 1.097, None))
        self.mt5.order_send.assert_called_once()

    def test_sl_plus_checkpoints_bounded_history_across_strategy_passes(self):
        manager = self._strategies()
        position, _ = self._arm_trail(manager, age=3 * 3600)
        self._quote(1.1005)
        high_time = self.tick.time_msc - 30 * 60 * 1000
        ticks = np.array([(high_time, 1.1008, 1.1009)], dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        self.mt5.copy_ticks_range.return_value = ticks
        before = manager._get(('Demo', '123'), 'position', '25')['trail_since']
        manager.tick(self.mt5)
        self.assertEqual(self.mt5.copy_ticks_range.call_count, TRAIL_PAGES_PER_PASS)
        self.assertEqual(manager._get(('Demo', '123'), 'position', '25')['trail_cursor'],
                         before + TRAIL_PAGES_PER_PASS * TRAIL_PAGE_SECONDS * 1000)
        self.mt5.order_send.assert_not_called()
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_args.args[0]['sl'], position.price_open)

    def test_uncertain_sl_plus_update_retries_the_same_tighter_price_after_restart(self):
        manager = self._strategies()
        position, _ = self._arm_trail(manager)
        self._quote(1.1008)
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        manager.tick(self.mt5)
        first = self.mt5.order_send.call_args.args[0]
        restarted = self._restart_strategies(manager)
        self._quote(1.1012)
        restarted.tick(self.mt5)
        self.mt5.order_send.assert_called_once()
        with patch('fyodor_bridge.live_strategies.time', return_value=time() + 21):
            restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2)
        self.assertEqual(self.mt5.order_send.call_args.args[0]['sl'], first['sl'])
        position.sl = first['sl']
        restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2, 'MT5 confirmation cancels further retries.')

    def test_cash_milestones_reset_their_peak_after_a_fill_changes_position_size(self):
        manager = self._strategies()
        position, _ = self._arm_trail(manager, unit='usd', trigger=3)
        position.volume = .01
        self._quote(1.1021)
        position.time_update_msc = self.tick.time_msc
        manager.tick(self.mt5)
        position.volume = .02
        self._quote(1.1012)
        position.time_update_msc = self.tick.time_msc
        self.mt5.copy_ticks_range.return_value = np.array([(self.tick.time_msc - 1, 1.1021, 1.1022)],
                                                         dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        manager.tick(self.mt5)
        self.mt5.order_send.assert_not_called()
        self._quote(1.1018)
        manager.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_args.args[0]['sl'], position.price_open)

    def test_ma_exit_after_reconnect_requires_the_latest_cross_to_still_support_exit(self):
        manager = self._strategies()
        position, strategy = self._arm_trail(manager, age=9000)
        strategy['settings']['maExit'].update(enabled=True, fixed=True, timeframe='M15')
        with patch('fyodor_bridge.live_strategies.time', return_value=time() - 9000):
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 1), time())['status'], 'done')
        last = self.tick.time_msc // 1000 // 900 * 900
        prices = [100, 100, 100, 104, 108, 104, 96, 92, 96, 108]
        rates = [dict(time=last - (len(prices) - i) * 900, close=price) for i, price in enumerate(prices)]
        self.mt5.copy_rates_from_pos.side_effect = lambda symbol, frame, start, count: rates[-count:]
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        self.mt5.order_send.assert_not_called()

    def test_unconfirmed_strategy_edit_cannot_manage_exit_until_its_stops_are_verified(self):
        manager = self._strategies()
        position = self._broker_position(self.order, 25)
        self.mt5.positions_get.return_value = (position,)
        strategy = self._strategy()
        strategy['settings']['maExit'].update(enabled=True, fixed=True, timeframe='M15')
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        last = self.tick.time_msc // 1000
        with patch('fyodor_bridge.live_strategies.time', return_value=last - 900):
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'unknown')
        requested = self.mt5.order_send.call_args.args[0]
        rates = [dict(time=last - (6 - i) * 900, close=value) for i, value in enumerate([100, 100, 100, 104, 108, 104])]
        self.mt5.copy_rates_from_pos.side_effect = lambda symbol, frame, start, count: rates[-count:]
        manager.tick(self.mt5)
        self.mt5.order_send.assert_called_once()
        position.sl, position.tp = requested['sl'], requested['tp']
        manager.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2)
        self.assertEqual(self.mt5.order_send.call_args.args[0]['action'], constants.TRADE_ACTION_DEAL)

    def test_switching_zero_amount_units_preserves_existing_manual_stops(self):
        manager = self._strategies()
        position, strategy = self._arm_trail(manager)
        strategy['settings']['stop']['unit'] = 'usd'
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 1), time())['status'], 'done')
        self.assertEqual((position.sl, position.tp), (1.099, 1.102))
        self.mt5.order_send.assert_not_called()

    def test_old_limit_fill_keeps_its_strategy_during_classic_clock_warmup(self):
        manager = self._strategies()
        self.account.server = CLASSIC_SERVER
        scope = (CLASSIC_SERVER, '123')
        now = time()
        offset = _broker_offset(CLASSIC_SERVER, now)
        position = self._broker_position(self.order, 25, time=int(now + offset))
        self.mt5.positions_get.return_value = (position,)
        manager._put(scope, 'entry', str(position.magic), dict(strategy=self._strategy(), symbol=position.symbol, side='buy',
                                                              since=now - 8 * 86400, order='25'))
        with patch('fyodor_bridge.trading.classic_live_offset', None):
            manager.tick(self.mt5)
        self.assertIsNotNone(manager._get(scope, 'entry', str(position.magic)))
        with patch('fyodor_bridge.trading.classic_live_offset', offset):
            manager.tick(self.mt5)
        self.assertIsNotNone(manager._get(scope, 'position', '25'))

    def test_two_adapters_cannot_mutate_the_same_account_during_one_strategy_pass(self):
        manager = self._strategies()
        position, strategy = self._arm_trail(manager)
        other = self._restart_strategies(manager)
        changed = deepcopy(strategy)
        changed['settings']['trail']['milestones']['enabled'] = False
        self._quote(1.1005)

        def interleave(*_):
            request = self._strategy_edit(position, changed, 1)
            self.assertEqual(other.submit(self.mt5, request, time())['status'], 'rejected')
            return self.mt5.copy_ticks_range.return_value

        self.mt5.copy_ticks_range.side_effect = interleave
        manager.tick(self.mt5)
        self.assertEqual(other.submit(self.mt5, self._strategy_edit(position, changed, 1), time())['status'], 'done')
        self.assertFalse(manager.snapshot(self.mt5, 'EURUSD')['positions'][0]['strategy']['settings']['trail']['milestones']['enabled'])
        self.mt5.order_send.assert_not_called()

    def test_process_exit_releases_the_account_reservation_without_losing_strategy(self):
        manager = self._strategies()
        self._arm_trail(manager)
        path = manager.db.execute('PRAGMA database_list').fetchone()[2]
        helper = '''import sys
from pathlib import Path
from fyodor_bridge.live_strategies import LiveStrategies
manager = LiveStrategies(Path(sys.argv[1]))
with manager._account_write(('Demo', '123')) as held:
    print(held, flush=True)
    sys.stdin.read()
'''
        child = subprocess.Popen([sys.executable, '-c', helper, path], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        try:
            self.assertEqual(child.stdout.readline().strip(), 'True')
            with manager._account_write(('Demo', '123')) as acquired:
                self.assertFalse(acquired)
        finally:
            child.kill()
            child.communicate(timeout=5)
        with manager._account_write(('Demo', '123')) as acquired:
            self.assertTrue(acquired)
        self.assertIsNotNone(manager._get(('Demo', '123'), 'position', '25'))

    def test_manual_close_targets_one_hedged_ticket_and_verifies_actual_partial_fill(self):
        manager = self._strategies()
        target = self._broker_position(self.order, 25)
        other = self._broker_position(self.order, 35)
        self.mt5.positions_get.return_value = (other, target)
        request = dict(login='123', server='Demo', symbol='EURUSD', ticket='25', identifier='25',
                       request_id=str(uuid4()), close_side='buy', volume=.02)
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.assertEqual(manager.submit(self.mt5, request, time())['status'], 'unknown')
        command = self.mt5.order_send.call_args.args[0]
        self.assertEqual((command['position'], command['type'], command['volume'], command['magic']),
                         (25, constants.ORDER_TYPE_SELL, .02, _magic(request)))
        self.assertEqual(manager.submit(self.mt5, dict(request, request_id=str(uuid4())), time())['status'], 'rejected')
        self.mt5.order_send.assert_called_once()
        deal = SimpleNamespace(ticket=91, order=51, time_msc=self.tick.time_msc, symbol='EURUSD', magic=command['magic'],
                               entry=constants.DEAL_ENTRY_OUT, type=constants.DEAL_TYPE_SELL, volume=.01, price=1.101)
        self.mt5.history_deals_get.return_value = (deal,)
        self.mt5.history_orders_get.return_value = (SimpleNamespace(magic=command['magic'], state=constants.ORDER_STATE_CANCELED),)
        receipt = manager.reconcile(self.mt5, request, time())
        self.assertEqual((receipt['status'], receipt['deal'], receipt['volume'], receipt['price']), ('partial', '91', .01, 1.101))
        target.volume = .01
        manager.tick(self.mt5)
        self.assertEqual(manager.submit(self.mt5, dict(request, request_id=str(uuid4())), time())['status'], 'rejected',
                         'Changing position size invalidates a stale close review')
        self.mt5.order_send.assert_called_once()

    def test_closed_history_combines_fills_and_keeps_mobile_source_after_fyodor_exit(self):
        close_request = dict(login='123', server='Demo', symbol='EURUSD', ticket='81', identifier='81',
                             request_id=str(uuid4()), close_side='buy', volume=.01)
        now = int(time())

        def deal(ticket, identifier, time_offset, entry, kind, reason, volume, price, **details):
            values = dict(ticket=ticket, order=identifier if entry == constants.DEAL_ENTRY_IN else 100 + ticket,
                          position_id=identifier, time=now + time_offset, type=kind, entry=entry,
                          symbol='EURUSD', reason=reason, volume=volume, price=price, magic=0, commission=0, profit=0)
            return SimpleNamespace(**dict(values, **details))

        mobile = deal(1, 81, -35 * 86400, constants.DEAL_ENTRY_IN, constants.DEAL_TYPE_BUY, constants.DEAL_REASON_MOBILE,
                      .02, 1.1000, commission=-.02)
        first = deal(2, 81, -30, constants.DEAL_ENTRY_OUT, constants.DEAL_TYPE_SELL, constants.DEAL_REASON_TP, .01, 1.102, profit=2.)
        final = deal(3, 81, -15, constants.DEAL_ENTRY_OUT, constants.DEAL_TYPE_SELL, constants.DEAL_REASON_EXPERT,
                     .01, 1.103, magic=_magic(close_request), profit=3.)
        still_open = deal(4, 82, -45, constants.DEAL_ENTRY_IN, constants.DEAL_TYPE_BUY, constants.DEAL_REASON_WEB, .02, 1.1000)
        partial = deal(5, 82, -15, constants.DEAL_ENTRY_OUT, constants.DEAL_TYPE_SELL, constants.DEAL_REASON_WEB, .01, 1.104)
        all_deals = {81: (mobile, first, final), 82: (still_open, partial)}
        self.mt5.history_deals_get.side_effect = lambda *args, **kwargs: all_deals[kwargs['position']] if kwargs else (first, final, still_open, partial)
        with tempfile.TemporaryDirectory() as directory:
            receipts = TradeReceipts(Path(directory) / 'receipts.sqlite3')
            receipts.claim(close_request)
            receipts.finish(close_request['request_id'], outcome('done', 'Closed.'))
            data = closed_trade_history(self.mt5, '123', 'Demo')
            receipts.label_trades(data, data['rows'])
        self.assertEqual(len(data['rows']), 1)
        row = data['rows'][0]
        self.assertEqual((row['ticket'], row['opened_from'], row['exit_reason'], row['close_time']),
                         ('81', 'mobile', 'Take profit / Manual · Fyodor', now - 15))
        self.assertAlmostEqual(row['exit'], 1.1025)
        self.assertAlmostEqual(row['profit'], 4.98)

    def test_origin_uses_opening_receipt_and_external_position_requires_row_configuration(self):
        manager = self._strategies()
        external = self._broker_position(self.order, 33, reason=constants.POSITION_REASON_MOBILE, magic=0)
        fyodor = self._broker_position(self.order, 25, reason=constants.POSITION_REASON_EXPERT)
        self.mt5.positions_get.return_value = (external, fyodor)
        with tempfile.TemporaryDirectory() as directory:
            receipts = TradeReceipts(Path(directory) / 'receipts.sqlite3')
            receipts.claim(self.order)
            receipts.finish(self.order['request_id'], outcome('done', 'Filled.', order='25'))
            snapshot = manager.snapshot(self.mt5, 'EURUSD')
            receipts.label_trades(snapshot, snapshot['positions'])
            self.assertEqual([row['opened_from'] for row in snapshot['positions']], ['mobile', 'fyodor'])
            self.assertNotIn('strategy', snapshot['positions'][0])
            strategy = self._strategy()
            strategy['settings']['stop']['amount'] = strategy['settings']['target']['amount'] = 0
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(external, strategy, 0), time())['status'], 'done')
            self.mt5.order_send.assert_not_called()
            after = manager.snapshot(self.mt5, 'EURUSD')
            receipts.label_trades(after, after['positions'])
            self.assertEqual(after['positions'][0]['opened_from'], 'mobile')
            self.assertEqual(after['positions'][0]['strategy'], strategy)

    def test_cent_strategy_uses_dollars_for_fixed_levels_milestones_and_repeat(self):
        manager = self._strategies()
        self.account.currency = 'CNT'
        self.info.trade_tick_value_profit = self.info.trade_tick_value_loss = 100
        strategy = self._strategy()
        strategy['settings']['stop'] = dict(unit='usd', amount=3)
        strategy['settings']['target'] = dict(unit='usd', amount=6)
        strategy['settings']['trail'] = dict(milestones=dict(enabled=True, levels=[dict(trigger=3, lock=0)]),
                                            repeat=dict(enabled=True, interval=2, move=1))
        position = self._broker_position(self.order, 25)
        self.mt5.positions_get.return_value = (position,)

        def apply_stop(request):
            position.sl, position.tp = request['sl'], request['tp']
            return self.mt5.order_send.return_value

        self.mt5.order_send.side_effect = apply_stop
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self.assertEqual((position.sl, position.tp), (1.0987, 1.1032))
        self._quote(1.1003)
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.0987, 'A gain of 20 CNT does not satisfy a $3 milestone')
        self._quote(1.1017)
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.1002)
        self._quote(1.1027)
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.1007, 'The first repeat locks in $1 at $5 profit')

    def test_cnt_strategy_matches_dollars_for_levels_and_milestones(self):
        payload = self._strategy()
        position = self._broker_position(self.order, 25)
        settings = payload['settings']
        settings['stop'] = dict(amount=300, unit='cnt')
        settings['trail']['milestones'] = dict(enabled=True, levels=[dict(trigger=500, lock=100)])
        self.assertEqual(LiveStrategy.model_validate(payload).settings.stop.unit, 'cnt')
        for scale in (1, 100):
            self.info.trade_tick_value_profit = self.info.trade_tick_value_loss = scale
            expected = fixed_level(self.info, position, 1, dict(amount=3, unit='usd'), profit=False, units_per_usd=scale)
            self.assertEqual(fixed_level(self.info, position, 1, settings['stop'], profit=False, units_per_usd=scale), expected)
            row = dict(symbol=position.symbol, volume=position.volume, side='buy', entry=position.price_open)
            dollars = deepcopy(settings)
            dollars['stop'] = dict(amount=3, unit='usd')
            dollars['trail']['milestones']['levels'] = [dict(trigger=5, lock=1)]
            self.assertEqual(pending_milestone_levels(self.info, row, settings, 0, scale),
                             pending_milestone_levels(self.info, row, dollars, 0, scale))

    def test_live_strategy_snapshots_bind_hedged_market_and_delayed_limit_independently(self):
        manager = self._strategies()
        first = dict(self.order, strategy=self._strategy())
        self.assertEqual(manager.submit(self.mt5, first, time())['status'], 'done')
        a = self._broker_position(first, 25)
        self.mt5.positions_get.return_value = (a,)
        manager.tick(self.mt5)

        newer = deepcopy(first['strategy'])
        newer['settings']['stop']['amount'] = 18
        limit = dict(self.order, request_id=str(uuid4()), strategy=newer, limit_price=1.0985, sl=1.0967, tp=1.1015)
        self.mt5.order_send.return_value.order = 35
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_PLACED
        self.assertEqual(manager.submit(self.mt5, limit, time())['status'], 'done')
        self.mt5.orders_get.return_value = (SimpleNamespace(magic=_magic(limit)),)
        manager.tick(self.mt5)
        self.mt5.orders_get.return_value = ()
        b = self._broker_position(limit, 35, price_open=1.0985)
        self.mt5.positions_get.return_value = (a, b)
        manager.tick(self.mt5)

        rows = manager.snapshot(self.mt5, 'GBPUSD')['positions']
        self.assertEqual([row['strategy']['settings']['stop']['amount'] for row in rows], [12, 18])
        updated = deepcopy(rows[0]['strategy'])
        updated['settings']['target']['amount'] = 50
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_DONE
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(a, updated, 1), time())['status'], 'done')
        self.assertEqual(self.mt5.order_send.call_args.args[0]['position'], 25)
        self.assertEqual(self.mt5.order_send.call_args.args[0]['tp'], 1.1052)
        rows = manager.snapshot(self.mt5, 'EURUSD')['positions']
        self.assertEqual([row['strategy']['settings']['target']['amount'] for row in rows], [50, 30])
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(a, updated, 1), time())['status'], 'rejected')

    def test_chart_stop_edits_sync_strategy_levels_and_guides_track_unreached_milestones(self):
        manager = self._strategies()
        position, strategy = self._arm_trail(manager)
        strategy['settings']['trail']['milestones']['levels'].append(dict(trigger=10, lock=3))
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 1), time())['status'], 'done')

        def snapshot():
            return manager.snapshot(self.mt5, 'EURUSD')['positions'][0]

        self.assertEqual([level['index'] for level in snapshot()['strategy_pending_milestones']], [1, 2])
        first = snapshot()['strategy_pending_milestones'][0]
        self.assertAlmostEqual(first['trigger'], 1.1007)
        self.assertEqual(first['stop'], 1.1002)
        self.assertEqual(first['start'], position.price_open)
        self.assertNotIn('strategy_stop_steps', snapshot())

        def apply_stop(request):
            position.sl, position.tp = request['sl'], request['tp']
            return self.mt5.order_send.return_value

        self.mt5.order_send.side_effect = apply_stop
        edit = dict(self._strategy_edit(position, deepcopy(strategy), 2), sl=1.0987, tp=1.1022,
                    position_basis=dict(entry=position.price_open, volume=position.volume * 2, side='buy'))
        self.mt5.order_send.reset_mock()
        self.assertEqual(manager.submit(self.mt5, edit, time())['status'], 'rejected')
        self.mt5.order_send.assert_not_called()
        edit['request_id'] = str(uuid4())
        edit['position_basis']['volume'] = position.volume
        edit['strategy']['settings']['closeBeforeRollover'] = not strategy['settings'].get('closeBeforeRollover', False)
        self.assertEqual(manager.submit(self.mt5, edit, time())['status'], 'done')
        row = snapshot()
        self.assertEqual((row['sl'], row['tp'], row['strategy_fixed_sl']), (1.0987, 1.1022, 1.0987))
        self.assertEqual([row['strategy']['settings'][field]['amount'] for field in ('stop', 'target')], [15, 20])
        self.assertEqual(row['strategy']['settings']['closeBeforeRollover'], edit['strategy']['settings']['closeBeforeRollover'])
        self.assertFalse(row['strategy']['slPaused'], 'Changing the base stop before a trail starts keeps milestones active')

        self._quote(1.1008)
        manager.tick(self.mt5)
        manager.tick(self.mt5)
        row = snapshot()
        self.assertEqual(row['sl'], 1.1002)
        self.assertEqual([level['index'] for level in row['strategy_pending_milestones']], [2])
        self.assertAlmostEqual(row['strategy_pending_milestones'][0]['start'], 1.1007)
        self.assertEqual(row['strategy_stop_steps'][-1]['price'], 1.1002)

        rules = deepcopy(row['strategy'])
        rules['settings']['stop']['unit'] = 'usd'
        self.mt5.order_send.reset_mock()
        request = dict(self._strategy_edit(position, rules, row['strategy_revision']), preserve_levels=True)
        self.assertEqual(manager.submit(self.mt5, request, time())['status'], 'done')
        self.mt5.order_send.assert_not_called()
        row = snapshot()
        self.assertEqual((row['sl'], row['tp']), (1.1002, 1.1022))
        self.assertEqual(row['strategy']['settings']['stop'], dict(unit='usd', amount=3))

    def test_manual_profit_lock_keeps_later_chart_milestones_active(self):
        manager = self._strategies()
        position, strategy = self._arm_trail(manager)
        strategy['settings']['trail']['milestones']['levels'] = [dict(trigger=5, lock=3), dict(trigger=12, lock=6)]
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 1), time())['status'], 'done')

        def apply_stop(request):
            position.sl, position.tp = request['sl'], request['tp']
            return self.mt5.order_send.return_value

        self.mt5.order_send.side_effect = apply_stop
        self._quote(1.101)
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.1005)
        request = dict(self._strategy_edit(position, strategy, 2), sl=1.1004,
                       position_basis=dict(entry=position.price_open, volume=position.volume, side='buy'))
        self.assertEqual(manager.submit(self.mt5, request, time())['status'], 'done')
        self.assertFalse(manager.snapshot(self.mt5, 'EURUSD')['positions'][0]['strategy']['slPaused'])
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.1004, 'An already reached milestone does not undo the manual lock')
        self._quote(1.1016)
        manager.tick(self.mt5)
        self.assertEqual(position.sl, 1.1008, 'A later milestone tightens the manual lock')

    def test_live_stop_milestones_repeat_then_manual_sl_pauses_only_its_position(self):
        manager = self._strategies()
        strategy = self._strategy()
        strategy['settings']['trail'] = dict(milestones=dict(enabled=True, levels=[dict(trigger=10, lock=4.5), dict(trigger=5, lock=0)]),
                                            repeat=dict(enabled=True, interval=5, move=2))
        a = self._broker_position(self.order, 25)
        b = self._broker_position(self.order, 35)
        self.mt5.positions_get.return_value = (a, b)
        for position in (a, b):
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')

        def apply_stop(request):
            position = a if request['position'] == a.ticket else b
            position.sl, position.tp = request['sl'], request['tp']
            return self.mt5.order_send.return_value

        self.mt5.order_send.side_effect = apply_stop
        self._quote(1.1007)
        manager.tick(self.mt5)
        self.assertEqual((a.sl, b.sl), (1.1002, 1.1002))
        self.assertNotIn('strategy_stop_steps', manager.snapshot(self.mt5, 'USDJPY')['positions'][0])
        manager.tick(self.mt5)
        first_step = dict(price=1.1002, time=self.tick.time_msc / 1000)
        self.assertEqual(manager.snapshot(self.mt5, 'USDJPY')['positions'][0]['strategy_stop_steps'], [first_step])
        before = dict(self._strategy_edit(a, strategy, 1), sl=1.1003)
        before.pop('strategy_revision')
        before.pop('strategy')
        self.assertEqual(manager.submit(self.mt5, before, time())['status'], 'done')
        self._quote(1.1014)
        self.mt5.copy_ticks_range.return_value = np.array([(self.tick.time_msc - 1, 1.1017, 1.1018)],
                                                       dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        manager.tick(self.mt5)
        self.assertEqual((a.sl, b.sl), (1.1003, 1.10085))
        manager.tick(self.mt5)
        rows = self._restart_strategies(manager).snapshot(self.mt5, 'USDJPY')['positions']
        self.assertEqual([row['strategy']['slPaused'] for row in rows], [True, False])
        self.assertEqual(rows[0]['strategy_stop_steps'], [first_step], 'The manual stop is not an automatic step')
        self.assertEqual(rows[1]['strategy_stop_steps'], [first_step, dict(price=1.10085, time=self.tick.time_msc / 1000)])

    def test_fixed_live_ma_exit_uses_closed_selected_frame_and_broker_fill_after_restart(self):
        manager = self._strategies()
        strategy = self._strategy()
        strategy['independentSl'] = True
        strategy['settings']['maExit'].update(enabled=True, fixed=True, timeframe='M15')
        opened = dict(self.order, strategy=strategy)
        self.assertEqual(manager.submit(self.mt5, opened, time() - 4)['status'], 'done')
        close_time = self.tick.time_msc // 1000
        a = self._broker_position(opened, 25, time=close_time - 3)
        self.mt5.positions_get.return_value = (a,)
        manager.tick(self.mt5)
        rates = [dict(time=close_time - (6 - index) * 900, close=price)
                 for index, price in enumerate([100, 100, 100, 104, 108, 104])]

        def candles(symbol, frame, start, count):
            self.assertEqual((symbol, frame, start), ('EURUSD', constants.TIMEFRAME_M15, 1))
            return rates[-count:]

        self.mt5.copy_rates_from_pos.side_effect = candles
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.mt5.history_deals_get.return_value = ()
        manager.tick(self.mt5)
        request = self.mt5.order_send.call_args.args[0]
        self.assertEqual((request['position'], request['type'], request['volume']), (25, constants.ORDER_TYPE_SELL, .02))
        path = Path(manager.db.execute('PRAGMA database_list').fetchone()[2])
        restarted = LiveStrategies(path)
        self.addCleanup(restarted.db.close)
        count = self.mt5.order_send.call_count
        restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, count, 'An uncertain close cannot send twice after restart')
        self.mt5.positions_get.return_value = ()
        self.mt5.history_deals_get.return_value = (SimpleNamespace(ticket=92, magic=request['magic'], entry=constants.DEAL_ENTRY_OUT,
            time_msc=(close_time + 3) * 1000, volume=.02, price=1.10004),)
        restarted.tick(self.mt5)
        record = restarted.snapshot(self.mt5, 'GBPUSD')['strategy_exit']
        self.assertEqual((record['frame'], record['signalTime'], record['time'], record['price']), ('M15', close_time, close_time + 3, 1.10004))

    def test_ma_price_touch_uses_closed_ema800_m5_and_verifies_market_close(self):
        manager = self._strategies()
        strategy = self._strategy()
        strategy['settings']['maTouch'] = dict(enabled=True, levels=[dict(mode='exponential', length=800, timeframe='M5')])
        opened = dict(self.order, strategy=LiveStrategy.model_validate(strategy).model_dump(mode='json', exclude_none=True))
        self.assertEqual(manager.submit(self.mt5, opened, time())['status'], 'done')
        position = self._broker_position(opened, 25)
        self.mt5.positions_get.return_value = (position,)
        last_closed = self.tick.time_msc // 300_000 * 300 - 300
        rates = [dict(time=last_closed - (799 - index) * 300, close=1.101) for index in range(800)]

        def candles(symbol, frame, start, count):
            self.assertEqual((symbol, frame, start), ('EURUSD', constants.TIMEFRAME_M5, 1))
            return rates[-count:]

        self.mt5.copy_rates_from_pos.side_effect = candles
        self._quote(1.1006)
        manager.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 1, 'The first quote away from the EMA arms the rule')
        observed_before = self.tick.time_msc
        self._quote(1.1007)
        self.mt5.copy_ticks_range.return_value = np.array([(observed_before + 1, 1.101, 1.1011)],
                                                         dtype=[('time_msc', 'i8'), ('bid', 'f8'), ('ask', 'f8')])
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.mt5.history_deals_get.return_value = ()
        manager.tick(self.mt5)
        request = self.mt5.order_send.call_args.args[0]
        self.assertEqual((request['position'], request['type'], request['comment']),
                         (25, constants.ORDER_TYPE_SELL, 'Fyodor MA touch'))
        self.assertEqual(self.mt5.order_send.call_count, 2, 'A quote touch between polls closes even after a bounce back')
        restarted = self._restart_strategies(manager)
        restarted.tick(self.mt5)
        self.assertEqual(self.mt5.order_send.call_count, 2, 'An unverified MA touch close is not sent again')
        self.mt5.positions_get.return_value = ()
        self.mt5.history_deals_get.return_value = (SimpleNamespace(ticket=92, magic=request['magic'], entry=constants.DEAL_ENTRY_OUT,
            time_msc=self.tick.time_msc + 100, volume=.02, price=1.10137),)
        restarted.tick(self.mt5)
        exit_record = restarted.snapshot(self.mt5, 'EURUSD')['strategy_exit']
        self.assertEqual((exit_record['reason'], exit_record['frame'], exit_record['price']), ('ma_touch', 'M5', 1.10137))

    def test_ma_price_touch_checks_ask_for_existing_short(self):
        manager = self._strategies()
        position = self._broker_position(self.order, 25, type=constants.POSITION_TYPE_SELL, sl=0, tp=0)
        self.mt5.positions_get.return_value = (position,)
        strategy = self._strategy()
        strategy['independentSl'] = True
        strategy['settings']['stop']['amount'] = 0
        strategy['settings']['target']['amount'] = 0
        strategy['settings']['maTouch'] = dict(enabled=True, levels=[dict(mode='simple', length=1, timeframe='M5')])
        self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, strategy, 0), time())['status'], 'done')
        self.mt5.copy_rates_from_pos.return_value = [dict(time=self.tick.time_msc // 1000 - 600, close=1.101)]
        self._quote(1.1008)
        manager.tick(self.mt5)
        self.mt5.order_send.assert_not_called()
        self._quote(1.1009)
        manager.tick(self.mt5)
        request = self.mt5.order_send.call_args.args[0]
        self.assertEqual((request['position'], request['type']), (25, constants.ORDER_TYPE_BUY))
        self.assertEqual(request['comment'], 'Fyodor MA touch')

    def test_rollover_cutoff_tracks_new_york_daylight_time_and_weekdays(self):
        def epoch(value):
            return datetime.fromisoformat(value).timestamp()

        for iso in ('2026-01-12T21:00:00+00:00', '2026-07-13T20:00:00+00:00'):
            cutoff = epoch(iso)
            self.assertIsNone(active_rollover_cutoff(cutoff - 1))
            self.assertEqual(active_rollover_cutoff(cutoff), cutoff)
            self.assertEqual(active_rollover_cutoff(cutoff + 3599), cutoff)
            self.assertIsNone(active_rollover_cutoff(cutoff + 3600))
        self.assertIsNone(active_rollover_cutoff(epoch('2026-07-12T20:15:00+00:00')))

    def test_scheduled_close_waits_for_a_post_cutoff_quote_and_reconciles_after_restart(self):
        manager = self._strategies()
        cutoff = datetime.fromisoformat('2026-07-13T20:00:00+00:00').timestamp()
        early = self._broker_position(self.order, 25, time=cutoff - 100)
        late = self._broker_position(self.order, 26, time=cutoff)
        legacy = self._broker_position(self.order, 27, time=cutoff - 100)
        self.mt5.positions_get.return_value = (early, late, legacy)
        strategy = self._strategy()
        strategy['settings']['stop']['amount'] = strategy['settings']['target']['amount'] = 0
        now = cutoff - 60
        with patch('fyodor_bridge.live_strategies.time', side_effect=lambda: now), \
             patch('fyodor_bridge.trading.time', side_effect=lambda: now):
            self.assertEqual(manager.submit(self.mt5, self._strategy_edit(legacy, strategy, 0), now)['status'], 'done')
            active = deepcopy(strategy)
            active['settings']['closeBeforeRollover'] = True
            for position in (early, late):
                self.assertEqual(manager.submit(self.mt5, self._strategy_edit(position, active, 0), now)['status'], 'done')

            now = cutoff + 1
            self.tick.time_msc = int((cutoff - 1) * 1000)
            manager.tick(self.mt5)
            self.mt5.order_send.assert_not_called()
            self.tick.time_msc = int(now * 1000)
            self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
            self.mt5.history_deals_get.return_value = ()
            manager.tick(self.mt5)
            self.mt5.order_send.assert_called_once()
            request = self.mt5.order_send.call_args.args[0]
            self.assertEqual((request['position'], request['comment']), (25, 'Fyodor scheduled close'))

            restarted = self._restart_strategies(manager)
            restarted.tick(self.mt5)
            self.mt5.order_send.assert_called_once()
            self.mt5.positions_get.return_value = (late, legacy)
            self.mt5.history_deals_get.return_value = (SimpleNamespace(ticket=92, magic=request['magic'],
                entry=constants.DEAL_ENTRY_OUT, time_msc=int((now + 1) * 1000), volume=.02, price=1.10004),)
            restarted.tick(self.mt5)
            record = restarted.snapshot(self.mt5, 'EURUSD')['strategy_exit']
            self.assertEqual((record['reason'], record['signalTime'], record['price']), ('rollover', cutoff, 1.10004))

    def test_market_execution_uses_broker_fill_policy_and_comment(self):
        result = submit_trade(self.mt5, self.order, time())
        self.assertEqual(result["status"], "done")
        self.assertEqual(result["deal"], "26")
        request = self.mt5.order_send.call_args.args[0]
        self.mt5.order_check.assert_called_once_with(request)
        self.assertEqual(request["type_filling"], constants.ORDER_FILLING_IOC)
        self.assertEqual(request["comment"], "test")
        self.assertEqual(request["magic"], _magic(self.order))
        self.assertNotIn("price", request)

    def test_instant_sell_submits_bid_with_optional_stops(self):
        self.info.trade_exemode = 1
        result = submit_trade(self.mt5, dict(self.order, side="sell", sl=0, tp=0), time())
        self.assertEqual(result["status"], "done")
        trade = self.mt5.order_send.call_args.args[0]
        self.assertEqual(trade["price"], self.tick.bid)
        self.assertEqual(trade["type"], constants.ORDER_TYPE_SELL)

    def test_limit_orders_submit_pending_requests_with_protection(self):
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_PLACED
        for side, entry, sl, tp, kind in (("buy", 1.098, 1.097, 1.099, constants.ORDER_TYPE_BUY_LIMIT),
                                           ("sell", 1.101, 1.102, 1.1005, constants.ORDER_TYPE_SELL_LIMIT)):
            with self.subTest(side=side):
                payload = LimitOrder(**dict(self.order, side=side, limit_price=entry, sl=sl, tp=tp)).model_dump(mode="json")
                result = submit_trade(self.mt5, payload, time())
                self.assertEqual(result["status"], "done")
                self.assertEqual(result["message"], "Limit order accepted by MT5.")
                trade = self.mt5.order_send.call_args.args[0]
                self.assertEqual((trade["action"], trade["type"], trade["type_filling"], trade["type_time"]),
                                 (constants.TRADE_ACTION_PENDING, kind, constants.ORDER_FILLING_RETURN, constants.ORDER_TIME_GTC))
                self.assertEqual((trade["price"], trade["sl"], trade["tp"]), (entry, sl, tp))

    def test_limit_checks_entry_and_stops_and_rechecks_quote_before_sending(self):
        payload = dict(self.order, limit_price=1.098, sl=1.097, tp=1.099)
        for change in ({"limit_price": 1.101}, {"limit_price": 1.098001}, {"sl": 1.0981}, {"tp": 1.09801}):
            with self.subTest(change=change):
                self.assertEqual(submit_trade(self.mt5, dict(payload, **change), time())["status"], "rejected")
        self.mt5.symbol_info_tick.side_effect = [self.tick, SimpleNamespace(**dict(vars(self.tick), bid=1.097, ask=1.0975))]
        self.assertEqual(submit_trade(self.mt5, payload, time())["status"], "rejected")
        self.mt5.order_send.assert_not_called()

    def test_modifying_working_limit_preserves_fixed_stops_and_expiration(self):
        order = SimpleNamespace(ticket=25, symbol="EURUSD", type=constants.ORDER_TYPE_BUY_LIMIT,
                                price_open=1.098, sl=1.097, tp=1.099, type_time=constants.ORDER_TIME_SPECIFIED, time_expiration=1770000000)
        self.mt5.orders_get.return_value = (order,)
        edit = dict(self.order, order_ticket="25", previous_price=1.098, previous_sl=1.097, previous_tp=1.099,
                    limit_price=1.0985, sl=1.097, tp=1.099)
        receipt = submit_trade(self.mt5, edit, time())
        self.assertEqual((receipt["status"], receipt["order"]), ("done", "25"))
        self.mt5.order_send.assert_called_once_with(dict(action=constants.TRADE_ACTION_MODIFY, order=25,
            price=1.0985, sl=1.097, tp=1.099, type_time=order.type_time, expiration=order.time_expiration))
        self.assertIsNone(reconcile_trade(self.mt5, edit, time()))
        order.price_open = 1.0985
        self.assertEqual(reconcile_trade(self.mt5, edit, time())["status"], "done")

    def test_working_limit_update_rejects_stale_or_disappearing_order(self):
        order = SimpleNamespace(ticket=25, symbol="EURUSD", type=constants.ORDER_TYPE_BUY_LIMIT,
                                price_open=1.098, sl=1.097, tp=1.099, type_time=constants.ORDER_TIME_GTC, time_expiration=0)
        self.mt5.orders_get.return_value = (order,)
        edit = dict(self.order, order_ticket="25", previous_price=1.098, previous_sl=1.097, previous_tp=1.099,
                    limit_price=1.0985, sl=1.097, tp=1.099)
        self.assertEqual(submit_trade(self.mt5, dict(edit, previous_price=1.0981), time())["status"], "rejected")
        self.mt5.orders_get.side_effect = [(order,), ()]
        self.assertEqual(submit_trade(self.mt5, edit, time())["status"], "rejected")
        self.mt5.order_send.assert_not_called()

    def test_working_limit_can_be_listed_and_recovered_after_lost_response(self):
        payload = dict(self.order, limit_price=1.098)
        self.mt5.orders_get.return_value = (SimpleNamespace(ticket=25, magic=_magic(payload), symbol="EURUSD",
            type=constants.ORDER_TYPE_BUY_LIMIT, time_setup=1770000000, volume_current=0.02, price_open=1.098,
            price_current=1.1002, sl=1.097, tp=1.099, comment="limit"),)
        self.assertEqual(trade_snapshot(self.mt5, "EURUSD")["limits"][0]["entry"], 1.098)
        receipt = reconcile_trade(self.mt5, payload, time())
        self.assertEqual((receipt["status"], receipt["order"]), ("done", "25"))
        self.mt5.order_send.assert_not_called()

    def test_cancel_limit_targets_only_the_working_order_even_with_a_stale_quote(self):
        order = SimpleNamespace(ticket=25, symbol='EURUSD', type=constants.ORDER_TYPE_BUY_LIMIT,
                                volume_initial=.03, volume_current=.01)
        self.mt5.orders_get.return_value = (order,)
        self.mt5.symbol_info_tick.return_value = None
        self.mt5.positions_get.return_value = (self._broker_position(self.order, 25),)
        payload = {key: self.order[key] for key in ('request_id', 'login', 'server', 'symbol', 'side')}
        payload['cancel_order_ticket'] = '25'
        result = submit_trade(self.mt5, payload, time())
        self.assertEqual(result['status'], 'done')
        self.assertIn('filled volume', result['message'])
        self.mt5.order_send.assert_called_once_with(dict(action=constants.TRADE_ACTION_REMOVE, order=25))
        self.mt5.positions_get.assert_not_called()

    def test_limit_cancel_reconciles_cancellation_and_racing_fill(self):
        payload = {key: self.order[key] for key in ('request_id', 'login', 'server', 'symbol', 'side')}
        payload['cancel_order_ticket'] = '25'
        order = SimpleNamespace(ticket=25, symbol='EURUSD', type=constants.ORDER_TYPE_BUY_LIMIT,
                                volume_initial=.02, volume_current=.02, state=constants.ORDER_STATE_CANCELED)
        self.mt5.history_orders_get.return_value = (order,)
        self.assertEqual(reconcile_trade(self.mt5, payload, time())['status'], 'done')
        order.state = constants.ORDER_STATE_FILLED
        self.assertIn('filled before cancellation', submit_trade(self.mt5, payload, time())['message'])
        self.mt5.order_send.assert_not_called()

    def test_netting_limit_needs_explicit_broker_protection(self):
        self.account.margin_mode = constants.ACCOUNT_MARGIN_MODE_RETAIL_NETTING
        order = dict(self.order, limit_price=1.098, sl=0)
        self.assertIn('need both SL and TP', submit_trade(self.mt5, order, time())['message'])
        self.mt5.order_send.assert_not_called()
        self.assertEqual(submit_trade(self.mt5, dict(order, sl=1.097), time())['status'], 'done')

    def test_manual_trading_can_coexist_with_blocked_api_trading(self):
        self.mt5.terminal_info.return_value.trade_allowed = False
        snapshot = trade_snapshot(self.mt5, "EURUSD")
        self.assertFalse(snapshot["can_trade"])
        self.assertIn("Algo Trading in the MT5 toolbar", snapshot["trade_block"])
        self.assertIn("Manual MT5 trades", snapshot["trade_block"])
        self.mt5.terminal_info.return_value.tradeapi_disabled = True
        self.assertIn("external Python API", submit_trade(self.mt5, self.order, time())["message"])
        self.mt5.order_send.assert_not_called()

    def test_trading_snapshot_reports_verified_mt5_account_metrics(self):
        metrics = dict(balance=431.78, equity=439.45, margin=42.79, margin_free=396.66, margin_level=1026.99)
        current = SimpleNamespace(**vars(self.account), **metrics, currency_digits=2)
        self.mt5.account_info.side_effect = [self.account, current]
        snapshot = trade_snapshot(self.mt5, "EURUSD")
        self.assertEqual(snapshot["account_metrics"], metrics)
        self.assertEqual(snapshot["currency_digits"], 2)

        current.margin_level = float('nan')
        del current.margin_free
        self.mt5.account_info.side_effect = None
        self.mt5.account_info.return_value = current
        snapshot = trade_snapshot(self.mt5, "EURUSD")
        self.assertEqual(snapshot["account_metrics"], dict(metrics, margin_free=None, margin_level=None))

    def test_classic_requires_a_verified_clock_before_dispatch(self):
        self.account.server = CLASSIC_SERVER
        offset = _broker_offset(CLASSIC_SERVER, time())
        self.tick.time_msc += offset * 1000
        order = dict(self.order, server=CLASSIC_SERVER)
        self.assertFalse(trade_snapshot(self.mt5, "EURUSD")["can_trade"])
        self.assertIn("clock is confirmed", submit_trade(self.mt5, order, time())["message"])
        self.mt5.order_send.assert_not_called()
        with patch("fyodor_bridge.trading.classic_live_offset", offset):
            self.assertTrue(trade_snapshot(self.mt5, "EURUSD")["quote"]["fresh"])
            self.assertEqual(submit_trade(self.mt5, order, time())["status"], "done")


    def test_account_volume_stale_quotes_and_invalid_stops_prevent_dispatch(self):
        for change in ({"login": "456"}, {"volume": 0.025}, {"sl": 1.1001}, {"tp": 1.101235}):
            with self.subTest(change=change):
                self.assertEqual(submit_trade(self.mt5, dict(self.order, **change), time())["status"], "rejected")
        self.tick.time_msc -= 120_000
        self.assertFalse(trade_snapshot(self.mt5, "EURUSD")["quote"]["fresh"])
        self.assertEqual(submit_trade(self.mt5, self.order, time())["status"], "rejected")
        self.mt5.order_send.assert_not_called()

    def test_check_rejection_and_expired_request_never_send(self):
        self.mt5.order_check.return_value = SimpleNamespace(retcode=10019, comment="No money")
        self.assertEqual(submit_trade(self.mt5, self.order, time())["retcode"], 10019)
        self.mt5.order_check.return_value = SimpleNamespace(retcode=0)
        self.assertEqual(submit_trade(self.mt5, self.order, time() - 60)["status"], "rejected")
        self.mt5.order_send.assert_not_called()

    def test_foreign_position_update_cannot_overwrite_broker_levels(self):
        position = SimpleNamespace(ticket=123, identifier=456, symbol="EURUSD", type=constants.POSITION_TYPE_BUY, sl=1.099, tp=1.102)
        self.mt5.positions_get.return_value = (position,)
        request = dict(self.order, ticket="123", identifier="456", previous_sl=1.098, previous_tp=1.102, sl=0)
        self.assertEqual(submit_trade(self.mt5, request, time())["status"], "rejected")
        self.mt5.order_send.assert_not_called()
        request["previous_sl"] = 1.099
        self.assertEqual(submit_trade(self.mt5, request, time())["status"], "done")
        self.assertEqual(self.mt5.order_send.call_args.args[0],
                         {"action": constants.TRADE_ACTION_SLTP, "symbol": "EURUSD", "position": 123, "sl": 0, "tp": 1.102})

    def test_netting_order_preserves_same_side_protection(self):
        self.account.margin_mode = constants.ACCOUNT_MARGIN_MODE_RETAIL_NETTING
        self.mt5.positions_get.return_value = (SimpleNamespace(type=constants.POSITION_TYPE_BUY, sl=1.099, tp=1.102),)
        submit_trade(self.mt5, dict(self.order, sl=0, tp=0), time())
        trade = self.mt5.order_send.call_args.args[0]
        self.assertEqual((trade["sl"], trade["tp"]), (1.099, 1.102))

    def test_market_review_checks_netting_position_before_and_after_order_check(self):
        self.account.margin_mode = constants.ACCOUNT_MARGIN_MODE_RETAIL_NETTING
        position = self._broker_position(self.order, 25, type=constants.POSITION_TYPE_SELL)
        empty_review = MarketOrder(**dict(self.order, net_position={'position': None})).model_dump(mode='json', exclude_none=True)
        self.mt5.positions_get.return_value = (position,)
        self.assertEqual(submit_trade(self.mt5, empty_review, time())['status'], 'rejected')

        terms = dict(ticket=str(position.ticket), identifier=str(position.identifier), side='sell',
                     entry=position.price_open, volume=position.volume, sl=position.sl, tp=position.tp)
        reviewed = MarketOrder(**dict(self.order, net_position={'position': terms})).model_dump(mode='json', exclude_none=True)
        for changed in ((), (SimpleNamespace(**(vars(position) | {'volume': 0.03})),), None):
            with self.subTest(changed=changed):
                self.mt5.positions_get.side_effect = [(position,), changed]
                self.assertEqual(submit_trade(self.mt5, reviewed, time())['status'], 'rejected')
        self.mt5.order_send.assert_not_called()

        self.mt5.positions_get.side_effect = None
        self.assertEqual(submit_trade(self.mt5, reviewed, time())['status'], 'done')
        self.mt5.order_send.assert_called_once()

    def test_lost_response_reconciles_unique_partial_fill(self):
        self.mt5.order_send.return_value.retcode = constants.TRADE_RETCODE_TIMEOUT
        self.assertEqual(submit_trade(self.mt5, self.order, time())["status"], "unknown")
        order = SimpleNamespace(ticket=25, magic=_magic(self.order), symbol="EURUSD", type=constants.ORDER_TYPE_BUY,
                                state=constants.ORDER_STATE_CANCELED, volume_initial=0.02, volume_current=0.01)
        self.mt5.history_orders_get.return_value = (order,)
        self.mt5.history_deals_get.return_value = (SimpleNamespace(symbol="EURUSD", type=constants.DEAL_TYPE_BUY, volume=0.01, price=1.1002),)
        result = reconcile_trade(self.mt5, self.order, time())
        self.assertEqual((result["status"], result["volume"], result["order"]), ("partial", 0.01, "25"))
        self.mt5.order_send.assert_called_once()
        self.assertIsNone(reconcile_trade(self.mt5, dict(self.order, login="456"), time()))

    def test_receipts_survive_restart_and_prevent_duplicate_dispatch(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "receipts.sqlite3"
            store = TradeReceipts(path)
            identifier = self.order["request_id"]
            created, existing = store.claim(self.order)
            self.assertIsNotNone(created)
            self.assertIsNone(existing)
            new_store = TradeReceipts(path)
            self.assertEqual(new_store.read(identifier)[2]["status"], "unknown")
            self.assertIsNone(new_store.claim(self.order)[0])
            with self.assertRaises(ValueError):
                new_store.claim(dict(self.order, volume=0.03))
            result = outcome("done", "Filled.")
            new_store.finish(identifier, result, reconcile=True)
            self.assertEqual(TradeReceipts(path).claim(self.order), (None, result))
