import subprocess
import sys
import tomllib
from pathlib import Path
from unittest.mock import Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import dev  # noqa: E402


@pytest.fixture(autouse=True)
def mock_external_commands(monkeypatch):
    which = Mock(return_value=None)
    run = Mock(side_effect=AssertionError("unexpected subprocess"))
    monkeypatch.setattr(dev.shutil, "which", which)
    monkeypatch.setattr(subprocess, "run", run)
    return which, run


def test_the_basic_commands_exist():
    for name in [
        "test",
        "lint",
        "mcp-build",
        "web-test",
        "web-types",
        "web-lint",
        "web-build",
        "screenshots",
        "check",
        "dev",
    ]:
        assert dev.plan(name)


def test_screenshots_runs_web_screenshots_script():
    assert dev.plan("screenshots") == [("web", ["pnpm", "screenshots"])]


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
    assert {"check", "test", "dev", "mcp-setup", "screenshots"} <= set(printed)


def test_mcp_setup_plans_build_and_installed_clients_in_order(mock_external_commands):
    which, _ = mock_external_commands
    which.side_effect = lambda name: name
    bundle = str(dev.REPO_ROOT / "web" / "dist" / "jobnest-mcp.mjs")

    assert dev.plan("mcp-setup") == [
        ("web", ["pnpm", "mcp:build"]),
        (".", ["agy", "mcp", "add", "jobnest", "node", bundle]),
        (".", ["claude", "mcp", "add", "--scope", "local", "jobnest", "--", "node", bundle]),
        (".", ["pi", "mcp", "add", "-l", "jobnest", "--", "node", bundle]),
    ]
    assert [call.args[0] for call in which.call_args_list] == ["agy", "claude", "pi"]


def test_mcp_setup_without_clients_still_builds(mock_external_commands, capsys):
    _, run = mock_external_commands
    run.side_effect = None
    run.return_value = subprocess.CompletedProcess([], 0)

    assert dev.main(["mcp-setup"]) == 0
    run.assert_called_once_with(["pnpm", "mcp:build"], cwd=dev.REPO_ROOT / "web")
    assert "agy, claude, codex, pi" in capsys.readouterr().out


def test_mcp_setup_dry_run_prints_only_installed_clients(tmp_path, monkeypatch, mock_external_commands, capsys):
    monkeypatch.setattr(dev, "REPO_ROOT", tmp_path)
    which, run = mock_external_commands
    which.side_effect = {"codex": "codex", "pi": "pi"}.get
    bundle = tmp_path / "web" / "dist" / "jobnest-mcp.mjs"

    assert dev.main(["mcp-setup", "--dry-run"]) == 0
    assert capsys.readouterr().out.splitlines() == [
        "[web] pnpm mcp:build",
        f"[.] pi mcp add -l jobnest -- node {bundle}",
        "[.] write .codex/config.toml",
    ]
    run.assert_not_called()
    assert not (tmp_path / ".codex" / "config.toml").exists()


def test_mcp_setup_scopes_codex_and_pi_locally_and_excludes_in_git(tmp_path, monkeypatch, mock_external_commands):
    (tmp_path / ".git" / "info").mkdir(parents=True)
    (tmp_path / ".codex").mkdir()
    (tmp_path / ".codex" / "config.toml").write_text('model = "gpt-6.2-sol"\n', encoding="utf-8")
    monkeypatch.setattr(dev, "REPO_ROOT", tmp_path)
    which, run = mock_external_commands
    which.side_effect = {"codex": "codex", "pi": "pi"}.get
    run.side_effect = None
    run.return_value = subprocess.CompletedProcess([], 0)

    assert dev.main(["mcp-setup"]) == 0
    assert dev.main(["mcp-setup"]) == 0

    codex_cfg = (tmp_path / ".codex" / "config.toml").read_text(encoding="utf-8")
    parsed = tomllib.loads(codex_cfg)
    assert parsed["model"] == "gpt-6.2-sol"
    assert parsed["mcp_servers"]["jobnest"] == {
        "command": "node",
        "args": [str(tmp_path / "web" / "dist" / "jobnest-mcp.mjs")],
    }
    assert codex_cfg.count("[mcp_servers.jobnest]") == 1

    exclude = (tmp_path / ".git" / "info" / "exclude").read_text(encoding="utf-8").splitlines()
    assert exclude.count(".codex/config.toml") == 1
    assert exclude.count(".pi/mcp.json") == 1


def test_mcp_setup_codex_rerun_preserves_surrounding_sections_and_windows_backslashes(
    tmp_path, monkeypatch, mock_external_commands
):
    (tmp_path / ".git" / "info").mkdir(parents=True)
    (tmp_path / ".codex").mkdir()
    (tmp_path / ".codex" / "config.toml").write_text(
        'model = "gpt-6.2-sol"\n\n'
        '[mcp_servers.jobnest]\ncommand = "node"\nargs = ["old"]\n\n'
        '[mcp_servers.other]\ncommand = "npx"\nargs = ["-y", "other"]\n',
        encoding="utf-8",
    )
    monkeypatch.setattr(dev, "REPO_ROOT", tmp_path)
    which, run = mock_external_commands
    which.side_effect = {"codex": "codex"}.get
    run.side_effect = None
    run.return_value = subprocess.CompletedProcess([], 0)

    bundle = r"C:\Users\votri\DeskBox\web\dist\jobnest-mcp.mjs"
    dev._write_codex_local_mcp(bundle)
    dev._write_codex_local_mcp(bundle)

    parsed = tomllib.loads((tmp_path / ".codex" / "config.toml").read_text(encoding="utf-8"))
    assert parsed["model"] == "gpt-6.2-sol"
    assert parsed["mcp_servers"]["jobnest"] == {"command": "node", "args": [bundle]}
    assert parsed["mcp_servers"]["other"] == {"command": "npx", "args": ["-y", "other"]}


def test_mcp_setup_git_exclude_works_in_worktree_and_ignores_empty_git_file(tmp_path, monkeypatch):
    common_git = tmp_path / "main-repo" / ".git"
    wt_git = common_git / "worktrees" / "wt1"
    wt_git.mkdir(parents=True)
    (wt_git / "commondir").write_text("../..\n", encoding="utf-8")

    wt_root = tmp_path / "wt1"
    wt_root.mkdir()
    (wt_root / ".git").write_text(f"gitdir: {wt_git}\n", encoding="utf-8")

    monkeypatch.setattr(dev, "REPO_ROOT", wt_root)
    dev._ensure_git_exclude(".codex/config.toml")
    dev._ensure_git_exclude(".codex/config.toml")

    exclude = (common_git / "info" / "exclude").read_text(encoding="utf-8").splitlines()
    assert exclude == [".codex/config.toml"]

    empty_root = tmp_path / "empty"
    empty_root.mkdir()
    (empty_root / ".git").write_text("", encoding="utf-8")
    monkeypatch.setattr(dev, "REPO_ROOT", empty_root)
    dev._ensure_git_exclude(".codex/config.toml")


def test_mcp_setup_can_reregister_claude_and_pi(tmp_path, monkeypatch, mock_external_commands):
    (tmp_path / ".git" / "info").mkdir(parents=True)
    monkeypatch.setattr(dev, "REPO_ROOT", tmp_path)
    which, run = mock_external_commands
    which.side_effect = {"claude": "claude", "pi": "pi"}.get
    success = subprocess.CompletedProcess([], 0, "", "")
    duplicate = subprocess.CompletedProcess([], 1, "", "MCP server jobnest already exists in local config\n")
    run.side_effect = [success, success, success, success, duplicate, success]

    assert dev.main(["mcp-setup"]) == 0
    assert dev.main(["mcp-setup"]) == 0
    assert [call.args[0][0] for call in run.call_args_list] == ["pnpm", "claude", "pi"] * 2


def test_mcp_setup_reports_other_claude_failures(mock_external_commands, capsys):
    which, run = mock_external_commands
    which.side_effect = {"claude": "claude", "codex": "codex"}.get
    run.side_effect = [
        subprocess.CompletedProcess([], 0),
        subprocess.CompletedProcess([], 1, "", "Could not write config\n"),
    ]

    assert dev.main(["mcp-setup"]) == 1
    assert "Could not write config" in capsys.readouterr().err
    assert run.call_count == 2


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
