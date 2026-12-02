import pandas as pd
import pytest

from jobnest.scrape.job_scraper import JobScraper


@pytest.mark.parametrize("contents", [b'job_url,title\n"https://example.com,Open', b"\xff"])
def test_upsert_rejects_bad_csv(tmp_path, contents):
    path = tmp_path / "jobs.csv"
    path.write_bytes(contents)
    with pytest.raises(ValueError, match="Cannot read jobs CSV"):
        JobScraper()._upsert(pd.DataFrame(), path, False)
    assert path.read_bytes() == contents


def test_upsert_accepts_empty_file(tmp_path):
    path = tmp_path / "jobs.csv"
    path.touch()
    fresh = pd.DataFrame([{"title": "Engineer"}])
    assert JobScraper()._upsert(fresh, path, False)["title"].tolist() == ["Engineer"]


@pytest.mark.parametrize("kind", ["jobs", "location", "region"])
def test_failed_write_keeps_original(tmp_path, monkeypatch, kind):
    import os

    from jobnest.scrape.geocoder import Geocoder

    path = tmp_path / ("jobs.csv" if kind == "jobs" else "cache.json")
    path.write_text("original", encoding="utf-8")

    def fail_replace(source, target):
        assert type(path)(source).parent == tmp_path
        assert type(path)(target) == path
        raise OSError("replace failed")

    monkeypatch.setattr(os, "replace", fail_replace)
    geocoder = Geocoder()
    geocoder.GEOCACHE_PATH = geocoder.REGION_CACHE_PATH = path
    with pytest.raises(OSError, match="replace failed"):
        if kind == "jobs":
            JobScraper()._write_jobs(pd.DataFrame(), path)
        elif kind == "location":
            geocoder._save_geocache({"Sydney": "Sydney, Australia"})
        else:
            geocoder._save_region_cache({"Sydney": "New South Wales"})
    assert path.read_text(encoding="utf-8") == "original"
    assert list(tmp_path.iterdir()) == [path]


@pytest.fixture
def offline_scraper(monkeypatch):
    scraper = JobScraper()
    monkeypatch.setattr(scraper, "merge", lambda frames, **kwargs: pd.DataFrame())
    monkeypatch.setattr(scraper, "fill_regions", lambda frame: frame)
    return scraper


def test_scrape_keeps_status_saved_during_finalize(tmp_path, monkeypatch, offline_scraper):
    path = tmp_path / "jobs.csv"
    old = {
        "job_id": "stored", "job_url": "https://example.com/job", "status": "saved",
        "title": "Engineer", "company": "Example", "location": "",
    }
    pd.DataFrame([old]).to_csv(path, index=False)

    def save_status(frame, **kwargs):
        pd.DataFrame([{**old, "status": "applied", "status_updated_at": "today"}]).to_csv(
            path, index=False
        )
        return frame

    monkeypatch.setattr(offline_scraper, "_close_gone_jobs", save_status)
    result = offline_scraper(path, [], [])
    assert result.loc[0, "status"] == "applied"
    assert result.loc[0, "status_updated_at"] == "today"


def test_scrape_blocks_a_second_run_and_releases_lock(tmp_path, monkeypatch, offline_scraper):
    path = tmp_path / "jobs.csv"
    lock = tmp_path / "jobs.csv.lock"

    def check_lock(frame, **kwargs):
        import os

        assert int(lock.read_text()) == os.getpid()
        with pytest.raises(RuntimeError, match="Scrape already running"):
            JobScraper()(path, [], [])
        raise RuntimeError("first scrape failed")

    monkeypatch.setattr(offline_scraper, "_close_gone_jobs", check_lock)
    with pytest.raises(RuntimeError, match="first scrape failed"):
        offline_scraper(path, [], [])
    assert not lock.exists()


def test_scrape_reclaims_a_stale_lock(tmp_path, monkeypatch, offline_scraper):
    from jobnest.storage import lock as lock_module

    path = tmp_path / "jobs.csv"
    lock = tmp_path / "jobs.csv.lock"
    lock.write_text("424242")
    monkeypatch.setattr(lock_module, "_pid_is_running", lambda pid: pid != 424242, raising=False)
    offline_scraper(path, [], [])
    assert not lock.exists()


def test_upsert_preserves_blank_fields_and_backfills_legacy_id(tmp_path):
    scraper = JobScraper()
    path = tmp_path / "jobs.csv"
    stored = {
        "job_url": "https://example.com/job", "title": "Engineer", "company": "Example",
        "status": "", "status_updated_at": "", "location": "", "job_id": "",
    }
    pd.DataFrame([stored]).to_csv(path, index=False)
    fresh = {**stored, "status": "saved", "status_updated_at": "today", "location": "Auckland"}
    fresh = scraper._add_metadata(pd.DataFrame([fresh]))
    result = scraper._upsert(fresh, path, False)
    for field in ("status", "status_updated_at", "location"):
        assert result.at[0, field] == ""
    assert result.at[0, "job_id"] == scraper._make_job_id(pd.Series(stored))


def test_upsert_derives_city_and_country_from_stored_location(tmp_path):
    scraper = JobScraper()
    path = tmp_path / "jobs.csv"
    stored = {"job_url": "https://example.com/job", "location": "Sydney, Australia"}
    pd.DataFrame([stored]).to_csv(path, index=False)
    fresh = scraper._add_metadata(pd.DataFrame([{**stored, "location": "Auckland, New Zealand"}]))
    result = scraper._upsert(fresh, path, False)
    assert result.loc[0, ["location", "city", "country"]].tolist() == [
        "Sydney, Australia", "Sydney", "Australia",
    ]


def test_upsert_resolves_repost_to_stored_job_id(tmp_path):
    scraper = JobScraper()
    path = tmp_path / "jobs.csv"
    stored = {
        "job_url": "https://example.com/old", "site": "indeed", "id": "1",
        "company": "Example", "title": "Engineer", "location": "Sydney, Australia",
        "job_id": "stored",
    }
    pd.DataFrame([stored]).to_csv(path, index=False)
    current = {**stored, "job_url": "https://example.com/current", "job_id": ""}
    repost = {**current, "job_url": "https://example.com/repost", "id": "2"}
    fresh = scraper._mark_role_duplicates(scraper._add_metadata(pd.DataFrame([current, repost])))
    result = scraper._upsert(fresh, path, False)
    assert result["duplicate_of"].tolist() == ["", "stored"]


def test_workday_matches_requisitions_by_tenant(mocker):
    from jobnest.scrape.ats import fetch_workday

    def fetch(url, payload):
        if payload is not None:
            return {"jobPostings": [{
                "title": "Engineer", "externalPath": "/job/Engineer_JR1", "bulletFields": ["JR1"],
            }]}
        return {}

    scraper = JobScraper()
    first = fetch_workday("first.wd5/Careers", "First", fetch)
    second = fetch_workday("second.wd5/Careers", "Second", fetch)
    fresh = scraper._add_metadata(scraper._dedupe_exact(pd.concat([first, second], ignore_index=True)))
    assert len(fresh) == 2

    stored = first.drop(columns=["workday_tenant"]).assign(
        job_id="stored", job_url="https://first.wd5.myworkdayjobs.com/Old/job/Engineer_JR1"
    )
    mocker.patch("jobnest.jobs.upsert.pd.read_csv", return_value=stored.fillna(""))
    result = scraper._upsert(fresh, "jobs.csv", False)
    assert result["company"].tolist() == ["First", "Second"]
    assert result.at[0, "job_id"] == "stored"


@pytest.fixture
def geocoder_with_cache(tmp_path, monkeypatch):
    from jobnest.scrape.geocoder import Geocoder

    geocoder = Geocoder()
    geocoder.GEOCACHE_PATH = tmp_path / "location.json"
    geocoder.REGION_CACHE_PATH = tmp_path / "region.json"
    monkeypatch.setattr(geocoder, "_RATE_LIMIT", 0)
    return geocoder


def test_location_cache_retries_failed_lookup(monkeypatch, geocoder_with_cache):
    from types import SimpleNamespace

    geocoder = geocoder_with_cache
    replies = iter([None, SimpleNamespace(address="Perth, Australia")])
    monkeypatch.setattr("jobnest.scrape.geocoder.Nominatim", lambda **kwargs: SimpleNamespace(
        geocode=lambda *args, **kwargs: next(replies)
    ))
    frame = pd.DataFrame([{"location": "Perth"}])
    assert geocoder.get_location_map(frame)["Perth"] == "Perth"
    assert geocoder.get_location_map(frame)["Perth"] == "Perth, Australia"


def test_location_cache_uses_country_hint_and_keeps_legacy_entries(monkeypatch, geocoder_with_cache):
    from types import SimpleNamespace

    geocoder = geocoder_with_cache
    geocoder._save_geocache({"Perth": "Perth, Scotland"})
    calls = []

    def lookup(query, **kwargs):
        calls.append(query)
        return SimpleNamespace(address=query)

    monkeypatch.setattr("jobnest.scrape.geocoder.Nominatim", lambda **kwargs: SimpleNamespace(geocode=lookup))
    frame = pd.DataFrame([{"location": "Perth"}])
    for hint, expected in [
        (None, "Perth, Scotland"), ("Australia", "Perth, Australia"),
        ("UK", "Perth, UK"), ("AUSTRALIA", "Perth, Australia"),
    ]:
        assert geocoder.get_location_map(frame, country_hint=hint)["Perth"] == expected
    assert calls == ["Perth, Australia", "Perth, UK"]
    assert geocoder._load_geocache()["Perth"] == "Perth, Scotland"


def test_region_cache_retries_no_result(monkeypatch, geocoder_with_cache):
    from types import SimpleNamespace

    replies = iter([None, SimpleNamespace(raw={"address": {"state": "Western Australia"}})])
    monkeypatch.setattr("jobnest.scrape.geocoder.Nominatim", lambda **kwargs: SimpleNamespace(
        geocode=lambda *args, **kwargs: next(replies)
    ))
    assert geocoder_with_cache.get_region_map(["Perth"])["Perth"] == ""
    assert geocoder_with_cache.get_region_map(["Perth"])["Perth"] == "Western Australia"


@pytest.mark.parametrize("field", [
    "query", "status", "city", "country", "site", "work_mode", "seniority", "employment_type",
])
def test_mcp_rejects_null_string_field_and_processes_next_request(field):
    import io
    import json

    from jobnest.agent.mcp_server import run

    def request(message_id, arguments):
        return json.dumps({
            "jsonrpc": "2.0", "id": message_id, "method": "tools/call",
            "params": {"name": "search_jobs", "arguments": arguments},
        })

    stdin = io.StringIO(request(1, {field: None}) + "\n" + request(2, {}) + "\n")
    stdout = io.StringIO()
    run(stdin, stdout, [])
    first, second = map(json.loads, stdout.getvalue().splitlines())
    assert first["error"]["code"] == -32602
    assert second["result"]["isError"] is False


@pytest.mark.parametrize("field", ["query", "city"])
def test_query_rejects_explicit_null(field):
    from jobnest.jobs.query import query_jobs

    with pytest.raises(ValueError, match=rf"{field} must be a string"):
        query_jobs([], **{field: None})


def test_stale_lock_recovery_blocks_a_competing_recovery(tmp_path, monkeypatch):
    from pathlib import Path
    from threading import Event, Thread

    from jobnest.scrape import job_scraper as scraper
    from jobnest.storage import lock as lock_module

    lock = tmp_path / "jobs.csv.lock"
    lock.write_text("424242")
    monkeypatch.setattr(lock_module, "_pid_is_running", lambda pid: pid != 424242)
    at_unlink = Event()
    resume = Event()
    original_unlink = Path.unlink

    def pause_recovery(path, *args, **kwargs):
        if path == lock and not at_unlink.is_set():
            at_unlink.set()
            assert resume.wait(5)
        return original_unlink(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", pause_recovery)
    thread = Thread(target=scraper._acquire_scrape_lock, args=(lock,))
    thread.start()
    try:
        assert at_unlink.wait(5)
        with pytest.raises(RuntimeError, match="Scrape already running"):
            scraper._acquire_scrape_lock(lock)
    finally:
        resume.set()
        thread.join()
    assert lock.is_file()


@pytest.mark.parametrize("row", ["https://example.com/job,Engineer,unexpected", "https://example.com/job"])
def test_upsert_rejects_rows_with_wrong_field_count(tmp_path, row):
    path = tmp_path / "jobs.csv"
    contents = f"job_url,title\n{row}\n"
    path.write_text(contents, encoding="utf-8")
    with pytest.raises(ValueError, match="Cannot read jobs CSV"):
        JobScraper()._upsert(pd.DataFrame(), path, False)
    assert path.read_text(encoding="utf-8") == contents


def test_upsert_preserves_numeric_text_in_job_id(tmp_path):
    path = tmp_path / "jobs.csv"
    path.write_text("job_url,title,job_id\nhttps://example.com/job,Engineer,0001\n", encoding="utf-8")
    fresh = pd.DataFrame([{"job_url": "https://example.com/job", "title": "Engineer"}])
    result = JobScraper()._upsert(fresh, path, False)
    assert result.at[0, "job_id"] == "0001"


def test_geocoder_uses_jobnest_data_dir_for_caches(tmp_path, monkeypatch):
    from jobnest.scrape.geocoder import Geocoder

    monkeypatch.setenv("JOBNEST_DATA_DIR", str(tmp_path))
    geo = Geocoder()
    assert str(geo.GEOCACHE_PATH) == str(tmp_path / ".geocache.json")
    assert str(geo.REGION_CACHE_PATH) == str(tmp_path / ".regioncache.json")


def test_geocoder_runs_network_lookups_concurrently_without_holding_rate_lock(tmp_path, monkeypatch):
    from threading import Barrier
    from types import SimpleNamespace
    from jobnest.scrape.geocoder import Geocoder

    geo = Geocoder()
    geo.GEOCACHE_PATH = tmp_path / "geo.json"
    monkeypatch.setattr(geo, "_RATE_LIMIT", 0.01)
    barrier = Barrier(2, timeout=1.5)

    def lookup(query, **kwargs):
        barrier.wait()
        return SimpleNamespace(address=f"{query}, AU")

    monkeypatch.setattr("jobnest.scrape.geocoder.Nominatim", lambda **kwargs: SimpleNamespace(geocode=lookup))
    frame = pd.DataFrame([{"location": "Sydney"}, {"location": "Melbourne"}])
    result = geo.get_location_map(frame)
    assert result["Sydney"] == "Sydney, AU"
    assert result["Melbourne"] == "Melbourne, AU"


def test_geocoder_concurrent_cache_writes_preserve_both_entries(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from jobnest.scrape.geocoder import Geocoder

    cache_path = tmp_path / "geo.json"
    g1 = Geocoder()
    g2 = Geocoder()
    g1.GEOCACHE_PATH = cache_path
    g2.GEOCACHE_PATH = cache_path
    monkeypatch.setattr(g1, "_RATE_LIMIT", 0)
    monkeypatch.setattr(g2, "_RATE_LIMIT", 0)

    # Simulate g1 loading before g2 writes, then g1 saving its own new entry.
    g1_cache = g1._load_geocache()
    assert g1_cache == {}
    monkeypatch.setattr("jobnest.scrape.geocoder.Nominatim", lambda **kwargs: SimpleNamespace(
        geocode=lambda q, **kw: SimpleNamespace(address=f"{q}, Country")
    ))
    g2.get_location_map(pd.DataFrame([{"location": "B"}]))
    g1._save_geocache({"A": "A, Country"})
    saved = g1._load_geocache()
    assert saved.get("A") == "A, Country"
    assert saved.get("B") == "B, Country"


def test_scrape_succeeds_even_if_lock_removed_before_cleanup(tmp_path, monkeypatch, offline_scraper):
    path = tmp_path / "jobs.csv"
    lock = tmp_path / "jobs.csv.lock"

    def remove_lock(frame, **kwargs):
        lock.unlink(missing_ok=True)
        return frame

    monkeypatch.setattr(offline_scraper, "_close_gone_jobs", remove_lock)
    offline_scraper(path, [], [])
    assert not lock.exists()
