from pathlib import Path

import pytest

from jobnest import paths


def test_repo_root_is_the_folder_with_pyproject():
    assert (paths.repo_root() / "pyproject.toml").is_file()


def test_env_override_moves_root_data_and_schema(tmp_path, monkeypatch):
    monkeypatch.setenv("JOBNEST_ROOT", str(tmp_path))
    assert paths.repo_root() == tmp_path
    assert paths.data_dir() == tmp_path / "data"
    assert paths.schema_path() == tmp_path / "schema" / "jobs.json"


def test_schema_and_geocache_defaults_come_from_paths():
    from jobnest.scrape import geocoder
    from jobnest.jobs import schema as jobs_schema

    assert Path(jobs_schema.SCHEMA_PATH) == paths.schema_path()
    assert Path(geocoder._DEFAULT_DATA_DIR) == paths.data_dir()


@pytest.mark.parametrize("name", ["repo_root", "data_dir", "schema_path"])
def test_paths_are_absolute(name):
    assert getattr(paths, name)().is_absolute()
