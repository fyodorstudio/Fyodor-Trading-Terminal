from unittest import TestCase
from unittest.mock import Mock, patch

from fastapi import HTTPException

from fyodor_bridge import app as bridge


class TechnicalCandlesTest(TestCase):
    def test_older_reads_use_the_native_cursor_and_do_not_supersede_the_chart(self):
        worker = Mock()
        worker.snapshot.return_value = {"generation": 4}
        worker.submit.return_value = {
            "bars": [{"time": 1_790_000_000}],
            "start_pos": 0,
            "next_start_pos": 1,
            "has_older": True,
        }
        before = 1_790_000_060
        with patch.object(bridge, "mt5_worker", worker):
            result = bridge.get_technical_candles("M1", "AUDUSD.a", 5000, before)

        worker.submit.assert_called_once_with(
            "ohlc-background", "ohlc",
            {"symbol": "AUDUSD.a", "timeframe": "M1", "start_pos": 0, "count": 5000,
             "before": before, "native_before": before},
            priority=9, supersede=False,
        )
        self.assertEqual(result["source_generation"], 4)
        self.assertEqual(result["bars"], worker.submit.return_value["bars"])

    def test_missing_background_history_returns_an_empty_page(self):
        worker = Mock()
        worker.snapshot.return_value = {"generation": 4}
        with patch.object(bridge, "mt5_worker", worker):
            for reason in ("No M5 history returned for EURNOKc", "No M5 bars are available for EURNOKc"):
                with self.subTest(reason=reason):
                    worker.submit.side_effect = RuntimeError(reason)
                    result = bridge.get_technical_candles("M5", "EURNOKc", 800, None)
                    self.assertEqual((result["symbol"], result["timeframe"], result["source_generation"]), ("EURNOKc", "M5", 4))
                    self.assertEqual(result["bars"], [])
                    self.assertFalse(result["has_older"])
                    with self.assertRaises(HTTPException) as chart:
                        bridge.get_ohlc("EURNOKc", "M5", 0, 800, None)
                    self.assertEqual(chart.exception.status_code, 404)

            worker.submit.side_effect = bridge.Mt5UnavailableError("Terminal disconnected")
            with self.assertRaises(HTTPException) as disconnected:
                bridge.get_technical_candles("M5", "EURNOKc", 800, None)
            self.assertEqual(disconnected.exception.status_code, 503)
