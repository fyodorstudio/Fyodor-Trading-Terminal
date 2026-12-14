import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch
from uuid import uuid4

from fyodor_bridge import app as bridge
from fyodor_bridge.classic_clock import CLASSIC_SERVER, ClassicClock
from fyodor_bridge.runtime_activity import HeartbeatRegistry
from fyodor_bridge.trade_receipts import TradeReceipts


class FakeWorker:
    def __init__(self, server, login, generation, symbol):
        self.status = dict(connected=True, account_server=server, account_login=login, generation=generation)
        self.symbol = symbol
        self.orders = []

    def snapshot(self):
        return self.status.copy()

    def submit(self, category, operation, arguments=None, **options):
        if operation == 'market-watch':
            return [{'symbol': self.symbol}]
        if operation == 'ohlc':
            return dict(bars=[{'time': self.status['generation']}], start_pos=0, next_start_pos=1, has_older=False)
        if operation == 'trade-submit':
            self.orders.append(arguments['request'])
            return {'status': 'done', 'message': self.status['account_server']}
        raise AssertionError(operation)


async def request(path, terminal, payload=None, tab='tab-a'):
    messages = []
    headers = [(b'x-fyodor-terminal', terminal.encode()), (b'x-fyodor-tab', tab.encode()),
               (b'x-fyodor-trade', b'1'), (b'content-type', b'application/json')]
    route, _, query = path.partition('?')
    body_sent = False

    async def receive():
        nonlocal body_sent
        if body_sent:
            await asyncio.Event().wait()
        body_sent = True
        return {'type': 'http.request', 'body': json.dumps(payload).encode() if payload else b'', 'more_body': False}

    async def send(message):
        messages.append(message)

    await bridge.app({'type': 'http', 'method': 'POST' if payload else 'GET', 'path': '/api/v1' + route,
                      'query_string': query.encode(), 'headers': headers, 'scheme': 'http',
                      'server': ('test', 80), 'client': ('test', 1), 'http_version': '1.1'}, receive, send)
    return messages[0]['status'], json.loads(b''.join(item.get('body', b'') for item in messages))


class TerminalRoutingTest(IsolatedAsyncioTestCase):
    async def test_concurrent_tabs_and_order_receipts_use_their_own_terminal(self):
        pepperstone = FakeWorker('Pepperstone-Demo', 10, 1, 'EURUSD')
        classic = FakeWorker(CLASSIC_SERVER, 20, 2, 'EURUSDc')
        with (TemporaryDirectory() as directory,
              patch.object(bridge.terminals, 'workers', {'pepperstone': pepperstone, 'classic': classic}),
              patch.object(bridge.terminals, 'operations', {'pepperstone': HeartbeatRegistry(), 'classic': HeartbeatRegistry()}),
              patch.object(bridge.terminals, 'last_accounts', {}),
              patch.object(bridge, 'trade_receipts', TradeReceipts(Path(directory) / 'receipts.sqlite3'))):
            pepper_watch, classic_watch, classic_chart = await asyncio.gather(
                request('/market-watch', 'pepperstone'),
                request('/market-watch', 'classic', tab='tab-b'),
                request('/ohlc?symbol=EURUSDc&timeframe=M1', 'classic', tab='tab-b'),
            )
            self.assertEqual(pepper_watch[1]['symbols'], [{'symbol': 'EURUSD'}])
            self.assertEqual(classic_watch[1]['symbols'], [{'symbol': 'EURUSDc'}])
            self.assertEqual(classic_chart[1]['source_generation'], 2)
            _, health = await request('/health', 'classic', tab='tab-b')
            self.assertEqual(health['mt5']['account_server'], CLASSIC_SERVER)
            self.assertEqual({entry['id'] for entry in health['mt5_terminals']}, {'pepperstone', 'classic'})
            self.assertEqual((await request('/market-watch', 'missing'))[0], 503)
            order = dict(request_id=str(uuid4()), login='20', server=CLASSIC_SERVER,
                         symbol='EURUSDc', side='buy', volume=0.01, sl=0, tp=0)
            _, wrong_account = await request('/trading/orders', 'pepperstone', order)
            self.assertEqual(wrong_account['status'], 'rejected')
            self.assertFalse(pepperstone.orders)
            self.assertEqual((await request('/trading/orders', 'classic', order))[1]['status'], 'done')
            self.assertEqual((await request('/trading/orders', 'classic', order))[1]['status'], 'done')
            self.assertEqual(len(classic.orders), 1)
            receipt = '/trading/receipts/' + order['request_id']
            self.assertEqual((await request(receipt, 'pepperstone'))[0], 404)
            self.assertEqual((await request(receipt, 'classic'))[1]['status'], 'done')


class ClassicClockTest(TestCase):
    def test_static_or_misaligned_ticks_do_not_verify_execution_clock(self):
        probe = ClassicClock()
        fresh = {'EURUSDc': 4_600_000, 'GBPUSDc': 4_599_500}
        self.assertIsNone(probe.check(fresh, 1000))
        self.assertIsNone(probe.check(fresh, 1001))
        self.assertEqual(probe.check({name: stamp + 2000 for name, stamp in fresh.items()}, 1002), 3600)
        self.assertIsNone(probe.check(fresh, 1006))
        self.assertIsNone(probe.check({name: stamp + 3_600_000 for name, stamp in fresh.items()}, 1007))
