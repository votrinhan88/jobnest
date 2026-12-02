import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import dev  # noqa: E402


def test_the_basic_commands_exist():
    for name in [
        "test",
        "lint",
        "mcp-build",
        "web-test",
        "web-types",
        "web-lint",
        "web-build",
        "check",
        "dev",
    ]:
        assert dev.plan(name)


def test_lint_runs_mypy_after_ruff():
    assert dev.plan("lint") == [
        (".", ["uv", "run", "ruff", "check", "."]),
        (".", ["uv", "run", "python", "-m", "mypy"]),
    ]


def test_check_runs_every_gate_in_order():
    gates = ["lint", "test", "web-types", "web-lint", "mcp-build", "web-test", "web-build"]
    assert dev.plan("check") == [step for gate in gates for step in dev.plan(gate)]


def test_every_step_names_its_folder_and_command():
    for name in ["test", "check", "dev"]:
        for cwd, argv in dev.plan(name):
            assert cwd in {".", "web"}
            assert argv and all(isinstance(part, str) for part in argv)


def test_unknown_command_is_rejected_without_running_anything(monkeypatch, capsys):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("must not run"))
    assert dev.main(["nope"]) == 2
    assert "nope" in capsys.readouterr().err


def test_list_prints_the_command_names(capsys):
    assert dev.main(["--list"]) == 0
    printed = capsys.readouterr().out.split()
    assert {"check", "test", "dev"} <= set(printed)


def test_dry_run_prints_the_steps_and_runs_nothing(monkeypatch, capsys):
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: pytest.fail("must not run"))
    assert dev.main(["check", "--dry-run"]) == 0
    assert "pnpm" in capsys.readouterr().out


def test_a_failing_step_stops_the_run_and_returns_its_code(monkeypatch):
    calls = []

    def fake_run(argv, cwd=None, **kwargs):
        calls.append(argv)
        return subprocess.CompletedProcess(argv, 3)

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert dev.main(["check"]) == 3
    assert len(calls) == 1


def test_quick_skips_the_build_and_runs_only_affected_web_tests():
    assert dev.plan("quick") == [
        (".", ["uv", "run", "ruff", "check", "."]),
        (".", ["uv", "run", "python", "-m", "pytest", "-x", "-q"]),
        ("web", ["pnpm", "exec", "tsc", "--noEmit"]),
        ("web", ["pnpm", "test:quick"]),
    ]

@pytest.mark.parametrize("local", [True, False])
def test_python_tools_use_local_environment_when_present(tmp_path, monkeypatch, local):
    python = tmp_path / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    if local:
        python.parent.mkdir(parents=True)
        python.touch()
    monkeypatch.setattr(dev, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(dev.shutil, "which", lambda name: None)
    calls = []

    def run(argv, *, cwd):
        calls.append(argv)
        return subprocess.CompletedProcess(argv, 0)

    monkeypatch.setattr(subprocess, "run", run)
    assert dev.main(["lint"]) == 0
    assert dev.main(["test"]) == 0
    assert calls == ([
        [str(python), "-m", "ruff", "check", "."],
        [str(python), "-m", "mypy"],
        [str(python), "-m", "pytest"],
    ] if local else [
        ["uv", "run", "ruff", "check", "."],
        ["uv", "run", "python", "-m", "mypy"],
        ["uv", "run", "python", "-m", "pytest"],
    ])


def test_each_step_and_the_total_report_their_duration(monkeypatch, capsys):
    ticks = iter([0.0, 0.0, 2.0, 2.0, 5.5, 5.5])
    monkeypatch.setattr(dev.time, "perf_counter", lambda: next(ticks))
    monkeypatch.setattr(subprocess, "run", lambda argv, cwd=None, **k: subprocess.CompletedProcess(argv, 0))
    assert dev.main(["lint"]) == 0
    out = capsys.readouterr().out
    assert "2.0s" in out and "3.5s" in out
    assert "total 5.5s" in out
