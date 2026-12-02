import csv
import json
import os
import sys

import pytest
import requests

from jobnest.cli import build_parser, main

REQUIRED = ["--job", "dev", "--location", "Sydney"]


def parse(*extra):
    return build_parser().parse_args(REQUIRED + list(extra))


def test_fetch_description_defaults_to_on():
    assert parse().fetch_description is True


def test_no_fetch_description_turns_it_off():
    assert parse("--no-fetch_description").fetch_description is False


def test_fetch_description_flag_and_alias_stay_on():
    assert parse("--fetch_description").fetch_description is True
    assert parse("--linkedin_fetch_description").fetch_description is True


def test_repeated_option_flags_collect_every_value():
    args = build_parser().parse_args(
        ["--job=a b", "--job=--overwrite", "--job=c", "--location=x", "--location=y"]
    )
    assert args.job == ["a b", "--overwrite", "c"]
    assert args.location == ["x", "y"]
    assert args.overwrite is False


def test_space_separated_values_still_work():
    args = build_parser().parse_args(["--job", "a", "b", "--location", "x", "y"])
    assert args.job == ["a", "b"]
    assert args.location == ["x", "y"]


def test_repeated_site_name_replaces_the_default_sites():
    parser = build_parser()
    base = ["--job=a", "--location=x"]
    assert parser.parse_args(base + ["--site_name=indeed", "--site_name=glassdoor"]).site_name == ["indeed", "glassdoor"]
    assert parser.parse_args(base).site_name is None


@pytest.fixture
def description_csv(tmp_path):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,job_url,description,status,location,status_updated_at\n"
        "001,linkedin,https://www.linkedin.com/jobs/view/123,,shortlisted,NA,2026-11-01\n"
        "002,linkedin,https://www.linkedin.com/jobs/view/456,Keep me,seen,Sydney,\n"
        "003,indeed,https://example.com/job,,seen,Sydney,\n",
        encoding="utf-8",
    )
    return path


def run_cli(monkeypatch, capsys, path, *args):
    monkeypatch.setattr(sys, "argv", ["main.py", *args, "--save_path", str(path)])
    try:
        main()
    except SystemExit as exc:
        assert exc.code == 0
    output = capsys.readouterr().out.splitlines()
    assert len(output) == 1
    return json.loads(output[0])


@pytest.mark.parametrize(("code", "redirect", "body", "status"), [
    (200, "", '<div class="show-more-less-html__markup">Build tools.</div>', "ok"),
    (200, "", "<p>Job closed</p>", "missing"),
    (429, "", "", "blocked"),
    (999, "", "", "blocked"),
    (404, "", "", "closed"),
    (410, "", "", "closed"),
    (302, "/authwall", "", "blocked"),
    (302, "/uas/login", "", "blocked"),
    (302, "/checkpoint/challenge", "", "blocked"),
    (500, "", "", "error"),
])
def test_fetch_description_for_page(
    monkeypatch, capsys, mocker, description_csv, code, redirect, body, status,
):
    response = requests.Response()
    response.status_code = code
    response.headers["Location"] = redirect
    response._content = body.encode()
    get = mocker.patch("requests.get", return_value=response)
    original = description_csv.read_bytes()
    result = run_cli(monkeypatch, capsys, description_csv, "--fetch_description_for", "001")

    assert result["job_id"] == "001"
    assert result["status"] == status
    assert result["http_status"] == code
    assert result.get("detail", "") == (redirect if redirect else (f"HTTP {code}" if code in {429, 999, 404, 410, 500} else ""))
    get.assert_called_once()
    assert get.call_args.args[0] == "https://www.linkedin.com/jobs/view/123"
    assert get.call_args.kwargs["allow_redirects"] is False
    assert not description_csv.with_suffix(".csv.lock").exists()
    if status == "ok":
        expected = list(csv.DictReader(original.decode().splitlines()))
        expected[0]["description"] = "Build tools."
        with description_csv.open(newline="", encoding="utf-8") as stream:
            assert list(csv.DictReader(stream)) == expected
    elif status == "closed":
        with description_csv.open(newline="", encoding="utf-8") as stream:
            rows = list(csv.DictReader(stream))
        assert rows[0]["closed_reason"] == f"url_{code}"
        assert rows[0]["closed_at"].endswith("Z")
        assert rows[1]["closed_at"] == ""
    else:
        assert description_csv.read_bytes() == original


@pytest.mark.parametrize(("job_id", "busy", "status"), [
    ("001", True, "busy"), ("002", False, "skipped"),
    ("003", False, "skipped"), ("unknown", False, "skipped"),
])
def test_fetch_description_for_does_not_request_ineligible_rows(
    monkeypatch, capsys, mocker, description_csv, job_id, busy, status,
):
    get = mocker.patch("requests.get")
    lock = description_csv.with_suffix(".csv.lock")
    if busy:
        lock.write_text(str(os.getpid()), encoding="utf-8")
    original = description_csv.read_bytes()

    assert run_cli(monkeypatch, capsys, description_csv, "--fetch_description_for", job_id) == {
        "job_id": job_id, "status": status,
    }
    get.assert_not_called()
    assert lock.exists() == busy
    assert description_csv.read_bytes() == original


def test_list_missing_descriptions_orders_open_linkedin_jobs(monkeypatch, capsys, tmp_path):
    path = tmp_path / "jobs.csv"
    path.write_text(
        "job_id,site,description,status,date_posted,first_seen_at,closed_at\n"
        "old,linkedin,,seen,2026-01-01,2026-11-22,\n"
        "short,linkedin,,shortlisted,2026-01-01,,\n"
        "new,linkedin, ,seen,,2026-11-01T00:00:00Z,\n"
        "middle,linkedin,,seen,2026-06-01,,\n"
        "skipped,linkedin,,skipped,2026-11-22,,\n"
        "accepted,linkedin,,accepted,2026-11-22,,\n"
        "rejected,linkedin,,rejected,2026-11-22,,\n"
        "closed,linkedin,,seen,2026-11-22,,2026-11-23\n"
        "described,linkedin,Text,seen,2026-11-22,,\n"
        "other,indeed,,seen,2026-11-22,,\n",
        encoding="utf-8",
    )
    assert run_cli(monkeypatch, capsys, path, "--list_missing_descriptions") == {
        "job_ids": ["short", "new", "middle", "old"],
    }
