from __future__ import annotations

from dataclasses import dataclass
from threading import RLock
from typing import Any, Literal

from .runtime_activity import ActivityLedger, utc_milliseconds


DEFAULT_DAYS_BACK = 14
DEFAULT_DAYS_AHEAD = 60


@dataclass
class SnapshotStage:
    chunk_count: int
    chunks: dict[int, tuple[list[dict[str, Any]], frozenset[str]]]
    window_from_server_seconds: int
    window_to_server_seconds: int


class PublisherCalendar:
    def __init__(self, activity: ActivityLedger, source_id: str | None = None, instance_id: str | None = None) -> None:
        self._activity = activity
        self._lock = RLock()
        self._events: dict[str, dict[str, Any]] = {}
        self._missing_event_ids: set[str] = set()
        self._stages: dict[str, SnapshotStage] = {}
        self._source_id = source_id
        self._instance_id = instance_id
        self._last_heartbeat_at: int | None = None
        self._last_snapshot_at: int | None = None
        self._last_update_at: int | None = None
        self._server_time_seconds: int | None = None
        self._server_utc_offset_seconds: int | None = None
        self._window_from_server_seconds: int | None = None
        self._window_to_server_seconds: int | None = None
        self._change_id: str | None = None
        self._publisher_request_duration_ms: int | None = None
        self._clock_trust: Literal["unavailable", "observed"] = "unavailable"

    def ingest(self, payload: dict[str, Any]) -> dict[str, object]:
        kind = payload["kind"]
        now = utc_milliseconds()

        with self._lock:
            window_from, window_to = self._payload_window(payload)
            committed = True
            if kind == "snapshot":
                committed = self._ingest_snapshot_chunk(payload, now, window_from, window_to)
            self._last_heartbeat_at = now
            self._server_time_seconds = int(payload["server_time_seconds"])
            self._server_utc_offset_seconds = int(payload["server_utc_offset_seconds"])
            if committed:
                self._window_from_server_seconds = window_from
                self._window_to_server_seconds = window_to
            self._change_id = payload.get("change_id")
            self._publisher_request_duration_ms = int(payload.get("previous_request_duration_ms", 0))
            self._clock_trust = "observed"

            if kind == "delta":
                for event in payload.get("events", []):
                    if self._inside_window(event, window_from, window_to):
                        self._events[event["value_id"]] = event
                    else:
                        self._events.pop(event["value_id"], None)
                self._prune_outside_window(window_from, window_to)
                self._missing_event_ids.update(payload.get("missing_event_ids", ()))
                self._last_update_at = now
            elif kind == "heartbeat":
                self._prune_outside_window(window_from, window_to)

            return {
                "accepted": True,
                "committed": committed,
                "event_count": len(self._events),
                "snapshot_required": self._last_snapshot_at is None,
                "supports_missing_event_ids": True,
                "received_at": now,
            }

    def _ingest_snapshot_chunk(self, payload: dict[str, Any], now: int, window_from: int, window_to: int) -> bool:
        snapshot_id = payload["snapshot_id"]
        chunk_index = int(payload["chunk_index"])
        chunk_count = int(payload["chunk_count"])
        if not snapshot_id or not 0 <= chunk_index < chunk_count:
            raise ValueError("Invalid snapshot ID or chunk index")
        stage = self._stages.get(snapshot_id)
        if stage is None:
            stage = SnapshotStage(chunk_count, {}, window_from, window_to)
            self._stages = {snapshot_id: stage}
        if (stage.chunk_count, stage.window_from_server_seconds, stage.window_to_server_seconds) != (chunk_count, window_from, window_to):
            raise ValueError("Snapshot metadata changed during transfer")
        chunk = (payload.get("events", []), frozenset(payload.get("missing_event_ids", ())))
        if chunk_index in stage.chunks and stage.chunks[chunk_index] != chunk:
            raise ValueError("Snapshot retry changed an already accepted chunk")
        stage.chunks[chunk_index] = chunk
        if len(stage.chunks) != chunk_count:
            return False

        next_events: dict[str, dict[str, Any]] = {}
        next_missing_event_ids: set[str] = set()
        for index in range(chunk_count):
            events, missing_event_ids = stage.chunks[index]
            next_missing_event_ids.update(missing_event_ids)
            for event in events:
                if self._inside_window(
                    event,
                    stage.window_from_server_seconds,
                    stage.window_to_server_seconds,
                ):
                    next_events[event["value_id"]] = event
        self._events = next_events
        self._missing_event_ids = next_missing_event_ids
        self._last_snapshot_at = now
        self._last_update_at = now
        self._stages.clear()
        self._activity.append(
            "Calendar",
            "Snapshot committed",
            f"{len(next_events)} events · atomic {chunk_count} chunk transfer",
            "success",
        )
        return True

    @staticmethod
    def _payload_window(payload: dict[str, Any]) -> tuple[int, int]:
        server_time = int(payload["server_time_seconds"])
        window_from = payload.get("window_from_server_seconds")
        window_to = payload.get("window_to_server_seconds")
        start = int(window_from) if window_from is not None else server_time - DEFAULT_DAYS_BACK * 86_400
        end = int(window_to) if window_to is not None else server_time + DEFAULT_DAYS_AHEAD * 86_400
        if start >= end:
            raise ValueError("Calendar window start must be earlier than its end")
        return start, end

    @staticmethod
    def _inside_window(event: dict[str, Any], window_from: int, window_to: int) -> bool:
        server_time = int(event["server_time_seconds"])
        return window_from <= server_time <= window_to

    def _prune_outside_window(self, window_from: int, window_to: int) -> None:
        self._events = {
            value_id: event
            for value_id, event in self._events.items()
            if self._inside_window(event, window_from, window_to)
        }

    def health(self) -> dict[str, object]:
        with self._lock:
            age = utc_milliseconds() - self._last_heartbeat_at if self._last_heartbeat_at else None
            if self._last_heartbeat_at is None:
                status = "waiting-for-publisher"
            elif age is not None and age > 30_000:
                status = "stale"
            elif self._last_snapshot_at is None:
                status = "awaiting-snapshot"
            else:
                status = "live"
            return {
                "status": status,
                "instance_id": self._instance_id,
                "source_id": self._source_id,
                "last_heartbeat_at": self._last_heartbeat_at,
                "last_snapshot_at": self._last_snapshot_at,
                "last_update_at": self._last_update_at,
                "server_time_seconds": self._server_time_seconds,
                "server_utc_offset_seconds": self._server_utc_offset_seconds,
                "window_from_server_seconds": self._window_from_server_seconds,
                "window_to_server_seconds": self._window_to_server_seconds,
                "change_id": self._change_id,
                "publisher_request_duration_ms": self._publisher_request_duration_ms,
                "clock_trust": self._clock_trust,
                "event_count": len(self._events),
                "missing_event_ids": sorted(self._missing_event_ids),
            }

    def events(self) -> dict[str, object]:
        with self._lock:
            offset = self._server_utc_offset_seconds
            events: list[dict[str, Any]] = []
            for stored in self._events.values():
                if (
                    self._window_from_server_seconds is not None
                    and self._window_to_server_seconds is not None
                    and not self._inside_window(
                        stored,
                        self._window_from_server_seconds,
                        self._window_to_server_seconds,
                    )
                ):
                    continue
                event = dict(stored)
                server_seconds = int(event["server_time_seconds"])
                event["release_at"] = (server_seconds - offset) * 1000 if offset is not None else None
                events.append(event)
            events.sort(key=lambda event: (event["server_time_seconds"], event["value_id"]))
            return {
                "events": events,
                "source": self.health(),
                "observed_at": utc_milliseconds(),
            }


class CalendarStore:
    def __init__(self, activity: ActivityLedger, primary_source: str | None = None, publisher_key: str | None = None,
                 automatic: bool = False) -> None:
        self._activity = activity
        self._lock = RLock()
        self._publishers: dict[tuple[str | None, str], PublisherCalendar] = {}
        self._empty = PublisherCalendar(activity)
        self.primary_source = primary_source
        self.automatic = automatic
        self.publisher_key = publisher_key
        self._primary_instance: str | None = None

    def ingest(self, payload: dict[str, Any], sole_connected_source: str | None = None) -> dict[str, object]:
        source, instance = key = (payload.get("source_id"), payload["instance_id"])
        with self._lock:
            managed = self.automatic or self.primary_source is not None
            if managed:
                current = self._publishers.get((self.primary_source, self._primary_instance))
                current_live = current is not None and current.health()["status"] != "stale"
                can_switch = self.automatic and not current_live and (self.primary_source is None or source == sole_connected_source)
                if (not source or (self.publisher_key and payload.get("publisher_key") != self.publisher_key)
                        or (source != self.primary_source and not can_switch)
                        or (current_live and instance != self._primary_instance)):
                    return {"accepted": False, "standby": True, "event_count": 0}
            publisher = self._publishers.get(key)
            if publisher is None:
                publisher = PublisherCalendar(self._activity, *key)
            result = publisher.ingest(payload)
            if key not in self._publishers:
                cutoff = utc_milliseconds() - 3600_000
                self._publishers = {identity: item for identity, item in self._publishers.items()
                                    if item.health()["last_heartbeat_at"] >= cutoff}
                self._publishers[key] = publisher
            if managed:
                self.primary_source, self._primary_instance = key
            return result

    def publishers(self) -> list[dict[str, object]]:
        with self._lock:
            return [publisher.health() for publisher in self._publishers.values()]

    def _select(self, source_id: str | None, instance_id: str | None, allow_unscoped: bool) -> PublisherCalendar:
        if instance_id is not None:
            if source_id is not None:
                return self._publishers.get((source_id, instance_id), self._empty)
            matching = [item for (_, identity), item in self._publishers.items() if identity == instance_id]
            return matching[0] if len(matching) == 1 else self._empty
        if source_id is None:
            source_id = self.primary_source
        if source_id is None:
            return self._empty
        matching = [item for (source, _), item in self._publishers.items() if source == source_id]
        if not matching and allow_unscoped:
            legacy = [item for (source, _), item in self._publishers.items() if source is None]
            active = [item for item in legacy if item.health()["status"] in ("live", "awaiting-snapshot")]
            candidates = active or legacy
            matching = candidates if len(candidates) == 1 else []

        def rank(publisher: PublisherCalendar):
            health = publisher.health()
            return health["status"] == "live", health["last_heartbeat_at"]

        return max(matching, key=rank, default=self._empty)

    def health(self, source_id: str | None = None, *, allow_unscoped: bool = False) -> dict[str, object]:
        with self._lock:
            return self._select(source_id, None, allow_unscoped).health()

    def events(self, source_id: str | None = None, instance_id: str | None = None, *, allow_unscoped: bool = False) -> dict[str, object]:
        with self._lock:
            publisher = self._select(source_id, instance_id, allow_unscoped)
        return publisher.events()
