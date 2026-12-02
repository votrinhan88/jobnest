import json
import os
from datetime import datetime, timedelta
from pathlib import Path
from threading import Lock

from jobnest.jobs.times import iso_time as _iso_time
from jobnest.jobs.times import parse_time as _parse_time
from jobnest.storage.atomic_write import write_json as _write_json


def _read_json(path: str) -> dict:
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return {}
    return data if isinstance(data, dict) else {}


def _run_report_path(save_path: str) -> str:
    return os.path.join(os.path.dirname(os.path.abspath(save_path)), "scrape_run.json")


def _source_health_path(save_path: str) -> str:
    return os.path.join(os.path.dirname(os.path.abspath(save_path)), "source_health.json")


def source_in_cooldown(entry: dict, now: datetime) -> bool:
    cooldown = _parse_time(entry.get("cooldown_until"))
    return bool(cooldown and cooldown > now)


def update_source_health(health: dict, source_runs: list[dict], now: datetime) -> dict:
    updated = {site: dict(entry) for site, entry in health.items() if isinstance(entry, dict)}
    for run in source_runs:
        site = run.get("site")
        if not site:
            continue
        entry = updated.setdefault(site, {})
        entry.setdefault("consecutive_failures", 0)
        entry.setdefault("cooldown_until", None)
        entry.setdefault("last_error", None)
        entry.setdefault("last_error_at", None)
        entry.setdefault("last_success_at", None)
        entry.setdefault("blocked", 0)
        if run.get("skipped") and not run.get("attempts"):
            continue
        entry["blocked"] = run.get("blocked", 0)
        if run.get("failed", 0) > 0:
            entry["last_error"] = run.get("error")
            entry["last_error_at"] = _iso_time(now)
        if run.get("succeeded", 0) > 0:
            entry["consecutive_failures"] = 0
            entry["cooldown_until"] = None
            entry["last_success_at"] = _iso_time(now)
        elif run.get("failed", 0) > 0:
            failures = int(entry.get("consecutive_failures") or 0) + 1
            entry["consecutive_failures"] = failures
            if failures >= 3:
                hours = min(24, 2 ** (failures - 3))
                entry["cooldown_until"] = _iso_time(now + timedelta(hours=hours))
        updated[site] = entry
    return updated


class SourceRunRecorder:
    def __init__(self, progress_path: Path | None = None, pairs_total: int = 0):
        self._lock = Lock()
        self._runs: dict[str, dict] = {}
        self._progress_path = progress_path
        self._pairs_total = pairs_total
        self._pairs_done = 0
        self._write_progress()

    def _write_progress(self) -> None:
        if self._progress_path is None:
            return
        try:
            _write_json(self._progress_path, {
                "pairs_done": self._pairs_done,
                "pairs_total": self._pairs_total,
            })
        except OSError:
            # A progress write failure must not interrupt the scrape.
            pass

    def complete_pair(self) -> None:
        with self._lock:
            self._pairs_done += 1
            self._write_progress()

    def _entry(self, site: str) -> dict:
        return self._runs.setdefault(site, {
            "site": site,
            "attempts": 0,
            "succeeded": 0,
            "failed": 0,
            "skipped": 0,
            "jobs": 0,
            "blocked": 0,
            "duration_ms": 0,
            "error": None,
        })

    def record_attempt(
        self, site: str, jobs: int, duration_ms: float, error=None, *, blocked: int = 0,
    ) -> None:
        with self._lock:
            entry = self._entry(site)
            entry["attempts"] += 1
            entry["duration_ms"] += max(0, int(duration_ms))
            entry["blocked"] += blocked
            if error:
                entry["failed"] += 1
                entry["error"] = str(error)[:500]
            else:
                entry["succeeded"] += 1
                entry["jobs"] += int(jobs)

    def record_skipped(self, site: str) -> None:
        with self._lock:
            self._entry(site)["skipped"] += 1

    def snapshot(self) -> list[dict]:
        with self._lock:
            return [dict(entry) for entry in self._runs.values()]
