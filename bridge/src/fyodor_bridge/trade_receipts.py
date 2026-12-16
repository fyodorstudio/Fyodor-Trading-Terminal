from __future__ import annotations

from contextlib import contextmanager
import json
from pathlib import Path
import sqlite3
from time import time
from uuid import uuid4

from .trading import _magic, outcome


class TradeReceipts:
    def __init__(self, path: Path):
        self.path = path
        self.instance = str(uuid4())

    @contextmanager
    def _connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path)
        try:
            with connection:
                connection.execute("""
                    CREATE TABLE IF NOT EXISTS trade_receipts (
                        id TEXT PRIMARY KEY, request TEXT NOT NULL, created REAL NOT NULL,
                        instance TEXT NOT NULL, result TEXT
                    )
                """)
                yield connection
        finally:
            connection.close()

    def claim(self, request):
        request_id = request["request_id"]
        payload = json.dumps(request, sort_keys=True)
        created = time()
        with self._connect() as connection:
            cursor = connection.execute("INSERT OR IGNORE INTO trade_receipts VALUES (?, ?, ?, ?, NULL)",
                                        (request_id, payload, created, self.instance))
            if cursor.rowcount:
                return created, None
            old_payload, result = connection.execute("SELECT request, result FROM trade_receipts WHERE id = ?",
                                                     (request_id,)).fetchone()
        if payload != old_payload:
            raise ValueError("This trade request ID is already associated with a different request.")
        return None, json.loads(result) if result else outcome("pending", "Waiting for MT5 to return a result.")

    def finish(self, request_id, result, *, reconcile=False):
        with self._connect() as connection:
            current = connection.execute("SELECT result FROM trade_receipts WHERE id = ?", (request_id,)).fetchone()[0]
            if reconcile and current and json.loads(current)["status"] not in ("unknown", "placed"):
                return json.loads(current)
            connection.execute("UPDATE trade_receipts SET result = ? WHERE id = ?", (json.dumps(result), request_id))
        return result

    def read(self, request_id):
        with self._connect() as connection:
            row = connection.execute("SELECT request, created, instance, result FROM trade_receipts WHERE id = ?",
                                     (request_id,)).fetchone()
        if row is None:
            return None
        payload, created, instance, result = row
        if result:
            status = json.loads(result)
        elif instance == self.instance:
            status = outcome("pending", "Waiting for MT5 to return a result.")
        else:
            status = outcome("unknown", "The bridge restarted before recording the result.")
        return json.loads(payload), created, status

    def label_trades(self, snapshot, rows):
        if not rows:
            return snapshot
        open_magic, open_orders, close_magic = set(), set(), set()
        with self._connect() as connection:
            matches = connection.execute('''SELECT request, result FROM trade_receipts
                WHERE json_extract(request, '$.server') = ? AND json_extract(request, '$.login') = ?
                AND (json_type(request, '$.close_side') IS NOT NULL OR
                    (json_type(request, '$.side') IS NOT NULL AND json_type(request, '$.order_ticket') IS NULL
                     AND json_type(request, '$.cancel_order_ticket') IS NULL))''',
                (snapshot['server'], snapshot['login']))
            for request, result in matches:
                receipt = json.loads(result) if result else {}
                if receipt.get('status') == 'rejected':
                    continue
                payload = json.loads(request)
                if 'close_side' in payload:
                    close_magic.add((payload['symbol'], str(_magic(payload))))
                else:
                    scope = payload['symbol'], payload['side']
                    open_magic.add((*scope, str(_magic(payload))))
                    if receipt.get('order'):
                        open_orders.add((*scope, receipt['order']))
        for row in rows:
            scope = row['symbol'], row['side']
            magic, order = row.pop('opening_magic', None), row.pop('opening_order', None)
            if (*scope, magic) in open_magic or (*scope, order) in open_orders:
                row['opened_from'] = 'fyodor'
            if exits := row.pop('exit_fills', None):
                labels = [f"MA crossover ({fill['frame']})" if fill.get('frame') else
                          'Manual · Fyodor' if (row['symbol'], fill['magic']) in close_magic else fill['reason']
                          for fill in exits]
                row['exit_reason'] = ' / '.join(dict.fromkeys(labels))
        return snapshot
