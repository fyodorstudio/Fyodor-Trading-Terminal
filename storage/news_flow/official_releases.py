"""Identify scheduled market-moving releases using verified official sources."""
import re

from .relevance import PROFILE, official_host
from .rules import normalized

_policy_release = re.compile(
    r'\b(?:monetary policy decisions?|decisions? on monetary policy|monetary policy statement|'
    r'statement on monetary policy|(?:interest|cash|policy|deposit) rate decisions?|'
    r'(?:fomc|monetary policy committee|monetary policy board) (?:statement|decisions?|minutes)|'
    r'(?:fomc|monetary policy meetings?).{0,42}(?:minutes|accounts)|'
    r'(?:minutes|accounts?|summary of opinions)\b.{0,55}\b(?:fomc|monetary policy)|'
    r'summary of governing council deliberations|monetary policy (?:assessment|summary)|'
    r'(?:fomc|monetary policy).{0,65}(?:economic projections|staff macroeconomic projections)|'
    r'(?:economic projections|staff macroeconomic projections).{0,65}(?:fomc|monetary policy))\b'
)
_policy_rate = r'(?:official cash rate|ocr|cash rate(?: target)?|(?:interest|policy|deposit(?: facility)?|bank|key|overnight) rate)'
_rate_action = r'(?:holds?|held|keeps?|kept|retains?|maintains?|maintained|raises?|raised|lowers?|lowered|reduces?|reduced|cuts?|increases?|increased|leaves?|left|unchanged|on hold)'
_rate_release = re.compile(r'\b' + _rate_action + r'\b.{0,30}\b' + _policy_rate + r'\b|\b' + _policy_rate + r'\b.{0,30}\b' + _rate_action + r'\b')
_conditional = re.compile(r'\b(?:could|may|might|expected (?:to|rate|policy|interest|cash|ocr|decision|cut|hike)|set to|likely to|what if|scenario)\b')
_schedule = re.compile(r'\b(?:schedule|calendar|publication dates?|release dates?|preview|will (?:issue|publish|release)|forthcoming|upcoming|archive|consultation)\b')
_core_data = re.compile(
    r'\b(?:labou?r force|labou?r market overview|employment situation|employment change|unemployment(?: rate)?|'
    r'nonfarm payrolls|consumer price (?:index|inflation)|(?:core |headline )?cpi|'
    r'harmonised index of consumer prices|hicp|personal (?:income and outlays|consumption expenditures)|'
    r'pce price index|gross domestic product|gdp)\b'
)
_non_release = re.compile(r'\b(?:methodology|manual|user guide|glossary|research paper|experimental|statistical classifications?|historical tables?|webinar|vacancies|occupations by|by (?:age|gender|occupation|industry|region)|regional|small area)\b')
# China remains valuable when it transmits to FX or other tracked assets. These
# release guarantees are for the eight currencies on the terminal watchlist.
_fx_statistics = tuple(domain for domain in PROFILE['official_economic_domains'] if domain != 'stats.gov.cn')


def official_release_reason(title, url, feed_url):
    headline = normalized(title)
    if _schedule.search(headline) or _non_release.search(headline):
        return ''
    bank_release = _policy_release.search(headline) or (_rate_release.search(headline) and not _conditional.search(headline))
    if bank_release and official_host(url, feed_url, PROFILE['official_domains']):
        return 'Official central-bank decision, minutes or projections'
    if _core_data.search(headline) and official_host(url, feed_url, _fx_statistics):
        return 'Official major economic release'
    return ''
