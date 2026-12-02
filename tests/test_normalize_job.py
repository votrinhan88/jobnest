import pandas as pd
import pytest

from jobnest.scrape.job_scraper import JobScraper


@pytest.fixture
def scraper():
    return JobScraper(verbose=0)


def write(path, rows):
    pd.DataFrame(rows).to_csv(path, index=False)


def test_normalize_job_geocodes_the_location_and_fills_region_and_facets(scraper, mocker, tmp_path):
    path = tmp_path / "jobs.csv"
    write(path, [
        {"job_id": "a-1", "title": "Data Scientist", "company": "WSP", "location": "Melbourne", "status": "applied"},
        {"job_id": "b-2", "title": "Other", "company": "Co", "location": "Perth, Australia", "status": ""},
    ])
    get_location_map = mocker.patch.object(scraper, "get_location_map", return_value={"Melbourne": "Melbourne, Australia"})
    mocker.patch.object(scraper, "fill_regions", side_effect=lambda df: df.assign(region="Victoria"))

    assert scraper.normalize_job(str(path), "a-1") is True

    rows = pd.read_csv(path, keep_default_na=False).set_index("job_id")
    assert rows.loc["a-1", "location"] == "Melbourne, Australia"
    assert rows.loc["a-1", "country"] == "Australia"
    assert rows.loc["a-1", "city"] == "Melbourne"
    assert rows.loc["a-1", "region"] == "Victoria"
    assert rows.loc["a-1", "status"] == "applied"
    assert rows.loc["b-2", "location"] == "Perth, Australia"
    assert list(get_location_map.call_args.args[0]["job_id"]) == ["a-1"]


def test_normalize_job_returns_false_for_an_unknown_id(scraper, tmp_path):
    path = tmp_path / "jobs.csv"
    write(path, [{"job_id": "a-1", "title": "T", "company": "C", "location": "X"}])
    assert scraper.normalize_job(str(path), "zzz") is False


def test_normalize_job_skips_when_scrape_lock_is_held(scraper, mocker, tmp_path):
    import os
    path = tmp_path / "jobs.csv"
    write(path, [{"job_id": "a-1", "title": "T", "company": "C", "location": "Melbourne"}])
    lock = path.with_name(path.name + ".lock")
    lock.write_text(str(os.getpid()), encoding="utf-8")
    get_location_map = mocker.patch.object(scraper, "get_location_map")

    assert scraper.normalize_job(str(path), "a-1") is False
    get_location_map.assert_not_called()
    assert lock.exists()
