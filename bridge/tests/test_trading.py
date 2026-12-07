import tempfile
import unittest
from pathlib import Path
from time import time
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import MetaTrader5 as constants

from fyodor_bridge.trade_receipts import TradeReceipts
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
        self.mt5.positions_get.return_value = ()
        self.mt5.orders_get.return_value = ()
        self.mt5.order_check.return_value = SimpleNamespace(retcode=0)
        self.mt5.order_send.return_value = SimpleNamespace(retcode=constants.TRADE_RETCODE_DONE, order=25, deal=26,
                                                           volume=0.02, price=1.1002, comment="Test broker result")
        self.order = MarketOrder(request_id=uuid4(), login="123", server="Demo", symbol="EURUSD",
                                 side="buy", volume=0.02, sl=1.099, tp=1.102, comment="test").model_dump(mode="json")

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

    def test_manual_trading_can_coexist_with_blocked_api_trading(self):
        self.mt5.terminal_info.return_value.trade_allowed = False
        snapshot = trade_snapshot(self.mt5, "EURUSD")
        self.assertFalse(snapshot["can_trade"])
        self.assertIn("Algo Trading in the MT5 toolbar", snapshot["trade_block"])
        self.assertIn("Manual MT5 trades", snapshot["trade_block"])
        self.mt5.terminal_info.return_value.tradeapi_disabled = True
        self.assertIn("external Python API", submit_trade(self.mt5, self.order, time())["message"])
        self.mt5.order_send.assert_not_called()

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
