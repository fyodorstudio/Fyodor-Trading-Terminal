from __future__ import annotations

import json
import threading
from collections import Counter
from urllib.parse import urlencode
from urllib.request import urlopen

from .contracts import CalendarEvent
from .currencies import CURRENCIES


class BridgeCollector:
    """Reads existing endpoints; never changes bridge state or calendar protocol."""

    def __init__(self, store, bridge_url="http://127.0.0.1:8001/api/v1", fetch=None):
        self.store = store
        self.bridge_url = bridge_url.rstrip("/")
        self.fetch = fetch or self._fetch
        self.revisions = {}
        self.error = None
        self.stop_event = threading.Event()
        self.thread = None

    def _fetch(self, path):
        with urlopen(self.bridge_url + path, timeout=2) as response:
            return json.load(response)

    def poll(self):
        try:
            sources = self.store.publisher_sources()
            if not sources and not self.store.automatic and self.store.primary_source is None:
                return
            status = self.fetch("/health")
            bridge_source = status.get("calendar_source_id")
            if self.store.automatic:
                primary = status['calendar']
                instance = primary["instance_id"] if bridge_source and primary.get("source_id") == bridge_source and primary["status"] == "live" else None
                self.store.update_primary(bridge_source, instance)
            elif self.store.primary_source and bridge_source and bridge_source != self.store.primary_source:
                raise ValueError(f"Bridge calendar source is {bridge_source}; storage expects {self.store.primary_source}.")
            publishers = status.get("calendar_publishers")
            by_identity = {(item.get("source_id"), item["instance_id"]): item
                           for item in (publishers if publishers is not None else [status["calendar"]])}
            legacy_owners = Counter(source["instance_id"] for source in sources)
            self.error = None
            for source in sources:
                source_id, instance_id = source["id"], source["instance_id"]
                if self.store.primary_source is not None and source_id != self.store.primary_source:
                    continue
                health = by_identity.get((source_id, instance_id))
                if health is None and legacy_owners[instance_id] == 1:
                    health = by_identity.get((None, instance_id))
                if health and health.get("last_snapshot_at") is not None:
                    try:
                        self._collect(source_id, health, publishers is not None)
                    except Exception as error:
                        self.error = f"{source_id}: {error}"
        except Exception as error:
            if self.store.automatic:
                self.store.update_primary(None, None)
            self.error = str(error)

    def _collect(self, source_id, health, scoped):
        if self.revisions.get(source_id) == self._revision(health):
            return
        instance_id = health["instance_id"]
        params = {"instance_id": instance_id}
        if health.get("source_id") is not None:
            params["source_id"] = source_id
        snapshot = self.fetch("/calendar?" + urlencode(params) if scoped else "/calendar")
        actual = snapshot["source"]
        if (actual["instance_id"] != instance_id or actual.get("source_id") != health.get("source_id")
                or actual.get("last_snapshot_at") is None):
            return
        events = [CalendarEvent.model_validate({key: value for key, value in row.items() if key in CalendarEvent.model_fields}).model_dump()
                  for row in snapshot["events"] if row["currency"] in CURRENCIES]
        if self.store.collect(source_id, events, instance_id, actual["last_update_at"] / 1000,
                              actual.get("server_utc_offset_seconds"), snapshot_at=actual["last_snapshot_at"] / 1000):
            self.revisions[source_id] = self._revision(actual)

    @staticmethod
    def _revision(health):
        return (health.get("source_id"), health["instance_id"], health["last_snapshot_at"],
                health["last_update_at"], health.get("change_id"), health["event_count"])

    def start(self):
        def run():
            while not self.stop_event.is_set():
                self.poll()
                self.stop_event.wait(2)
        self.thread = threading.Thread(target=run, name="calendar-storage-collector", daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread:
            self.thread.join(timeout=5)
