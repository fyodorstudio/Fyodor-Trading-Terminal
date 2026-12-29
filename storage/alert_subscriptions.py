"""Calendar subscriptions and selected reminder schedules."""
from collections import defaultdict
from copy import deepcopy
import hashlib
from pathlib import Path
import re

from .calendar_store import CalendarStore


def calendar_subscription(store, broker, ids, title, enabled):
    if not isinstance(broker, str) or not 0 < len(broker) <= 160 or (store.primary_source and broker != store.primary_source):
        raise ValueError('Choose the configured calendar source')
    if not isinstance(ids, list) or not 1 <= len(ids) <= 512 or any(not isinstance(i, str) or not re.fullmatch(r'\d{1,24}|ext-[a-f0-9]{24}', i) for i in ids):
        raise ValueError('Calendar reminder requires exact value IDs')
    if not isinstance(title, str) or not title.strip() or len(title) > 500 or type(enabled) is not bool:
        raise ValueError('Invalid calendar reminder')
    rows = store.values(broker, ids)
    clocks = {row['release_at'] for row in rows}
    if len(rows) != len(set(ids)) or len(clocks) != 1 or None in clocks or any(row['time_mode'] != 0 or row['availability'] != 'observed' for row in rows):
        raise ValueError('Every selected series must have the same verified publication time')
    if len({(row['country_code'], row['currency']) for row in rows}) != 1:
        raise ValueError('Unrelated countries or currencies cannot share a calendar reminder')
    identity = hashlib.sha256((broker + ':' + ','.join(sorted(set(ids)))).encode()).hexdigest()[:32]
    return f'calendar:{broker}:{identity}', {'broker': broker, 'value_ids': sorted(set(ids)), 'title': title.strip(), 'enabled': enabled}


def load_selected_schedule(database, engine):
    with engine.lock:
        subscriptions = deepcopy(engine.state.get('calendar_subscriptions', {}))
    return selected_schedule(database, subscriptions)


class SelectedSchedule:
    def __init__(self, database):
        self.database = Path(database)
        self.cached_key = None
        self.cached_events = []

    def __call__(self, subscriptions):
        return selected_schedule(self.database, subscriptions, self)


def selected_schedule(database, subscriptions, cache=None):
    store = CalendarStore(Path(database), readonly=True)
    try:
        if cache is not None:
            identity = store.path.stat()
            revision = store.db.execute('SELECT value FROM data_revision WHERE id=1').fetchone()[0]
            cache_key = (identity.st_dev, identity.st_ino, revision, store.calendar_revision, subscriptions)
            if cache_key == cache.cached_key:
                return cache.cached_events
        brokers = defaultdict(list)
        for key, subscription in subscriptions.items():
            brokers[subscription['broker']].append(key)
        resolved = {}
        for broker, keys in brokers.items():
            groups = store.current_value_groups(broker, [subscriptions[key]['value_ids'] for key in keys])
            resolved.update(zip(keys, groups))
        result = []
        for key, subscription in subscriptions.items():
            complete, rows = resolved[key]
            stages = defaultdict(list)
            for row in rows:
                stages[row['release_at']].append(row)
            for at, members in stages.items():
                stage_key = key if len(stages) == 1 else f'{key}:{at}'
                result.append({'key': stage_key, 'reference': key, 'source': 'calendar', 'broker': subscription['broker'],
                    'value_ids': [r['value_id'] for r in members], 'title': subscription['title'], 'currencies': sorted({r['currency'] for r in members}),
                    'at': at, 'date': None, 'eligible': at is not None and complete
                        and all(r['time_mode'] == 0 and r['availability'] == 'observed' for r in members),
                    'default_enabled': subscription['enabled'], 'note': 'Verified publication time. Alarm choice is independent of date and filters.'})
        if cache is not None:
            cache.cached_key, cache.cached_events = cache_key, result
        return result
    finally:
        store.close()
