from datetime import datetime, timezone
from tempfile import TemporaryDirectory
import time
import unittest

from storage.news_flow.feeds import parse_rba_minutes
from storage.news_flow.importance import decision
from storage.news_flow.notifications import NewsNotifier
from storage.news_flow.relevance import PRESET
from storage.news_flow.references import REFERENCE_SOURCE, REFERENCES
from storage.news_flow.store import NewsStore

INCLUDE = ', '.join(PRESET)


class DecemberFundamentalsTests(unittest.TestCase):
    def test_official_releases_and_audjpy_variants(self):
        releases = [
            ('Unemployment rate falls to 4.8%', 'https://www.abs.gov.au/media-centre/media-releases/unemployment-rate-falls-48'),
            ('Statement by the Monetary Policy Board: Monetary Policy Decision', 'https://www.rba.gov.au/media-releases/2026/mr-26-33.html'),
            ('8 December 2026 | Minutes of the Monetary Policy Board Meeting', 'https://www.rba.gov.au/monetary-policy/rba-board-minutes/2026/2026-12-08.html'),
            ('Federal Reserve issues FOMC statement', 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm'),
            ('Federal Reserve Board and Federal Open Market Committee release economic projections from the December 8-9 FOMC meeting', 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209b.htm'),
            ('Summary of Opinions at the Monetary Policy Meeting on December 17 and 18, 2026', 'https://www.boj.or.jp/en/mopo/mpmsche_minu/opinion_2026/opi261218.pdf'),
            ('Monetary policy decisions', 'https://www.ecb.europa.eu/press/pr/date/2026/example.en.html'),
            ('Monetary Policy Summary and minutes', 'https://www.bankofengland.co.uk/monetary-policy-summary-and-minutes/2026'),
            ('Bank of Canada maintains policy rate at 2.25%', 'https://www.bankofcanada.ca/2026/12/rate-announcement/'),
            ('Bank of Canada holds policy rate as expected', 'https://www.bankofcanada.ca/2026/12/rate-announcement/'),
            ('OCR held at 2.25%', 'https://www.rbnz.govt.nz/news-and-events/news/2026'),
            ('Monetary policy assessment', 'https://www.snb.ch/en/publications/communication/press-releases'),
        ]
        for title, url in releases:
            with self.subTest(title=title):
                self.assertEqual(decision(title, url=url, include=INCLUDE, enabled=True)['tier'], 'priority')
                self.assertFalse(decision(title, url='https://example.net/', include=INCLUDE, enabled=True)['priority_reason'].startswith('Official '))
                self.assertEqual(decision(title, url=url, include=INCLUDE, exclude=title.split()[0], enabled=True, pinned=True)['tier'], 'excluded')
        cases = {
            'Australia Unemployment Rate seen holding at five-year high of 4.9% in November': 'priority',
            'Australia’s Unemployment Rate drops to 4.8% in November, vs. 4.9% expected': 'priority',
            'Japan’s core consumer inflation jumps in November': 'priority',
            'Core inflation in Japan’s capital hits 1-1/2 year high, cements case for more BOJ hikes': 'priority',
            'Yen sags as markets brace for BOJ hike, dollar eyes best run since 2023': 'priority',
            'Yen wavers after BOJ delivers expected hike, dollar on best run since 2023': 'priority',
            'Bank of Japan raises rates to 31-year high, signals more hikes as yen risks mount': 'priority',
            'Bank of Japan debated inflationary impact of weak yen, December summary shows': 'priority',
            'Fed poised to unveil rate hike, updated policymaker projections': 'priority',
            'Euro set for worst year since 2015; yen on intervention watch': 'priority',
            'Dollar holds firm after US strikes on Cuba, yen near 5-month low': 'priority',
            'Dollar Gains, Equity Futures Fall as US Hits Cuba: Markets Wrap': 'priority',
            'Japanese yen strengthens as US–Japan yield differentials narrow': 'priority',
            'OPEC+ announces deeper oil production cuts': 'priority',
            'US weekly crude oil inventories +3380K vs +58K expected': 'priority',
            'US weekly crude oil inventories +100K vs +98K expected': 'included',
            'EIA publishes weekly US crude oil inventory report': 'included',
            'Gold ETF inflows hit fastest pace in a year as real yields fall': 'priority',
            'Gold price today in Mumbai: check 22K and 24K rates': 'excluded',
            'ASX 200 slumps 2% as China steel demand weakens': 'priority',
            'Iron ore sinks as China steel demand slumps, weighing on the Australian dollar': 'priority',
            'Markets expect RBA to hold rates at next meeting': 'included',
            'Unemployment expected to hold at 4.9% in November': 'included',
            'AUD/JPY technical analysis: RSI points to a bullish breakout': 'excluded',
        }
        for index in ('ASX 200', 'TOPIX', 'CAC 40', 'Hang Seng', 'KOSPI', 'FRA40'):
            cases[f'{index} falls 4%'] = 'priority'
            cases[f'{index} futures rise 4%'] = 'priority'
            cases[f'{index} gains 0.4% in quiet trading'] = 'included'
        for title, tier in cases.items():
            with self.subTest(title=title):
                self.assertEqual(decision(title, include=INCLUDE, enabled=True)['tier'], tier)

    def test_calendar_uses_actual_publication_date_and_skips_unreleased_entries(self):
        def event(date, link):
            return f'''<article><h4><a href="{link}">Minutes of the Monetary Policy Board Meeting</a></h4>
                <time itemprop="datePublished" datetime="{date}"></time></article>'''
        old = '/monetary-policy/rba-board-minutes/2026/2026-12-08.html'
        future = '/monetary-policy/rba-board-minutes/2027/2027-02-09.html'
        body = (event('2026-12-22T11:30+11:00', old) + event('2027-02-23T11:30+11:00', future)
                + event('2026-12-22T11:30+11:00', 'https://example.com' + old)
                + '<article><h4>Minutes without a published link</h4></article>').encode()
        now = int(datetime(2026, 12, 29, tzinfo=timezone.utc).timestamp() * 1000)
        items = parse_rba_minutes(body, now)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]['url'], 'https://www.rba.gov.au' + old)
        self.assertEqual(datetime.fromtimestamp(items[0]['published_at'] / 1000, timezone.utc),
                         datetime(2026, 12, 22, 0, 30, tzinfo=timezone.utc))

    def test_best_feed_version_is_shared_by_reader_export_and_new_alerts(self):
        with TemporaryDirectory() as root:
            store = NewsStore(root)
            old, new = store.sources()[:2]
            now = int(time.time() * 1000)
            href = 'https://example.net/yen'
            first = dict(identity='a', title='Dollar steadies against yen', summary='', publisher='Reuters', url=href, published_at=now - 1000)
            better = {**first, 'identity': 'b', 'title': 'Dollar holds firm after US strikes on Cuba, yen near 5-month low'}
            sent = []
            notifier = NewsNotifier(store, lambda setup, card: sent.append(card))
            notifier.configure(dict(include=INCLUDE, exclude='', hidden=[], market_relevance=True), 'priority')
            store.success(old, [], '', '', now - 1000)
            store.success(old, [first], '', '', now)
            store.success(new, [better], '', '', now)
            scope = dict(include=INCLUDE, market_relevance=True)
            for mode in ('all', 'priority', 'relevant'):
                page = store.query(mode=mode, **scope)
                self.assertEqual([(item['url'], item['relevance']['tier']) for item in page['items']], [(href, 'priority')])
                self.assertIn(better['title'], store.export_headlines(mode=mode, **scope)['text'])
            self.assertEqual(store.query(mode='included', **scope)['total'], 0)
            self.assertEqual(store.query(mode='included', sources=[old['id']], **scope)['total'], 1)
            self.assertEqual(store.query(mode='excluded', exclude='steadies', **scope)['total'], 1)
            self.assertEqual(store.query(mode='priority', exclude='steadies', **scope)['total'], 0)
            self.assertEqual(store.arrivals(0, mode='priority', exclude='steadies', **scope)['items'], [])
            self.assertEqual(store.arrivals(0, mode='priority', hidden=[new['id']], **scope)['items'], [])
            self.assertEqual(store.arrivals(0, mode='priority', **scope)['items'][0]['title'], better['title'])
            notifier.tick()
            self.assertEqual([card['title'] for card in sent], [better['title']])

    def test_references_have_their_own_p1_scope_and_stay_silent(self):
        with TemporaryDirectory() as root:
            store = NewsStore(root)
            scope = dict(sources=[REFERENCE_SOURCE], mode='priority', include=INCLUDE, market_relevance=True)
            page = store.query(**scope)
            self.assertEqual({item['url'] for item in page['items']}, {url for _, _, url, _ in REFERENCES})
            self.assertTrue(all(item['relevance']['priority_reason'] == 'P1 research reference' for item in page['items']))
            self.assertEqual(store.export_headlines(**scope)['count'], 4)
            self.assertEqual(store.query(mode='all')['total'], 0)
            self.assertEqual(store.query(exclude='intervention', **scope)['total'], 3)
            self.assertEqual(store.arrivals(0, mode='all')['items'], [])
