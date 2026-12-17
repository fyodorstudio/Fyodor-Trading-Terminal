from datetime import datetime, timezone
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, call, patch

from fastapi import HTTPException

from fyodor_bridge import app as bridge
from fyodor_bridge.daily_range import DAY, estimate_daily_ranges, read_daily_ranges


MONDAY = int(datetime(2026, 12, 7, tzinfo=timezone.utc).timestamp())


class DailyRangeTest(TestCase):
    def setUp(self):
        self.account = SimpleNamespace(server='EGlobalTrade-Classic', currency='CNT')
        self.mt5 = Mock(TIMEFRAME_D1=1440, ORDER_TYPE_BUY=0, ORDER_TYPE_SELL=1,
                        SYMBOL_CALC_MODE_FOREX=0, SYMBOL_CALC_MODE_FOREX_NO_LEVERAGE=5)
        self.mt5.symbol_info.return_value = SimpleNamespace(name='CADCHF', volume_min=.01, volume_max=20.0, volume_step=.01,
                                                            trade_calc_mode=0, currency_base='CAD', currency_profit='CHF')

    def test_uses_candle_body_direction_and_keeps_gaps_in_the_broker_week(self):
        self.mt5.copy_rates_range.return_value = [
            {'time': MONDAY, 'open': 1.1, 'high': 1.4, 'low': 1.0, 'close': 1.2},
            {'time': MONDAY + 2 * DAY, 'open': 1.2, 'high': 1.4, 'low': 1.0, 'close': 1.1},
            {'time': MONDAY + 4 * DAY, 'open': 1.1, 'high': 1.4, 'low': 1.0, 'close': 1.1},
            {'time': MONDAY + 5 * DAY, 'open': 1.2, 'high': 1.4, 'low': 1.0, 'close': 1.1},
        ]
        candles = read_daily_ranges(self.mt5, self.account, 'CADCHF', MONDAY)
        ranges = candles['ranges']
        self.assertEqual([(row['day'], row['direction']) for row in ranges],
                         [(MONDAY, 'up'), (MONDAY + 2 * DAY, 'down'), (MONDAY + 4 * DAY, 'flat')])
        self.mt5.copy_rates_range.assert_called_once_with(
            'CADCHF', 1440, datetime.fromtimestamp(MONDAY, timezone.utc),
            datetime.fromtimestamp(MONDAY + 5 * DAY - 1, timezone.utc))

        self.mt5.order_calc_profit.side_effect = [25600., 60000., None]
        result = estimate_daily_ranges(self.mt5, self.account, 'CADCHF', .25, **candles)
        self.assertEqual(result['currency'], 'CNT')
        self.assertEqual([row['amount'] for row in result['days']], [25600., 60000., None])
        self.assertEqual(self.mt5.order_calc_profit.call_args_list, [
            call(0, 'CADCHF', .25, 1.0, 1.4), call(1, 'CADCHF', .25, 1.4, 1.0), call(0, 'CADCHF', .25, 1.0, 1.4)])
        self.assertNotIn('symbol_select', [event[0] for event in self.mt5.mock_calls])

    def test_invalid_lots_and_zero_range_have_distinct_results(self):
        self.account.currency = 'USD'
        ranges = [{'day': MONDAY, 'direction': 'flat', 'low': 1.2, 'high': 1.2}]
        invalid = estimate_daily_ranges(self.mt5, self.account, 'CADCHF', .015, ranges)
        self.assertFalse(invalid['volume_valid'])
        self.assertIsNone(invalid['days'][0]['amount'])
        valid = estimate_daily_ranges(self.mt5, self.account, 'CADCHF', .02, ranges)
        self.assertTrue(valid['volume_valid'])
        self.assertEqual(valid['days'][0]['amount'], 0.0)
        self.mt5.order_calc_profit.assert_not_called()

    def test_alternate_forex_lots_use_a_verified_broker_suffix(self):
        cents_symbol = SimpleNamespace(**{**vars(self.mt5.symbol_info.return_value), 'name': 'CADCHFc'})
        wrong_pair = SimpleNamespace(**{**vars(cents_symbol), 'name': 'CADCHF.r', 'currency_profit': 'USD'})
        self.mt5.symbol_info.return_value = None
        self.mt5.symbols_get.return_value = [wrong_pair, cents_symbol]
        self.mt5.order_calc_profit.return_value = 4567.
        ranges = [{'day': MONDAY, 'direction': 'down', 'low': 1.0, 'high': 1.2}]
        result = estimate_daily_ranges(self.mt5, self.account, 'CADCHF', 1, ranges, ('CAD', 'CHF'))
        self.assertEqual(result['sizing_symbol'], 'CADCHFc')
        self.mt5.order_calc_profit.assert_called_once_with(1, 'CADCHFc', 1, 1.2, 1.0)
        self.mt5.symbols_get.return_value = [cents_symbol, SimpleNamespace(**{**vars(cents_symbol), 'name': 'CADCHF.m'})]
        with self.assertRaisesRegex(RuntimeError, 'unavailable'):
            estimate_daily_ranges(self.mt5, self.account, 'CADCHF', 1, ranges, ('CAD', 'CHF'))

    def test_uses_the_chart_worker_for_candles_and_rejects_a_changed_sizing_session(self):
        chart, sizing = Mock(), Mock()
        chart.snapshot.return_value = {'generation': 7}
        chart.submit.return_value = candles = {'forex_pair': ('CAD', 'CHF'),
                                               'ranges': [{'day': MONDAY, 'direction': 'up', 'low': 1., 'high': 1.1}]}
        sizing.snapshot.side_effect = [{'generation': 8}, {'generation': 8}, {'generation': 8}, {'generation': 9}]
        sizing.submit.return_value = {'currency': 'CNT'}
        sizing_id = 'a' * 24
        with patch.object(bridge, 'active_worker', return_value=chart), patch.dict(bridge.terminals.workers, {sizing_id: sizing}):
            result = bridge.get_daily_range('CADCHF', MONDAY, .25, 7, 8, sizing_id)
            self.assertEqual(result['currency'], 'CNT')
            chart.submit.assert_called_once_with('daily-range-candles', 'daily-range-candles',
                                                {'symbol': 'CADCHF', 'week_start': MONDAY}, priority=9)
            sizing.submit.assert_called_once_with('daily-range-estimate', 'daily-range-estimate',
                                                 {'symbol': 'CADCHF', 'lots': .25, **candles}, priority=9)
            with self.assertRaises(HTTPException) as error:
                bridge.get_daily_range('CADCHF', MONDAY, .25, 7, 8, sizing_id)
            self.assertEqual(error.exception.status_code, 503)
