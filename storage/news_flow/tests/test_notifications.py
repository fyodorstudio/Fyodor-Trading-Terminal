import asyncio
from base64 import b64encode
from concurrent.futures import Future
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from storage.news_flow.collector import NewsCollector, WORKERS
from storage.news_flow.notifications import NewsNotifier, publish
from storage.news_flow.phone import phone_app
from storage.news_flow.store import NewsStore
from storage.news_flow.phone_setup import NTFY_SERVER, hosted_topic, prepare


async def request(app, method, path, body=None, login=None):
    headers = [(b'content-type', b'application/json')]
    if login:
        headers.append((b'authorization', b'Basic ' + b64encode(login.encode())))
    messages = []
    async def receive():
        return {'type': 'http.request', 'body': json.dumps(body).encode(), 'more_body': False}
    async def send(message):
        messages.append(message)
    await app({'type': 'http', 'http_version': '1.1', 'scheme': 'http', 'method': method,
               'path': path.partition('?')[0], 'query_string': path.partition('?')[2].encode(), 'headers': headers,
               'client': ('127.0.0.1', 1), 'server': ('test', 80)}, receive, send)
    return messages[0]['status'], b''.join(message.get('body', b'') for message in messages if message['type'] == 'http.response.body')


def drain_notifier(notifier, expected):
    latest = notifier.store.arrivals(mode='all')['cursor']
    delivered = 0
    for _ in range(expected):
        if notifier.cursor == latest:
            break
        previous = notifier.last_sent
        notifier.tick()
        if notifier.last_sent is not previous:
            delivered += notifier.last_sent['count']
    if notifier.cursor != latest:
        raise AssertionError('The notifier did not consume the complete batch')
    return delivered


class NewsNotificationTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.store = NewsStore(self.root)
        self.source = self.store.sources()[0]
        with self.store.database() as db:
            db.execute("DELETE FROM sources WHERE id!='reuters'")
        self.now = int(time.time() * 1000)
        self.store.success(self.source, [], '', '', self.now)
        self.sent = []
        self.notifier = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        self.notifier.root.mkdir(parents=True)
        (self.notifier.root / 'setup.json').write_text(json.dumps({'topic': 'private-test', 'publisher_password': 'never-expose', 'reader_password': 'phone-login'}))

    def add(self, identity, title='Oil supply surprise', published=None, history=False):
        self.store.success(self.source, [{'identity': identity, 'title': title, 'url': f'https://example.com/{identity}',
                           'summary': '', 'publisher': 'Reuters', 'published_at': self.now if published is None else published}], '', '', self.now + 1, update_status=not history)

    def test_late_collection_filters_edits_history_and_restart_without_browser(self):
        rules = {'include': 'oil', 'exclude': 'India', 'hidden': []}
        self.notifier.configure(rules, 'included')
        self.add('late', published=self.now - 6*3600000)
        self.add('excluded', 'India oil trade')
        self.add('unmatched', 'Football results')
        self.add('archive', history=True)
        self.notifier.tick()
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0]['title'], 'Oil supply surprise')
        self.assertEqual(self.sent[0]['click'], 'https://example.com/late')
        self.assertEqual(self.notifier.last_sent['received_at'], self.now + 1)
        self.notifier.tick()
        self.assertEqual(len(self.sent), 1, 'Repeat polls are silent')
        self.notifier.configure({**rules, 'include': 'yen'})
        self.add('edit', 'Yen intervention warning')
        self.notifier.tick()
        self.assertEqual(len(self.sent), 2, 'Latest synchronized rules apply without a browser listener')
        restarted = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        restarted.tick()
        self.assertEqual(len(self.sent), 2, 'Restart establishes a baseline; no backlog replay')
        restarted.configure({**rules, 'hidden': ['reuters']}, 'all')
        self.add('hidden')
        restarted.tick()
        self.assertEqual(len(self.sent), 2)
        restarted.configure(rules, 'off')
        self.add('off')
        restarted.tick()
        restarted.configure(rules, 'all')
        restarted.tick()
        self.assertEqual(len(self.sent), 2, 'Enabling does not replay headlines collected while off')

    def test_delivery_failure_preserves_cursor_and_bounded_message(self):
        self.notifier.configure({'include': '', 'exclude': '', 'hidden': []}, 'all')
        for i in range(15):
            self.add(str(i), 'Yen ' + '\u00a5' * 1500)
        baseline = self.notifier.cursor
        with patch.object(self.notifier, 'sender', side_effect=OSError('unavailable')):
            with self.assertRaises(OSError):
                self.notifier.tick()
        self.assertEqual(self.notifier.cursor, baseline)
        self.notifier.tick()
        self.assertEqual(self.notifier.last_sent['count'], 8)
        self.assertLess(len(self.sent[0]['message'].encode()), 4096)
        self.notifier.tick()
        self.assertEqual(len(self.sent), 2)
        self.assertEqual(self.notifier.last_sent['count'], 7)
        self.assertIn('https://example.com/14', self.sent[1]['message'])
        self.assertNotIn('publisher_password', self.notifier.status())

    def test_restart_recovers_unsent_live_collection_without_replaying_sent_items(self):
        self.notifier.configure({'include': 'oil', 'exclude': '', 'hidden': [], 'max_age_seconds': 86400}, 'included')
        self.add('sent')
        self.notifier.tick()
        self.add('missed', published=self.now - 6*3600000)
        self.add('history', history=True)
        restarted = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        restarted.tick()
        self.assertEqual(len(self.sent), 2)
        self.assertEqual(self.sent[-1]['click'], 'https://example.com/missed')
        again = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        again.tick()
        self.assertEqual(len(self.sent), 2, 'Successful delivery checkpoints survive repeated restarts')

    def test_restart_retries_failed_delivery_and_keeps_age_limits(self):
        self.notifier.configure({'include': 'oil', 'exclude': '', 'hidden': [], 'max_age_seconds': 3600}, 'included')
        self.add('old', published=self.now - 6*3600000)
        self.add('fresh')
        with patch.object(self.notifier, 'sender', side_effect=OSError('offline')):
            with self.assertRaises(OSError):
                self.notifier.tick()
        restarted = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        restarted.tick()
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0]['click'], 'https://example.com/fresh')
        self.assertEqual(restarted.last_sent['count'], 1)

    def test_cursor_corruption_restore_and_expired_discoveries_are_safe(self):
        self.notifier.configure({'include': 'oil', 'exclude': '', 'hidden': []}, 'included')
        for value in ['bad json', 'true', '-1', '99999', '{}']:
            (self.notifier.root / 'delivery-cursor.json').write_text(value)
            restarted = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
            restarted.tick()
        self.assertEqual(self.sent, [])
        self.notifier.cursor = 0
        self.add('expired')
        with self.store.database() as db:
            db.execute('UPDATE arrivals SET received_at=?', (self.now - 901000,))
        restarted = NewsNotifier(self.store, lambda setup, body: self.sent.append(body))
        (restarted.root / 'delivery-cursor.json').write_text('0')
        restarted.tick()
        self.assertEqual(self.sent, [], 'Recovery is bounded by discovery freshness, independently of publication age')

    def test_failed_checkpoint_does_not_advance_recovery_cursor(self):
        self.notifier.configure({'include': 'oil', 'exclude': '', 'hidden': []}, 'included')
        self.add('checkpoint-retry')
        baseline = self.notifier.cursor
        with patch.object(self.notifier, '_checkpoint', side_effect=OSError('disk unavailable')):
            with self.assertRaises(OSError):
                self.notifier.tick()
        self.assertEqual(self.notifier.cursor, baseline)
        self.notifier.tick()
        self.assertGreater(self.notifier.cursor, baseline)
        self.assertEqual(json.loads((self.notifier.root / 'delivery-cursor.json').read_text()), self.notifier.cursor)

    def test_scheduler_reserves_capacity_for_other_hosts_and_never_queues_unbounded(self):
        with self.store.database() as db:
            db.execute('DELETE FROM sources')
        for i in range(20):
            self.store.save_source(f'Google {i}', f'https://news.google.com/rss/search?q={i}')
        for i in range(10):
            self.store.save_source(f'Official {i}', f'https://bank{i}.example/feed')
        submitted = []
        class Pool:
            def submit(self, function, source, failures):
                submitted.append(source)
                return Future()
        collector = NewsCollector(self.store)
        collector.pool = Pool()
        collector.tick()
        self.assertEqual(len(submitted), WORKERS)
        self.assertEqual(sum('news.google.com' in row['url'] for row in submitted), 2)
        collector.tick()
        self.assertEqual(len(submitted), WORKERS, 'No executor backlog beyond active capacity')
        for future in collector.pending.values():
            future.set_result(None)
        collector.tick()
        self.assertLessEqual(len(collector.pending), WORKERS)

    def test_phone_gateway_requires_reader_and_blocks_mutations_credentials_and_traversal(self):
        app = phone_app(self.root, self.root / 'assets', {'reader_password': 'phone-login'})
        async def run():
            self.assertEqual((await request(app, 'GET', '/news'))[0], 401)
            self.assertEqual((await request(app, 'GET', '/news', login='reader:wrong'))[0], 401)
            self.assertEqual((await request(app, 'GET', '/storage-api/news-flow/notifications', login='reader:phone-login'))[0], 404)
            self.assertEqual((await request(app, 'GET', '/storage-api/news-flow/arrivals', login='reader:phone-login'))[0], 404)
            self.assertEqual((await request(app, 'PUT', '/storage-api/news-flow/sources', {}, 'reader:phone-login'))[0], 405)
            self.assertEqual((await request(app, 'GET', '/assets/../../setup.json', login='reader:phone-login'))[0], 404)
            self.assertEqual((await request(app, 'GET', '/news', login='reader:phone-login'))[0], 503)
        asyncio.run(run())

    def test_notification_api_persists_mode_profile_and_validates_rules(self):
        from storage.app import create_app
        app = create_app(self.root, run_collector=False)
        async def run():
            prefix = '/api/v1/news-flow'
            result, body = await request(app, 'PUT', prefix + '/notifications', {'mode': 'included', 'include': 'oil', 'hidden': ['reuters']})
            self.assertEqual(result, 200)
            self.assertEqual(json.loads(body)['mode'], 'included')
            await request(app, 'PUT', prefix + '/notifications/rules', {'include': 'yen', 'exclude': 'India', 'hidden': [], 'market_relevance': True, 'preset_version': 3})
            self.assertEqual(json.loads((await request(app, 'GET', prefix + '/notifications'))[1])['mode'], 'included')
            profile = json.loads((await request(app, 'GET', prefix + '/phone-profile'))[1])
            self.assertEqual(profile, {'include': 'yen', 'exclude': 'India', 'hidden': [], 'market_relevance': True, 'preset_version': 4, 'max_age_seconds': 86400, 'filter_policy': '{}'})
            self.assertNotIn('reader_password', profile)
            self.assertEqual((await request(app, 'PUT', prefix + '/notifications', {'mode': 'bad'}))[0], 422)
            self.assertEqual((await request(app, 'PUT', prefix + '/notifications', {'mode': 'all', 'include': ','.join(f'word{i}' for i in range(501))}))[0], 422)
        asyncio.run(run())

    def test_hosted_topic_is_new_and_stable_and_home_login_is_preserved(self):
        with patch.dict('os.environ', {'FYODOR_PHONE_LAN_ADDRESS': '192.168.1.10'}):
            self.assertEqual(prepare(self.notifier.root)['reader_password'], 'phone-login')
        topic = hosted_topic(self.notifier.root)
        self.assertRegex(topic, r'^fyodor-news-[0-9a-f]{32}$')
        self.assertNotEqual(topic, 'private-test')
        self.assertEqual(hosted_topic(self.notifier.root), topic)
        status = self.notifier.status()['connection']
        self.assertEqual(status, {'topic': topic, 'feed': f'{NTFY_SERVER}/{topic}',
                                  'home_reader': {'url': 'http://192.168.1.10:8005/news', 'password': 'phone-login'}})
        self.assertNotIn('never-expose', json.dumps(status))

    def test_hosted_publisher_uses_https_without_credentials_and_links_articles(self):
        class Acknowledgement:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): return b'{"id":"ack"}'
        self.notifier.configure({'include': 'oil', 'exclude': '', 'hidden': []}, 'included')
        self.add('first')
        self.add('second')
        with patch.object(self.notifier, 'sender', publish), patch('storage.news_flow.notifications.urlopen', return_value=Acknowledgement()) as send:
            self.notifier.tick()
        request = send.call_args.args[0]
        self.assertEqual(request.full_url, NTFY_SERVER + '/')
        self.assertEqual(request.get_method(), 'POST')
        self.assertIsNone(request.get_header('Authorization'))
        message = json.loads(request.data)
        self.assertEqual(message['topic'], hosted_topic(self.notifier.root))
        self.assertEqual(message['click'], f"{NTFY_SERVER}/{message['topic']}")
        self.assertIn('https://example.com/first', message['message'])
        self.assertIn('https://example.com/second', message['message'])
        self.assertNotIn('phone-login', json.dumps(message))

    def test_hosted_delivery_skips_local_article_links_without_holding_the_cursor(self):
        self.notifier.configure({'include': '', 'exclude': '', 'hidden': []}, 'all')
        self.store.success(self.source, [dict(identity='local', title='Local-only title',
                          url='http://172.16.0.2/private', summary='', publisher='Local feed',
                          published_at=self.now)], '', '', self.now + 1)
        self.add('public')
        self.notifier.tick()
        self.assertEqual([card['click'] for card in self.sent], ['https://example.com/public'])
        self.assertEqual(self.notifier.cursor, self.store.arrivals(mode='all')['cursor'])
