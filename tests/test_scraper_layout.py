import importlib

import pytest

from jobnest.scrape import job_scraper as scraper

HOMES = {
    "jobnest.jobs.probe": ["probe_job_url", "_is_public_url"],
    "jobnest.scrape.health": ["source_in_cooldown", "update_source_health", "SourceRunRecorder"],
    "jobnest.jobs.times": ["utc_now", "iso_time", "parse_time"],
}

CASES = [(module, name) for module, names in HOMES.items() for name in names]


@pytest.mark.parametrize("module,name", CASES)
def test_symbol_is_defined_in_its_module(module, name):
    assert getattr(importlib.import_module(module), name).__module__ == module


@pytest.mark.parametrize("module,name", [c for c in CASES if c[0] != "jobnest.jobs.probe"])
def test_scraper_still_exposes_the_public_name(module, name):
    assert getattr(scraper, name) is getattr(importlib.import_module(module), name)


def test_patching_urlopen_on_the_probe_module_reaches_the_probe(mocker):
    probe = importlib.import_module("jobnest.jobs.probe")
    mocker.patch.object(probe, "_is_public_url", return_value=True)
    mocker.patch.object(probe, "urlopen", side_effect=OSError("offline"))
    assert probe.probe_job_url("https://example.com/job/1") is None
