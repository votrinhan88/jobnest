import csv
import re
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup
from markdownify import markdownify

from jobnest.storage.atomic_write import atomic_text
from jobnest.jobs.times import parse_time as _parse_time
from jobnest.storage.lock import (
    ScrapeBusyError,
    acquire_scrape_lock as _acquire_scrape_lock,
    csv_write_lock as _csv_write_lock,
)


def _needs_description(row: dict) -> bool:
    return row.get("site") == "linkedin" and not (row.get("description") or "").strip()


def _posted_time(row: dict) -> datetime:
    date = _parse_time(row.get("date_posted")) or _parse_time(row.get("first_seen_at"))
    date = date or datetime.min
    return date if date.tzinfo else date.replace(tzinfo=timezone.utc)


def list_missing_descriptions(save_path: str) -> list[str]:
    try:
        with open(save_path, encoding="utf-8-sig", newline="") as stream:
            rows = [
                row for row in csv.DictReader(stream)
                if row.get("job_id") and _needs_description(row)
                and (row.get("status") or "").strip() not in {"accepted", "rejected", "skipped"}
                and not (row.get("closed_at") or "").strip()
                and not (row.get("duplicate_of") or "").strip()
            ]
    except FileNotFoundError:
        return []
    rows.sort(key=lambda row: (row.get("status") == "shortlisted", _posted_time(row)), reverse=True)
    return [row["job_id"] for row in rows]


def _fetch_page(job_url: str, description_format: str) -> tuple[str, str, int | None, str]:
    url = urlsplit(job_url)
    match = re.fullmatch(r"/jobs/view/(?:[^/]+-)?(\d+)/?", url.path)
    host = (url.hostname or "").lower()
    if url.scheme not in {"http", "https"} or not re.fullmatch(r"(?:[a-z0-9-]+\.)?linkedin\.com", host) or not match:
        return "error", "", None, ""
    from jobspy.linkedin.constant import headers

    response = requests.get(
        f"https://www.linkedin.com/jobs/view/{match[1]}",
        headers=headers,
        timeout=15,
        allow_redirects=False,
    )
    if response.status_code in {429, 999}:
        return "blocked", "", response.status_code, f"HTTP {response.status_code}"
    if 300 <= response.status_code < 400:
        location = urlsplit(response.headers.get("Location", ""))
        redirect = location.path
        if re.search(r"\b(?:authwall|login|checkpoint)\b", redirect, re.I):
            detail = f"{location.hostname or ''}{redirect}"[:160]
            return "blocked", "", response.status_code, detail
    if response.status_code in {404, 410}:
        return "closed", "", response.status_code, f"HTTP {response.status_code}"
    if response.status_code != 200:
        return "error", "", response.status_code, f"HTTP {response.status_code}"

    snippet = BeautifulSoup(response.text, "html.parser").find(
        "div", class_="show-more-less-html__markup",
    )
    if snippet is None or not snippet.get_text(strip=True):
        return "missing", "", response.status_code, ""
    snippet.attrs.clear()
    html = snippet.prettify(formatter="html")
    description = html if description_format == "html" else markdownify(html).strip()
    return ("ok", description, response.status_code, "") if description else ("missing", "", response.status_code, "")


def fetch_description_for(save_path: str, job_id: str, description_format: str) -> dict:
    path = Path(save_path).resolve()
    lock = path.with_name(path.name + ".lock")
    try:
        _acquire_scrape_lock(lock)
    except ScrapeBusyError:
        return {"status": "busy"}
    except OSError:
        return {"status": "error"}

    try:
        if not path.exists():
            return {"status": "skipped"}
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.DictReader(stream)
            rows = list(reader)
            columns = reader.fieldnames or []
        row = next((row for row in rows if row.get("job_id") == job_id), None)
        if row is None or not _needs_description(row):
            return {"status": "skipped"}

        status, description, http_status, detail = _fetch_page(row.get("job_url") or "", description_format)
        if status in {"ok", "closed"}:
            with _csv_write_lock(path):
                with path.open(encoding="utf-8-sig", newline="") as stream:
                    reader = csv.DictReader(stream)
                    rows = list(reader)
                    columns = list(reader.fieldnames or [])
                row = next((row for row in rows if row.get("job_id") == job_id), None)
                if row is None or not _needs_description(row):
                    return {"status": "skipped"}
                if status == "ok":
                    row["description"] = description
                    if "description" not in columns:
                        columns.append("description")
                else:
                    row["closed_at"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
                    row["closed_reason"] = f"url_{http_status}"
                    for column in ("closed_at", "closed_reason"):
                        if column not in columns:
                            columns.append(column)
                with atomic_text(path) as stream:
                    writer = csv.DictWriter(stream, fieldnames=columns, extrasaction="ignore")
                    writer.writeheader()
                    writer.writerows(rows)
        return {"status": status, "http_status": http_status, "detail": detail}
    except ScrapeBusyError:
        return {"status": "busy"}
    except (OSError, UnicodeError, csv.Error, ValueError):
        return {"status": "error"}
    finally:
        lock.unlink(missing_ok=True)
