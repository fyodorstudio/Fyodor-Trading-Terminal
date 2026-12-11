from unittest import TestCase
from unittest.mock import Mock, patch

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
