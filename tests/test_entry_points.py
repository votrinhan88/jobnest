import importlib
import importlib.util
import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

REMOVED = [
    "paths", "atomic_write", "jobs_schema", "facets", "jobs_query", "geocoder",
    "linkedin_gate", "ats", "job_descriptions", "scraper",
]

PACKAGE_MODULES = [
    "jobnest.paths", "jobnest.storage.atomic_write", "jobnest.storage.lock", "jobnest.jobs.schema",
    "jobnest.jobs.facets", "jobnest.jobs.query", "jobnest.jobs.times", "jobnest.scrape.geocoder",
    "jobnest.scrape.linkedin_gate", "jobnest.scrape.ats", "jobnest.scrape.descriptions",
    "jobnest.scrape.job_scraper", "jobnest.agent.mcp_server", "jobnest.cli",
]


def test_only_the_two_launcher_scripts_remain_at_the_repo_root():
    assert sorted(path.name for path in ROOT.glob("*.py")) == ["main.py", "mcp_server.py"]


@pytest.mark.parametrize("name", REMOVED)
def test_the_old_top_level_module_is_gone(name):
    assert importlib.util.find_spec(name) is None


@pytest.mark.parametrize("name", PACKAGE_MODULES)
def test_every_package_module_imports(name):
    assert importlib.import_module(name)


def test_running_main_py_runs_the_cli(monkeypatch):
    real = importlib.import_module("jobnest.cli")
    calls = []
    monkeypatch.setattr(real, "main", lambda *args, **kwargs: calls.append(1))
    runpy.run_path(str(ROOT / "main.py"), run_name="__main__")
    assert calls == [1]


def test_running_mcp_server_py_starts_the_server(monkeypatch):
    real = importlib.import_module("jobnest.agent.mcp_server")
    monkeypatch.setattr(real, "main", lambda *args, **kwargs: 7)
    with pytest.raises(SystemExit) as stopped:
        runpy.run_path(str(ROOT / "mcp_server.py"), run_name="__main__")
    assert stopped.value.code == 7
