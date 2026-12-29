"""Backend-owned Android delivery through ntfy.sh, independent of browser audio."""
from ipaddress import ip_address
import json
from threading import Event, RLock, Thread
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from .collector import retry_delay
from .relevance import migrate_include, PROFILE
from .filter_policy import migrate_policy
from .notification_format import hosted_payload
from .phone_setup import NTFY_SERVER, home_reader, hosted_topic


def publish(setup, payload):
    request = Request(NTFY_SERVER + '/', data=json.dumps({**payload, 'topic': setup['topic']}, ensure_ascii=False).encode(),
                      headers={'Content-Type': 'application/json', 'User-Agent': 'Fyodor-News-Flow/1.0'})
    with urlopen(request, timeout=5) as response:
        result = json.loads(response.read(32768))
        if not result.get('id'):
            raise ValueError('ntfy did not acknowledge the message')


def public_article(url):
    try:
        parsed = urlsplit(url)
    except ValueError:
        return False
    host = parsed.hostname or ''
    if parsed.scheme not in ('http', 'https') or parsed.username or parsed.password:
        return False
    try:
        return ip_address(host).is_global
    except ValueError:
        return '.' in host and not host.rstrip('.').endswith(('.local', '.localhost', '.internal', '.lan', '.home.arpa'))


class NewsNotifier:
    def __init__(self, store, sender=publish):
        self.store, self.sender = store, sender
        self.root = store.path.parent / 'phone'
        self.lock, self.stopped = RLock(), Event()
        self.thread = None
        self.cursor = None
        self.desktop_cursor = None
        self.retry_at = 0
        self.error = ''
        self.last_sent = None

    def settings(self):
        with self.lock:
            return self._settings()

    def _settings(self):
        try:
            result = json.loads((self.root / 'notifications.json').read_text(encoding='utf-8'))
            version = result.get('preset_version', 1)
            if version < PROFILE['version']:
                backup = self.root / ('notifications.before-relevance-v2.json' if version < 3 else 'notifications.before-relevance-v4.json')
                if not backup.exists():
                    backup.write_text(json.dumps(result), encoding='utf-8')
                if version < 3:
                    result.update(market_relevance=True, mode='off' if result.get('mode') == 'off' else 'included')
                result.update(include=migrate_include(result.get('include', ''), version), preset_version=PROFILE['version'],
                              filter_policy=migrate_policy(result.get('filter_policy', ''), version))
                temporary = self.root / 'notifications.json.tmp'
                temporary.write_text(json.dumps(result), encoding='utf-8')
                temporary.replace(self.root / 'notifications.json')
            result.setdefault('max_age_seconds', 86400)
            result.setdefault('filter_policy', '{}')
            return result
        except FileNotFoundError:
            return {'mode': 'off', 'include': '', 'exclude': '', 'hidden': [], 'market_relevance': True, 'preset_version': PROFILE['version'], 'max_age_seconds': 86400}

    def configure(self, rules, mode=None):
        with self.lock:
            current = self.settings()
            if mode is not None:
                if current['mode'] == 'off' and mode != 'off':
                    self.cursor = self.store.arrivals(mode='all')['cursor']
                    self.desktop_cursor = self.cursor
                    self._checkpoint()
                current['mode'] = mode
            current.update(rules)
            self.root.mkdir(parents=True, exist_ok=True)
            temporary = self.root / 'notifications.json.tmp'
            temporary.write_text(json.dumps(current), encoding='utf-8')
            temporary.replace(self.root / 'notifications.json')
            return self.status()

    def setup(self):
        topic = hosted_topic(self.root)
        return {'topic': topic, 'feed': f'{NTFY_SERVER}/{topic}'}

    def status(self):
        with self.lock:
            configured = self.settings()
            try:
                connection = {**self.setup(), 'home_reader': home_reader(self.root)}
            except (OSError, ValueError):
                connection = None
            return {'mode': configured['mode'], 'max_age_seconds': configured['max_age_seconds'], 'unified_alerts': configured.get('unified_alerts', False), 'connection': connection,
                    'error': self.error, 'last_sent': self.last_sent}

    def test(self):
        with self.lock:
            setup = self.setup()
            self.sender(setup, {'topic': setup['topic'], 'title': 'Fyodor News Flow test',
                               'message': 'Fyodor sent this test through ntfy.sh.', 'priority': 4,
                               'click': setup['feed']})
            return {'sent': True}

    def start(self):
        if self.thread is not None:
            return
        # Establish the desktop bootstrap before collection can add arrivals.
        # Phone resumes its last processed batch; store.arrivals bounds recovery
        # to recent live discoveries and still applies publication-age rules.
        self.desktop_cursor = self.store.arrivals(mode='all')['cursor']
        self.cursor = self._resume_cursor(self.desktop_cursor)
        self.stopped.clear()
        self.thread = Thread(target=self._run, name='news-notifications', daemon=True)
        self.thread.start()

    def _resume_cursor(self, latest):
        try:
            value = json.loads((self.root / 'delivery-cursor.json').read_text(encoding='utf-8'))
            if type(value) is int and 0 <= value <= latest:
                return value
        except (OSError, ValueError):
            pass
        return latest

    def _checkpoint(self, cursor=None):
        self.root.mkdir(parents=True, exist_ok=True)
        temporary = self.root / 'delivery-cursor.json.tmp'
        temporary.write_text(json.dumps(self.cursor if cursor is None else cursor), encoding='utf-8')
        temporary.replace(self.root / 'delivery-cursor.json')

    def stop(self):
        self.stopped.set()
        if self.thread is not None:
            self.thread.join()
            self.thread = None

    def _run(self):
        while not self.stopped.is_set():
            try:
                self.tick()
            except Exception as error:
                with self.lock:
                    now = time.time()
                    limited = isinstance(error, HTTPError) and error.code == 429
                    self.error = ('ntfy.sh is rate-limiting Android alerts. Delivery will retry.' if limited else
                                  'Could not reach ntfy.sh. Android delivery will retry.')
                    self.retry_at = now + (max(60, retry_delay(error, 2, now)) if limited else 5)
            self.stopped.wait(.5)

    def tick(self):
        with self.lock:
            if time.time() < self.retry_at:
                return
            config = self.settings()
            if self.cursor is None:
                self.cursor = self._resume_cursor(self.store.arrivals(mode='all')['cursor'])
            page = self.store.arrivals(self.cursor, config['include'], config['exclude'], config['hidden'],
                                       mode='all' if config['mode'] == 'off' else config['mode'], market_relevance=config.get('market_relevance', True), max_age_seconds=config['max_age_seconds'], filter_policy=config.get('filter_policy', '{}'))
            items = [item for item in page['items'] if public_article(item['url'])]
            cursor = page['cursor']
            if config['mode'] != 'off' and items:
                setup = self.setup()
                first = items[0]
                card, count = hosted_payload(items[:8], setup['topic'], setup['feed'])
                self.sender(setup, card)
                if count < len(items):
                    cursor = items[count - 1]['sequence']
                self.last_sent = {'at': int(time.time() * 1000), 'count': count,
                                  'title': first['title'], 'url': first['url'],
                                  'received_at': first['received_at'], 'published_at': first['published_at']}
            if self.cursor != cursor or not (self.root / 'delivery-cursor.json').exists():
                self._checkpoint(cursor)
                self.cursor = cursor
            self.retry_at, self.error = 0, ''
