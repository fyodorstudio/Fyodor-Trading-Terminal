"""Explainable attention levels, not predictions of price direction or volatility."""
from functools import lru_cache

from .relevance import classify, profile_rules
from .filter_policy import parse_policy
from .official_releases import official_release_reason
from .priority import attention_reason
from .publication import publication_conflict
from .references import is_reference


def decision(title, source_id='', url='', feed_url='', include='', exclude='', enabled=False, pinned=False, filter_policy='', summary='', published_at=None):
    profile = profile_rules(include, exclude, enabled, filter_policy)
    return dict(_decision(title, source_id, url, feed_url, profile, pinned, summary[:8000], published_at))


@lru_cache(maxsize=65_536)
def _decision(title, source_id, url, feed_url, profile, pinned, summary, published_at):
    relevant = classify(title, source_id, url, feed_url, *profile, summary=summary)
    enabled = profile[2]
    explicit_exclude = relevant['reason'].startswith('Excluded keyword')
    reason = ''
    reference = is_reference(url)
    if not explicit_exclude:
        if pinned:
            reason = 'Manually starred'
        elif reference:
            reason = 'P1 research reference'
        elif enabled and parse_policy(profile[3]).protect_official:
            reason = official_release_reason(title, url, feed_url)
        if not reason and relevant['included']:
            reason = attention_reason(title, summary if enabled else '', semantic=enabled)
    conflict = publication_conflict(title, published_at, summary) if enabled and reason and not (pinned or reference) else ''
    if conflict and reason:
        reason = ''
        relevant = {**relevant, 'included': True, 'reason': conflict}
    tier = 'priority' if reason else 'included' if relevant['included'] else 'excluded'
    return {**relevant, 'included': relevant['included'] or bool(reason), 'tier': tier, 'priority_reason': reason}


def level(*args):
    return decision_level(decision(*args))


def decision_level(result):
    if result['reason'].startswith('Excluded keyword'):
        return -1
    return {'excluded': 0, 'included': 1, 'priority': 2}[result['tier']]
