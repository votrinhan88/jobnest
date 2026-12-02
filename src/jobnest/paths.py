import os
from pathlib import Path


def repo_root() -> Path:
    override = os.environ.get("JOBNEST_ROOT")
    if override:
        return Path(override).resolve()
    for candidate in [Path(__file__).resolve().parent, *Path(__file__).resolve().parents]:
        if (candidate / "pyproject.toml").is_file():
            return candidate
    raise RuntimeError("No pyproject.toml found above paths.py; set JOBNEST_ROOT.")


def data_dir() -> Path:
    return repo_root() / "data"


def schema_path() -> Path:
    return repo_root() / "schema" / "jobs.json"
