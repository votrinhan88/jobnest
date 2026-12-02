import csv
import json
import os
import socket
import sys
from pathlib import Path

import pandas as pd
import pytest
import requests

from jobnest.jobs import facets
from jobnest.scrape import descriptions as job_descriptions
from jobnest.jobs import query as jobs_query
from jobnest.scrape import linkedin_gate
from jobnest import cli as main_cli
from jobnest.agent import mcp_server
from jobnest.jobs import probe as probe_mod
from jobnest.jobs.probe import probe_job_url
from jobnest.scrape.job_scraper import JobScraper, ScrapeBusyError


def test_dedupe_exact_does_not_collapse_nan_ids():
    s = JobScraper()
    df = pd.DataFrame([
        {"site": "linkedin", "id": float("nan"), "title": "A", "company": "Acme", "location": "Sydney", "job_url": "https://example.com/1"},
        {"site": "linkedin", "id": float("nan"), "title": "B", "company": "Beta", "location": "Sydney", "job_url": "https://example.com/2"},
    ])
    out = s._dedupe_exact(df)
    assert len(out) == 2


def test_mark_role_duplicates_does_not_group_nan_locations():
    s = JobScraper()
    df = pd.DataFrame([
        {"job_id": "a-1", "role_key": "rk1", "title": "Eng", "company": "Acme", "location": float("nan"), "job_url": "https://example.com/1", "duplicate_of": ""},
        {"job_id": "a-2", "role_key": "rk1", "title": "Eng", "company": "Acme", "location": float("nan"), "job_url": "https://example.com/2", "duplicate_of": ""},
    ])
    out = s._mark_role_duplicates(df)
    assert out["duplicate_of"].tolist() == ["", ""]


def test_backfill_regions_preserves_concurrent_status_and_respects_lock(tmp_path, monkeypatch):
    path = tmp_path / "jobs.csv"
    df = pd.DataFrame([{
        "job_id": "001", "title": "Eng", "company": "Acme", "location": "Sydney, Australia",
        "status": "", "status_updated_at": "", "region": "",
    }])
    df.to_csv(path, index=False)

    s = JobScraper()

    def slow_region_map(wanted):
        updated = pd.read_csv(path, dtype=str, keep_default_na=False)
        updated.loc[0, "status"] = "applied"
        updated.loc[0, "status_updated_at"] = "2026-11-30T00:00:00Z"
        updated.to_csv(path, index=False)
        return {loc: "New South Wales" for loc in wanted}

    monkeypatch.setattr(s._geocoder, "get_region_map", slow_region_map)
    assert s.backfill_regions(str(path)) == 1
    saved = pd.read_csv(path, dtype=str, keep_default_na=False)
    assert saved.loc[0, "region"] == "New South Wales"
    assert saved.loc[0, "status"] == "applied"
    assert saved.loc[0, "job_id"] == "001"

    lock = Path(str(path.resolve()) + ".lock")
    lock.write_text(str(os.getpid()), encoding="utf-8")
    try:
        with pytest.raises(ScrapeBusyError):
            s.backfill_regions(str(path))
    finally:
        lock.unlink(missing_ok=True)


def test_backfill_facets_respects_lock_and_preserves_numeric_job_id(tmp_path):
    path = tmp_path / "jobs.csv"
    pd.DataFrame([{
        "job_id": "007", "title": "Senior Engineer", "company": "Acme", "location": "Sydney, Australia",
        "status": "shortlisted",
    }]).to_csv(path, index=False)

    s = JobScraper()
    lock = Path(str(path.resolve()) + ".lock")
    lock.write_text(str(os.getpid()), encoding="utf-8")
    try:
        with pytest.raises(ScrapeBusyError):
            s.backfill_facets(str(path))
    finally:
        lock.unlink(missing_ok=True)

    s.backfill_facets(str(path))
    saved = pd.read_csv(path, dtype=str, keep_default_na=False)
    assert saved.loc[0, "job_id"] == "007"
    assert saved.loc[0, "seniority"] == "senior"


@pytest.mark.parametrize("url", [
    "file:///etc/passwd",
    "ftp://example.com/job",
    "http://127.0.0.1/job",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/job",
])
def test_probe_job_url_blocks_non_http_and_private_targets(monkeypatch, url):
    called = []
    monkeypatch.setattr(probe_mod, "urlopen", lambda *a, **kw: called.append(a))
    assert probe_job_url(url) is None
    assert called == []


def test_probe_job_url_blocks_dns_resolving_to_private_ip(monkeypatch):
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda host, port, *a, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", 80))],
    )
    called = []
    monkeypatch.setattr(probe_mod, "urlopen", lambda *a, **kw: called.append(a))
    assert probe_job_url("https://internal.example.test/job") is None
    assert called == []


def test_normalize_job_preserves_leading_zero_numeric_job_id(tmp_path, monkeypatch):
    path = tmp_path / "jobs.csv"
    pd.DataFrame([{
        "job_id": "001", "title": "Eng", "company": "Acme", "location": "Sydney",
    }]).to_csv(path, index=False)
    s = JobScraper()
    monkeypatch.setattr(s, "get_location_map", lambda df, **kw: {"Sydney": "Sydney, Australia"})
    monkeypatch.setattr(s._geocoder, "get_region_map", lambda locs: {"Sydney, Australia": "New South Wales"})
    assert s.normalize_job(str(path), "001") is True
    saved = pd.read_csv(path, dtype=str, keep_default_na=False)
    assert saved.loc[0, "job_id"] == "001"
    assert saved.loc[0, "region"] == "New South Wales"


def test_filter_jobs_handles_all_nan_title_and_company():
    s = JobScraper()
    df = pd.DataFrame([{"title": float("nan"), "company": float("nan")}])
    out = s.filter_jobs(df, title_include=["Engineer"], title_exclude=["Manager"], exclude_companies=["Acme"])
    assert len(out) == 0


def test_fetch_description_accepts_regional_linkedin_host(tmp_path, mocker):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,job_url,description,status,location,status_updated_at\n"
        "j1,linkedin,https://au.linkedin.com/jobs/view/987654,,shortlisted,Sydney,\n",
        encoding="utf-8",
    )
    response = requests.Response()
    response.status_code = 200
    response._content = b'<div class="show-more-less-html__markup">Great role.</div>'
    get = mocker.patch("requests.get", return_value=response)

    result = job_descriptions.fetch_description_for(str(path), "j1", "markdown")
    assert result["status"] == "ok"
    assert get.call_args.args[0] == "https://www.linkedin.com/jobs/view/987654"


def test_fetch_description_returns_busy_on_write_lock_timeout(tmp_path, monkeypatch, mocker):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,job_url,description,status,location,status_updated_at\n"
        "j1,linkedin,https://www.linkedin.com/jobs/view/123,,shortlisted,Sydney,\n",
        encoding="utf-8",
    )
    response = requests.Response()
    response.status_code = 200
    response._content = b'<div class="show-more-less-html__markup">Great role.</div>'
    mocker.patch("requests.get", return_value=response)

    class BusyLock:
        def __enter__(self):
            raise ScrapeBusyError("busy")
        def __exit__(self, *a):
            return False

    monkeypatch.setattr(job_descriptions, "_csv_write_lock", lambda *a, **kw: BusyLock())
    result = job_descriptions.fetch_description_for(str(path), "j1", "markdown")
    assert result["status"] == "busy"


def test_list_missing_descriptions_skips_duplicates(tmp_path):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,description,status,date_posted,first_seen_at,closed_at,duplicate_of\n"
        "canon,linkedin,,seen,2026-11-22,,,\n"
        "dup,linkedin,,seen,2026-11-22,,,canon\n",
        encoding="utf-8",
    )
    assert job_descriptions.list_missing_descriptions(str(path)) == ["canon"]


def test_fetch_description_ignores_extra_csv_columns(tmp_path, mocker):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,job_url,description,status,location,status_updated_at\n"
        "j1,linkedin,https://www.linkedin.com/jobs/view/123,,shortlisted,Sydney,,extra_cell\n",
        encoding="utf-8",
    )
    response = requests.Response()
    response.status_code = 200
    response._content = b'<div class="show-more-less-html__markup">Great role.</div>'
    mocker.patch("requests.get", return_value=response)

    result = job_descriptions.fetch_description_for(str(path), "j1", "markdown")
    assert result["status"] == "ok"


def test_jobs_query_handles_utf8_bom_and_large_description(tmp_path):
    path = tmp_path / "jobs.csv"
    big_desc = "x" * 140_000
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["job_id", "title", "company", "location", "description", "status"])
        writer.writeheader()
        writer.writerow({"job_id": "j1", "title": "Eng", "company": "Acme", "location": "Sydney", "description": big_desc, "status": ""})
    rows = jobs_query.read_jobs(str(path))
    assert rows[0]["job_id"] == "j1"
    assert len(rows[0]["description"]) == 140_000


def test_upsert_skips_add_facets_for_existing_rows_with_facets(tmp_path, monkeypatch):
    path = tmp_path / "jobs.csv"
    s = JobScraper()
    existing = pd.DataFrame([{
        "job_id": "old-1", "site": "indeed", "id": "1", "title": "Senior Engineer", "company": "Acme",
        "location": "Sydney, Australia", "job_url": "https://example.com/1", "status": "",
        "status_updated_at": "", "country": "Australia", "city": "Sydney", "work_mode": "remote",
        "seniority": "senior", "employment_type": "full_time",
    }])
    existing.to_csv(path, index=False)

    calls = []
    real_infer = facets.infer_work_mode
    def spy_infer(*a, **kw):
        calls.append(kw.get("title"))
        return real_infer(*a, **kw)
    monkeypatch.setattr(facets, "infer_work_mode", spy_infer)

    s._upsert(pd.DataFrame(), str(path), overwrite=False)
    assert calls == []


def test_linkedin_gate_treats_999_as_blocked(monkeypatch):
    import jobspy.linkedin as linkedin
    class FakeResp:
        def __init__(self, code):
            self.status_code = code

    codes = [999, 200]
    class FakeBase:
        def request(self, *a, **kw):
            return FakeResp(codes.pop(0))

    monkeypatch.setattr(linkedin, "RequestsRotating", FakeBase)
    gate = linkedin_gate.AdaptiveGate(ladder=(2, 4, 8), clean_to_step_down=10, clock=lambda: 100.0, sleep=lambda d: None)
    linkedin_gate.install(gate=gate)

    client = linkedin.RequestsRotating()
    resp = client.request("GET", "https://www.linkedin.com/jobs")
    assert resp.status_code == 200
    assert gate.gap == 4


def test_upsert_flattens_duplicate_of_chain_on_role_match(mocker):
    s = JobScraper()
    old = s._add_metadata(pd.DataFrame([{
        "site": "linkedin", "id": "1", "title": "Engineer", "company": "Acme",
        "location": "Sydney, Australia", "job_url": "https://example.com/old",
    }]))
    mocker.patch("jobnest.jobs.upsert.pd.read_csv", return_value=old)
    old_id = old.loc[0, "job_id"]

    fresh = s._add_metadata(pd.DataFrame([
        {"site": "indeed", "id": "2", "title": "Engineer", "company": "Acme", "location": "Sydney, Australia", "job_url": "https://example.com/new1"},
        {"site": "glassdoor", "id": "3", "title": "Engineer", "company": "Acme", "location": "Sydney, Australia", "job_url": "https://example.com/new2"},
    ]))
    fresh = s._mark_role_duplicates(fresh)
    combined = s._upsert(fresh, "jobs.csv", overwrite=False)
    dups = combined[combined["job_id"] != old_id]
    assert dups["duplicate_of"].tolist() == [old_id, old_id]


def test_mcp_server_reloads_when_csv_changes(tmp_path):
    path = tmp_path / "jobs.csv"
    path.write_text("job_id,title,company,location,status\nj1,Alpha,Acme,Sydney,\n", encoding="utf-8")
    server = mcp_server.JobServer(save_path=str(path))
    res1 = server.handle({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "search_jobs", "arguments": {}}})
    assert len(json.loads(res1["result"]["content"][0]["text"])) == 1

    path.write_text(
        "job_id,title,company,location,status\nj1,Alpha,Acme,Sydney,\nj2,Beta,Acme,Sydney,\n",
        encoding="utf-8",
    )
    os.utime(path, (path.stat().st_atime + 2, path.stat().st_mtime + 2))
    res2 = server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "search_jobs", "arguments": {}}})
    assert len(json.loads(res2["result"]["content"][0]["text"])) == 2


def test_main_uses_explicit_file_flags_not_txt_suffix(tmp_path, monkeypatch):
    secret = tmp_path / "secret.txt"
    secret.write_text("CONFIDENTIAL\n", encoding="utf-8")
    captured = {}

    class FakeScraper:
        def __init__(self, verbose=0):
            pass
        def __call__(self, **kwargs):
            captured.update(kwargs)

    monkeypatch.setattr(main_cli, "JobScraper", FakeScraper)
    monkeypatch.setattr(sys, "argv", ["main.py", "--job", str(secret), "--exclude_companies", str(secret), "--location", "Sydney"])
    main_cli.main()
    assert captured["job"] == [str(secret)]
    assert captured["exclude_companies"] == [str(secret)]

    captured.clear()
    monkeypatch.setattr(sys, "argv", ["main.py", "--job_file", str(secret), "--exclude_companies_file", str(secret), "--location", "Sydney"])
    main_cli.main()
    assert captured["job"] == ["CONFIDENTIAL"]
    assert captured["exclude_companies"] == ["CONFIDENTIAL"]
