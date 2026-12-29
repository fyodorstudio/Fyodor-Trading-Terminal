import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch
from uuid import uuid4

from fyodor_bridge import app as bridge
from fyodor_bridge.calendar_ingestion import CalendarStore
from fyodor_bridge.classic_clock import CLASSIC_SERVER, ClassicClock
from fyodor_bridge.market_data import read_market_watch
from fyodor_bridge.runtime_activity import ActivityLedger, HeartbeatRegistry
from fyodor_bridge.trade_receipts import TradeReceipts


class FakeWorker:
    def __init__(self, server, login, generation, symbol):
        self.status = dict(connected=True, account_server=server, account_login=login, generation=generation)
        self.symbol = symbol
        self.orders = []
        self.candle_symbols = []

    def snapshot(self):
        return self.status.copy()

    def submit(self, category, operation, arguments=None, **options):
        if operation == 'market-watch':
            return [{'symbol': self.symbol}]
        if operation == 'ohlc':
            self.candle_symbols.append(arguments['symbol'])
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
    async def test_cash_index_symbol_from_market_watch_reaches_its_terminal(self):
        classic = FakeWorker(CLASSIC_SERVER, 20, 1, '$US100c')
        pepperstone = FakeWorker('Pepperstone-Demo', 10, 2, 'US100')
        with patch.object(bridge.terminals, 'workers', {'classic': classic, 'pepperstone': pepperstone}):
            watch = await request('/market-watch', 'classic')
            self.assertEqual(watch[1]['symbols'][0]['symbol'], '$US100c')
            for route, query in (('/ohlc', ''), ('/chart/candles', '&pane=2'), ('/technical/candles', '')):
                status, response = await request(f'{route}?symbol=%24US100c&timeframe=H1&count=2{query}', 'classic')
                self.assertEqual(status, 200)
                self.assertEqual(response['symbol'], '$US100c')
            self.assertEqual(classic.candle_symbols, ['$US100c'] * 3)
            self.assertEqual(pepperstone.candle_symbols, [])
            self.assertEqual((await request('/ohlc?symbol=%24US100c%2Fwrong&timeframe=H1', 'classic'))[0], 422)

    async def test_auto_calendar_accepts_single_classic_and_requires_a_sole_terminal_to_switch(self):
        server = 1_800_000_000
        payload = dict(protocol_version=1, sent_at_local_seconds=server, kind='snapshot', snapshot_id='one',
                       server_time_seconds=server, gmt_time_seconds=server - 3600, server_utc_offset_seconds=3600)
        classic = FakeWorker(CLASSIC_SERVER, 20, 1, 'EURUSDc')
        pepperstone = FakeWorker('Pepperstone-Demo', 10, 2, 'EURUSD')
        pepperstone.status['connected'] = False
        with (patch.object(bridge, 'calendar_store', CalendarStore(ActivityLedger(), automatic=True)),
              patch.object(bridge.terminals, 'workers', {'classic': classic, 'pepperstone': pepperstone}),
              patch('fyodor_bridge.calendar_ingestion.utc_milliseconds', return_value=server * 1000) as now):
            self.assertIsNone((await request('/health', 'classic'))[1]['calendar_source_id'])
            classic_payload = {**payload, 'source_id': CLASSIC_SERVER, 'instance_id': 'classic'}
            self.assertTrue((await request('/calendar/ingest', 'classic', classic_payload))[1]['committed'])
            self.assertEqual((await request('/health', 'pepperstone'))[1]['calendar_source_id'], CLASSIC_SERVER)
            self.assertEqual((await request('/calendar', 'pepperstone'))[1]['source']['instance_id'], 'classic')
            pepper_payload = {**payload, 'source_id': 'Pepperstone-Demo', 'instance_id': 'pepperstone'}
            pepperstone.status['connected'] = True
            now.return_value += 31_000
            self.assertTrue((await request('/calendar/ingest', 'pepperstone', pepper_payload))[1]['standby'])
            self.assertEqual((await request('/calendar', 'classic'))[1]['source']['status'], 'stale')
            classic.status['connected'] = False
            self.assertTrue((await request('/calendar/ingest', 'pepperstone', pepper_payload))[1]['committed'])
            self.assertEqual((await request('/health', 'classic'))[1]['calendar_source_id'], 'Pepperstone-Demo')

    async def test_primary_calendar_is_independent_of_the_chart_terminal_and_instance(self):
        primary = 'Pepperstone-Demo'
        server = 1_800_000_000
        payload = dict(protocol_version=1, source_id=primary, publisher_key='main', instance_id='first',
                       kind='snapshot', snapshot_id='snapshot', sent_at_local_seconds=server, server_time_seconds=server,
                       gmt_time_seconds=server - 7200, server_utc_offset_seconds=7200)
        with (patch.object(bridge, 'calendar_store', CalendarStore(ActivityLedger(), primary, 'main')),
              patch('fyodor_bridge.calendar_ingestion.utc_milliseconds', return_value=server * 1000) as now):
            for standby in ({**payload, 'source_id': CLASSIC_SERVER}, {**payload, 'publisher_key': 'standby'}):
                self.assertTrue((await request('/calendar/ingest', 'classic', standby))[1]['standby'])
            self.assertTrue((await request('/calendar/ingest', 'pepperstone', payload))[1]['committed'])
            for terminal in ('pepperstone', 'classic'):
                self.assertEqual((await request('/calendar', terminal))[1]['source']['instance_id'], 'first')
                self.assertEqual((await request('/health', terminal))[1]['calendar_source_id'], primary)
            restarted = {**payload, 'instance_id': 'second'}
            self.assertTrue((await request('/calendar/ingest', 'classic', restarted))[1]['standby'])
            now.return_value += 31_000
            self.assertEqual((await request('/calendar', 'classic'))[1]['source']['status'], 'stale')
            self.assertTrue((await request('/calendar/ingest', 'classic', restarted))[1]['committed'])
            self.assertEqual((await request('/calendar', 'pepperstone'))[1]['source']['instance_id'], 'second')

    async def test_calendar_snapshots_survive_interleaved_publishers(self):
        server = 1_800_000_000
        publisher = dict(protocol_version=1, instance_id='same-id', sent_at_local_seconds=server,
                         server_time_seconds=server, gmt_time_seconds=server - 7200, server_utc_offset_seconds=7200)
        event = dict(value_id='1', event_id='7', server_time_seconds=server, period_seconds=server,
                     revision=0, currency='USD', country_code='US', country_name='United States', name='Test release',
                     event_code='test', importance='high', unit=0, multiplier=0, digits=1, time_mode=0, impact='none')
        pepperstone = FakeWorker('Pepperstone-Demo', 10, 1, 'EURUSD')
        classic = FakeWorker(CLASSIC_SERVER, 20, 2, 'EURUSDc')
        with (patch.object(bridge, 'calendar_store', CalendarStore(ActivityLedger())),
              patch.object(bridge.terminals, 'workers', {'pepperstone': pepperstone, 'classic': classic}),
              patch.object(bridge.terminals, 'operations', {'pepperstone': HeartbeatRegistry(), 'classic': HeartbeatRegistry()}),
              patch.object(bridge.terminals, 'last_accounts', {})):
            legacy = {**publisher, 'instance_id': 'legacy-id', 'kind': 'snapshot', 'snapshot_id': 'legacy',
                      'events': [event]}
            self.assertEqual((await request('/calendar/ingest', 'pepperstone', legacy))[0], 200)
            self.assertEqual((await request('/calendar', 'pepperstone'))[1]['source']['instance_id'], 'legacy-id')
            self.assertEqual((await request('/calendar', 'classic'))[1]['events'], [])
            self.assertEqual(len((await request('/calendar?instance_id=legacy-id', 'pepperstone'))[1]['events']), 1)
            self.assertEqual((await request('/calendar?source_id=EGlobalTrade-Classic&instance_id=legacy-id', 'classic'))[1]['events'], [])

            first = {**publisher, 'source_id': 'Pepperstone-Demo', 'kind': 'snapshot', 'snapshot_id': 'one',
                     'chunk_count': 2, 'events': [event]}
            status, response = await request('/calendar/ingest', 'pepperstone', first)
            self.assertEqual(status, 200)
            self.assertFalse(response['committed'])
            self.assertTrue(response['supports_missing_event_ids'])
            self.assertEqual((await request('/calendar/ingest', 'pepperstone', {**first, 'chunk_index': 2}))[0], 409)
            self.assertEqual((await request('/calendar/ingest', 'pepperstone', {**first, 'events': []}))[0], 409)

            other = {**publisher, 'source_id': CLASSIC_SERVER, 'kind': 'snapshot', 'snapshot_id': 'one',
                     'events': [{**event, 'value_id': '3'}], 'missing_event_ids': ['999070001']}
            self.assertTrue((await request('/calendar/ingest', 'classic', other))[1]['committed'])
            restarted = {**publisher, 'source_id': 'Pepperstone-Demo', 'kind': 'heartbeat', 'instance_id': 'restart'}
            self.assertTrue((await request('/calendar/ingest', 'pepperstone', restarted))[1]['snapshot_required'])
            second = {**first, 'chunk_index': 1, 'events': [{**event, 'value_id': '2'}]}
            self.assertTrue((await request('/calendar/ingest', 'pepperstone', second))[1]['committed'])
            _, health = await request('/health', 'pepperstone')
            self.assertEqual(health['calendar']['event_count'], 2)
            self.assertEqual(len(health['calendar_publishers']), 4)
            _, snapshot = await request('/calendar?source_id=Pepperstone-Demo&instance_id=same-id', 'classic')
            self.assertEqual([row['value_id'] for row in snapshot['events']], ['1', '2'])
            partial = {**first, 'snapshot_id': 'later', 'window_from_server_seconds': server + 1, 'events': []}
            self.assertFalse((await request('/calendar/ingest', 'pepperstone', partial))[1]['committed'])
            _, snapshot = await request('/calendar', 'pepperstone')
            self.assertEqual([row['value_id'] for row in snapshot['events']], ['1', '2'])
            _, snapshot = await request('/calendar', 'classic')
            self.assertEqual([row['value_id'] for row in snapshot['events']], ['3'])
            self.assertEqual(snapshot['source']['missing_event_ids'], ['999070001'])
            self.assertEqual(snapshot['source']['status'], 'live')
            delta = {**other, 'kind': 'delta', 'events': [{**event, 'value_id': '4'}],
                     'missing_event_ids': ['999070002']}
            self.assertEqual((await request('/calendar/ingest', 'classic', delta))[0], 200)
            _, snapshot = await request('/calendar', 'classic')
            self.assertEqual([row['value_id'] for row in snapshot['events']], ['3', '4'])
            self.assertEqual(snapshot['source']['missing_event_ids'], ['999070001', '999070002'])
            _, health = await request('/health', 'pepperstone')
            self.assertEqual(health['calendar']['missing_event_ids'], [])

            recovered = {**other, 'snapshot_id': 'recovered', 'chunk_count': 2, 'missing_event_ids': []}
            self.assertFalse((await request('/calendar/ingest', 'classic', recovered))[1]['committed'])
            self.assertEqual((await request('/calendar/ingest', 'classic', {**recovered, 'missing_event_ids': ['9']}))[0], 409)
            _, health = await request('/health', 'classic')
            self.assertEqual(health['calendar']['missing_event_ids'], ['999070001', '999070002'])
            recovered_tail = {**recovered, 'chunk_index': 1, 'events': [{**event, 'value_id': '4'},
                              {**event, 'event_id': '999070001', 'value_id': '5'}]}
            self.assertTrue((await request('/calendar/ingest', 'classic', recovered_tail))[1]['committed'])
            _, snapshot = await request('/calendar', 'classic')
            self.assertEqual([row['value_id'] for row in snapshot['events']], ['3', '4', '5'])
            self.assertEqual(snapshot['source']['missing_event_ids'], [])
            classic.status.update(connected=False, account_server=None)
            classic.terminal_path = 'D:/Classic/terminal64.exe'
            self.assertEqual((await request('/calendar', 'classic'))[1]['events'], [])
            _, health = await request('/health', 'classic')
            self.assertIsNone(health['calendar']['instance_id'])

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
        self.assertIsNone(probe.check(fresh, 1000, 3600))
        self.assertIsNone(probe.check(fresh, 1001, 3600))
        self.assertEqual(probe.check({name: stamp + 2000 for name, stamp in fresh.items()}, 1002, 3600), 3600)
        self.assertIsNone(probe.check(fresh, 1006, 3600))
        summer = {name: stamp + 3_607_000 for name, stamp in fresh.items()}
        self.assertIsNone(probe.check(summer, 1007, 3600))
        self.assertIsNone(probe.check(summer, 1007, 7200))
        self.assertEqual(probe.check({name: stamp + 2000 for name, stamp in summer.items()}, 1009, 7200), 7200)
        self.assertIsNone(probe.check({name: stamp - 3_597_000 for name, stamp in summer.items()}, 1010, 3600))

    def test_market_watch_preserves_native_folder_order_when_requested(self):
        symbols = [SimpleNamespace(name=name, visible=visible, path=f'{folder}\\{name}')
                   for name, visible, folder in [('USDJPYc', True, 'Cent symbols\\Forex'),
                      ('AAPLc', True, 'Cent symbols\\Stocks'), ('GOLDc', False, 'Cent symbols\\Commodities'),
                      ('EURUSDc', True, 'Cent symbols\\Forex')]]
        mt5 = SimpleNamespace(symbols_get=lambda: symbols)
        self.assertEqual([(row['symbol'], row['folder']) for row in read_market_watch(mt5)],
                         [('EURUSDc', 'Cent symbols\\Forex'), ('USDJPYc', 'Cent symbols\\Forex'),
                          ('AAPLc', 'Cent symbols\\Stocks')])
        self.assertEqual([row['symbol'] for row in read_market_watch(mt5, include_folders=False)],
                         ['AAPLc', 'EURUSDc', 'USDJPYc'])

    def test_market_watch_preserves_point_and_candle_price_basis(self):
        symbols = [SimpleNamespace(name='STOCK', visible=True, digits=0, point=1, chart_mode=1, bid=101, ask=103, last=102),
                   SimpleNamespace(name='EURUSD', visible=True, digits=5, point=0.00001, bid=1.1, ask=1.10012)]
        mt5 = SimpleNamespace(symbols_get=lambda: symbols)
        forex, stock = read_market_watch(mt5)
        self.assertEqual((stock['precision'], stock['point'], stock['daily_range_price']), (0, 1, 102))
        self.assertEqual((forex['precision'], forex['point'], forex['daily_range_price']), (5, 0.00001, 1.1))
        symbols[0].last = 0
        self.assertIsNone(read_market_watch(mt5)[1]['daily_range_price'])
