import ast
import builtins
import runpy
from functools import cache
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "jobnest"

ALLOWED = {
    "storage": {"jobnest.storage", "jobnest.paths"},
    "jobs": {"jobnest.jobs", "jobnest.storage", "jobnest.paths"},
    "scrape": {"jobnest.scrape", "jobnest.jobs", "jobnest.storage", "jobnest.paths"},
    "agent": {"jobnest.agent", "jobnest.jobs", "jobnest.paths"},
}


@cache
def imported_modules(path: Path) -> frozenset[str]:
    modules = set()
    for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            if node.module == "jobnest":
                modules.update(f"jobnest.{alias.name}" for alias in node.names)
            else:
                modules.add(node.module)
    return frozenset(name for name in modules if name.split(".")[0] == "jobnest")


def permitted(module: str, allowed: set[str]) -> bool:
    return any(module == prefix or module.startswith(prefix + ".") for prefix in allowed)


CASES = [(layer, path) for layer in ALLOWED for path in sorted((SRC / layer).rglob("*.py"))]


@pytest.mark.parametrize("layer,path", CASES, ids=lambda value: value.name if isinstance(value, Path) else value)
def test_a_layer_only_imports_the_layers_below_it(layer, path):
    offenders = sorted(m for m in imported_modules(path) if not permitted(m, ALLOWED[layer]))
    assert offenders == [], f"{path.relative_to(SRC)} imports {offenders}"


def test_nothing_in_the_package_imports_the_cli():
    offenders = [str(p.relative_to(SRC)) for p in SRC.rglob("*.py") if "jobnest.cli" in imported_modules(p)]
    assert offenders == []

@pytest.mark.parametrize(("paths", "dependency"), [
    (["scrape/job_scraper.py", "scrape/linkedin_gate.py", "scrape/descriptions.py",
      "jobs/facets.py"], "jobspy"),
    (["scrape/geocoder.py"], "geopy"),
])
def test_import_defers_scraping_dependencies(monkeypatch, paths, dependency):
    original_import = builtins.__import__

    def guarded_import(name, *args, **kwargs):
        assert name.split(".")[0] != dependency, f"Imported {name} during module initialization"
        return original_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", guarded_import)
    for path in paths:
        runpy.run_path(str(SRC / path))
