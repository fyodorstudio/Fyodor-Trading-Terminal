"""Research links shown in the reader without creating live arrivals."""
from datetime import datetime, timezone
from urllib.parse import urlsplit, urlunsplit

REFERENCE_SOURCE = 'p1-references'
REFERENCE_NAME = 'P1 research references'
REFERENCE_URL = 'urn:fyodor:news-flow:p1-references'

REFERENCES = (
    ('japan-intervention', 'History of Japan’s intervention in currency markets',
     'https://www.investing.com/news/economy-news/history-of-japans-intervention-in-currency-markets-4826713',
     int(datetime(2026, 7, 31, tzinfo=timezone.utc).timestamp() * 1000)),
    ('audjpy-prices', 'AUD/JPY historical prices', 'https://au.investing.com/currencies/aud-jpy-historical-data', None),
    ('audusd-prices', 'AUD/USD historical prices', 'https://www.investing.com/currencies/aud-usd-historical-data', None),
    ('usdjpy-prices', 'USD/JPY historical prices', 'https://www.investing.com/currencies/usd-jpy-historical-data', None),
)
_urls = frozenset(url for _, _, url, _ in REFERENCES)


def is_reference(url):
    parsed = urlsplit(url)
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip('/'), '', '')) in _urls
