import pandas as pd
import pytest

from jobnest.scrape.job_scraper import JobScraper

PRESERVED = ["status", "status_updated_at", "location", "job_id"]


def _row(**overrides) -> pd.DataFrame:
    row = {
        "site": "linkedin",
        "id": "li-1",
        "job_url": "https://example.com/jobs/1",
        "title": "Engineer",
        "company": "Acme",
        "location": "Austin, TX, US",
        "description": "old text",
        "job_id": "acme-engineer-aabbccdd",
        "status": "",
        "status_updated_at": "",
    }
    row.update(overrides)
    return pd.DataFrame([row])


@pytest.fixture
def stored(tmp_path):
    path = tmp_path / "jobs.csv"
    _row(
        status="applied",
        status_updated_at="2026-08-27T08:00:00",
        location="Austin, Texas, United States",
        job_id="acme-engineer-11223344",
    ).to_csv(path, index=False)
    return str(path)


def test_incremental_upsert_never_overwrites_identity_columns(stored):
    scraped = _row(title="Senior Engineer", description="new text")
    result = JobScraper(verbose=0)._upsert(scraped, stored, overwrite=False)

    assert len(result) == 1
    kept = result.iloc[0]
    assert kept["status"] == "applied"
    assert kept["status_updated_at"] == "2026-08-27T08:00:00"
    assert kept["location"] == "Austin, Texas, United States"
    assert kept["job_id"] == "acme-engineer-11223344"
    assert kept["title"] == "Senior Engineer"
    assert kept["description"] == "new text"


def test_overwrite_is_the_only_path_that_discards_stored_rows(stored):
    scraped = _row(job_id="acme-engineer-99999999", location="Remote")
    result = JobScraper(verbose=0)._upsert(scraped, stored, overwrite=True)

    assert len(result) == 1
    assert result.iloc[0]["status"] == ""
    assert result.iloc[0]["job_id"] == "acme-engineer-99999999"


def test_preserved_columns_constant_is_pinned():
    assert JobScraper._PRESERVE_ON_UPSERT == set(PRESERVED)
