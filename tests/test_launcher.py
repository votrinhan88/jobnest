import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest

from jobnest import launcher
from jobnest.agent import mcp_setup


class FakeProcess:
    def __init__(self, pid=4242, exit_code=None, wait_result=0):
        self.pid = pid
        self._exit_code = exit_code
        self._wait_result = wait_result
        self.waited = False

    def poll(self):
        return self._exit_code

    def wait(self, timeout=None):
        self.waited = True
        return self._wait_result


@pytest.fixture
def env(tmp_path, monkeypatch):
    root = tmp_path / "repo"
    (root / "web").mkdir(parents=True)
    (root / "pyproject.toml").write_text("", encoding="utf-8")
    data = tmp_path / "data"
    monkeypatch.setenv("JOBNEST_ROOT", str(root))
    monkeypatch.setenv("JOBNEST_DATA_DIR", str(data))

    popen = Mock(return_value=FakeProcess())
    run = Mock(return_value=subprocess.CompletedProcess([], 0))
    browser = Mock(return_value=True)
    monkeypatch.setattr(launcher.subprocess, "Popen", popen)
    monkeypatch.setattr(launcher.subprocess, "run", run)
    monkeypatch.setattr(launcher.webbrowser, "open", browser)
    monkeypatch.setattr(launcher.shutil, "which", lambda name: f"/bin/{name}")
    monkeypatch.setattr(launcher, "_port_free", lambda port: True)
    monkeypatch.setattr(launcher, "_port_open", lambda port: True)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: False)
    monkeypatch.setattr(launcher, "_IS_WINDOWS", False)
    monkeypatch.setattr(launcher.time, "sleep", lambda seconds: None)
    return {"root": root, "data": data, "popen": popen, "run": run, "browser": browser}


def build(env):
    marker = env["root"] / "web" / ".next" / "BUILD_ID"
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text("id", encoding="utf-8")


def write_state(env, **overrides):
    state = {
        "pid": 999,
        "port": 3000,
        "mode": "prod",
        "url": "http://127.0.0.1:3000",
        "started_at": "2026-01-01T00:00:00+00:00",
    } | overrides
    env["data"].mkdir(parents=True, exist_ok=True)
    (env["data"] / ".server.json").write_text(json.dumps(state), encoding="utf-8")
    return state


def read_state(env):
    return json.loads((env["data"] / ".server.json").read_text(encoding="utf-8"))


def popen_command(env):
    return env["popen"].call_args.args[0]


def test_console_script_is_declared():
    import tomllib

    pyproject = tomllib.loads((Path(__file__).resolve().parent.parent / "pyproject.toml").read_text(encoding="utf-8"))
    assert pyproject["project"]["scripts"]["jobnest"] == "jobnest.launcher:main"


def test_paseo_json_declares_web_service():
    paseo = json.loads((Path(__file__).resolve().parent.parent / "paseo.json").read_text(encoding="utf-8"))
    web = paseo["scripts"]["web"]
    assert web["type"] == "service"
    assert isinstance(web["command"], str) and web["command"]
    assert isinstance(web["port"], int) and 1 <= web["port"] <= 65535


def test_data_dir_respects_override_and_defaults_to_repo(env, monkeypatch):
    assert launcher.data_dir() == env["data"]
    monkeypatch.delenv("JOBNEST_DATA_DIR")
    assert launcher.data_dir() == env["root"] / "data"


def test_relative_data_dir_is_resolved_created_and_passed_to_child(env, tmp_path, monkeypatch):
    build(env)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("JOBNEST_DATA_DIR", "rel-data")

    assert launcher.data_dir() == tmp_path / "rel-data"
    assert launcher.main(["open", "--no-browser"]) == 0
    assert (tmp_path / "rel-data").is_dir()
    assert env["popen"].call_args.kwargs["env"]["JOBNEST_DATA_DIR"] == str(tmp_path / "rel-data")


def test_no_arguments_open_production_and_build_once_when_missing(env):
    def fake_run(argv, **kwargs):
        if argv[1:] == ["build"]:
            build(env)
        return subprocess.CompletedProcess(argv, 0)

    env["run"].side_effect = fake_run
    popen = env["popen"]
    popen.return_value = FakeProcess(wait_result=0)

    assert launcher.main([]) == 0

    env["run"].assert_called_once_with(["/bin/pnpm", "build"], cwd=env["root"] / "web")
    assert popen_command(env) == ["/bin/pnpm", "start", "--port", "3000"]
    assert popen.call_args.kwargs["cwd"] == env["root"] / "web"
    env["browser"].assert_called_once_with("http://127.0.0.1:3000")


def test_production_skips_build_when_already_built(env):
    build(env)
    assert launcher.main(["open", "--no-browser"]) == 0
    env["run"].assert_not_called()
    env["browser"].assert_not_called()


def test_failed_build_stops_before_starting(env):
    env["run"].return_value = subprocess.CompletedProcess([], 7)
    assert launcher.main(["open"]) == 7
    env["popen"].assert_not_called()


def test_dev_mode_skips_build_and_runs_the_dev_server(env):
    assert launcher.main(["open", "--dev", "--no-browser"]) == 0
    env["run"].assert_not_called()
    assert popen_command(env) == ["/bin/pnpm", "dev", "--port", "3000"]


def test_options_without_a_subcommand_mean_open(env):
    build(env)
    assert launcher.main(["--no-browser", "--port", "3100"]) == 0
    assert popen_command(env)[-2:] == ["--port", "3100"]


def test_default_port_falls_forward_when_busy(env, monkeypatch):
    build(env)
    monkeypatch.setattr(launcher, "_port_free", lambda port: port >= 3002)
    assert launcher.main(["open", "--no-browser"]) == 0
    assert popen_command(env)[-1] == "3002"


def test_explicit_busy_port_is_an_error(env, capsys, monkeypatch):
    build(env)
    monkeypatch.setattr(launcher, "_port_free", lambda port: False)
    assert launcher.main(["open", "--port", "3000"]) == 1
    assert "3000" in capsys.readouterr().err
    env["popen"].assert_not_called()


def test_foreground_records_state_while_running_and_removes_it_after(env):
    build(env)
    seen = {}

    class Child(FakeProcess):
        def wait(self, timeout=None):
            seen["state"] = read_state(env)
            return 0

    env["popen"].return_value = Child(pid=777)
    assert launcher.main(["open", "--no-browser"]) == 0
    assert seen["state"]["pid"] == 777
    assert seen["state"]["port"] == 3000
    assert seen["state"]["mode"] == "prod"
    assert seen["state"]["url"] == "http://127.0.0.1:3000"
    assert seen["state"]["started_at"]
    assert not (env["data"] / ".server.json").exists()


def test_keyboard_interrupt_stops_the_child_and_cleans_state(env, monkeypatch):
    build(env)

    class Child(FakeProcess):
        def wait(self, timeout=None):
            raise KeyboardInterrupt

    env["popen"].return_value = Child(pid=777)
    killed = Mock()
    monkeypatch.setattr(launcher, "_terminate", killed)
    assert launcher.main(["open", "--no-browser"]) == 0
    killed.assert_called_once_with(777)
    assert not (env["data"] / ".server.json").exists()


def test_child_that_exits_before_ready_fails_fast(env, monkeypatch, capsys):
    build(env)
    monkeypatch.setattr(launcher, "_port_open", lambda port: False)
    env["popen"].return_value = FakeProcess(exit_code=1)
    assert launcher.main(["open", "--no-browser"]) == 1
    assert "exited" in capsys.readouterr().err
    assert not (env["data"] / ".server.json").exists()


def test_readiness_times_out(env, monkeypatch, capsys):
    build(env)
    monkeypatch.setattr(launcher, "_port_open", lambda port: False)
    clock = iter(range(0, 1000, 10))
    monkeypatch.setattr(launcher.time, "monotonic", lambda: next(clock))
    terminated = Mock()
    monkeypatch.setattr(launcher, "_terminate", terminated)
    assert launcher.main(["open", "--no-browser"]) == 1
    assert "ready" in capsys.readouterr().err
    terminated.assert_called_once_with(4242)


def test_live_instance_is_reused_without_spawning(env, monkeypatch, capsys):
    write_state(env)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    assert launcher.main(["open"]) == 0
    env["popen"].assert_not_called()
    env["run"].assert_not_called()
    env["browser"].assert_called_once_with("http://127.0.0.1:3000")
    assert "http://127.0.0.1:3000" in capsys.readouterr().out


def test_live_instance_in_another_mode_is_refused(env, monkeypatch, capsys):
    write_state(env, mode="dev")
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    assert launcher.main(["open", "--no-browser"]) == 1
    assert "jobnest stop" in capsys.readouterr().err
    env["popen"].assert_not_called()


def test_stale_state_is_removed_and_a_new_server_starts(env):
    build(env)
    write_state(env, pid=999)
    assert launcher.main(["open", "--no-browser"]) == 0
    env["popen"].assert_called_once()
    assert not (env["data"] / ".server.json").exists()


def test_state_with_dead_port_is_stale_even_if_pid_lives(env, monkeypatch):
    build(env)
    write_state(env)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    probes = iter([False])
    monkeypatch.setattr(launcher, "_port_open", lambda port: next(probes, True))
    assert launcher.main(["open", "--no-browser"]) == 0
    env["popen"].assert_called_once()


def test_corrupt_state_is_treated_as_stale(env):
    build(env)
    env["data"].mkdir(parents=True)
    (env["data"] / ".server.json").write_text("{nope", encoding="utf-8")
    assert launcher.main(["open", "--no-browser"]) == 0
    env["popen"].assert_called_once()


@pytest.mark.parametrize("bad_state", [
    {"pid": "not-an-int"},
    {"pid": None},
    {"pid": True},
    {"pid": 0},
    {"port": "bad"},
    {"port": 0},
    {"port": 70000},
    {"mode": None},
])
def test_invalid_state_fields_are_treated_as_stale(env, bad_state, capsys):
    write_state(env, **bad_state)
    assert launcher.main(["status"]) == 0
    assert "not running" in capsys.readouterr().out
    assert not (env["data"] / ".server.json").exists()


def test_background_detaches_logs_and_keeps_state(env, capsys, monkeypatch):
    build(env)
    env["popen"].return_value = FakeProcess(pid=555)
    assert launcher.main(["open", "--background", "--no-browser"]) == 0

    kwargs = env["popen"].call_args.kwargs
    assert kwargs["start_new_session"] is True
    assert kwargs["stdout"].name == str(env["data"] / ".server.log")
    assert kwargs["stderr"] is kwargs["stdout"]
    assert read_state(env)["pid"] == 555
    out = capsys.readouterr().out
    assert "http://127.0.0.1:3000" in out
    assert ".server.log" in out
    env["browser"].assert_not_called()


def test_background_on_windows_uses_detached_process_flags(env, monkeypatch):
    build(env)
    monkeypatch.setattr(launcher, "_IS_WINDOWS", True)
    assert launcher.main(["-d", "--no-browser"]) == 0
    kwargs = env["popen"].call_args.kwargs
    assert kwargs["creationflags"] == 0x00000200 | 0x00000008
    assert "start_new_session" not in kwargs


def test_background_opens_the_browser(env):
    build(env)
    assert launcher.main(["open", "-d"]) == 0
    env["browser"].assert_called_once_with("http://127.0.0.1:3000")


def test_background_startup_failure_cleans_state_closes_log_and_points_to_log(env, monkeypatch, capsys):
    build(env)
    monkeypatch.setattr(launcher, "_port_open", lambda port: False)
    env["popen"].return_value = FakeProcess(exit_code=1)

    assert launcher.main(["open", "--background", "--no-browser"]) == 1
    assert not (env["data"] / ".server.json").exists()
    assert env["popen"].call_args.kwargs["stdout"].closed
    err = capsys.readouterr().err
    assert "exited" in err
    assert ".server.log" in err


def test_status_reports_a_running_server(env, monkeypatch, capsys):
    write_state(env, pid=321, mode="dev")
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    assert launcher.main(["status"]) == 0
    out = capsys.readouterr().out
    assert "http://127.0.0.1:3000" in out
    assert "321" in out
    assert "dev" in out
    assert ".server.log" in out


def test_status_cleans_stale_state(env, capsys):
    write_state(env)
    assert launcher.main(["status"]) == 0
    assert "not running" in capsys.readouterr().out
    assert not (env["data"] / ".server.json").exists()


def test_status_without_state_says_not_running(env, capsys):
    assert launcher.main(["status"]) == 0
    assert "not running" in capsys.readouterr().out


def test_stop_on_windows_kills_the_whole_tree(env, monkeypatch):
    write_state(env, pid=321)
    monkeypatch.setattr(launcher, "_IS_WINDOWS", True)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    assert launcher.main(["stop"]) == 0
    env["run"].assert_called_once()
    assert env["run"].call_args.args[0] == ["taskkill", "/PID", "321", "/T", "/F"]
    assert not (env["data"] / ".server.json").exists()


def test_stop_on_posix_terminates_the_process_group(env, monkeypatch):
    write_state(env, pid=321)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    calls = []
    monkeypatch.setattr(launcher.os, "getpgid", lambda pid: pid, raising=False)
    monkeypatch.setattr(launcher.os, "killpg", lambda pgid, sig: calls.append(("killpg", pgid, sig)), raising=False)
    monkeypatch.setattr(launcher.os, "kill", lambda pid, sig: calls.append(("kill", pid, sig)))
    assert launcher.main(["stop"]) == 0
    assert calls == [("killpg", 321, launcher.signal.SIGTERM)]
    assert not (env["data"] / ".server.json").exists()


def test_stop_on_posix_does_not_kill_a_shared_process_group(env, monkeypatch):
    write_state(env, pid=321)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    calls = []
    monkeypatch.setattr(launcher.os, "getpgid", lambda pid: 1, raising=False)
    monkeypatch.setattr(launcher.os, "killpg", lambda pgid, sig: calls.append("killpg"), raising=False)
    monkeypatch.setattr(launcher.os, "kill", lambda pid, sig: calls.append(("kill", pid)))
    assert launcher.main(["stop"]) == 0
    assert calls == [("kill", 321)]


def test_stop_when_nothing_is_running_is_fine(env, capsys):
    assert launcher.main(["stop"]) == 0
    env["run"].assert_not_called()
    assert "not running" in capsys.readouterr().out


def test_stop_with_stale_state_only_removes_it(env):
    write_state(env)
    assert launcher.main(["stop"]) == 0
    env["run"].assert_not_called()
    assert not (env["data"] / ".server.json").exists()


def test_stop_ignores_oserror_from_terminate_and_cleans_state(env, monkeypatch):
    write_state(env, pid=321)
    monkeypatch.setattr(launcher, "_pid_alive", lambda pid: True)
    monkeypatch.setattr(launcher.os, "getpgid", lambda pid: pid, raising=False)
    monkeypatch.setattr(launcher.os, "killpg", Mock(side_effect=ProcessLookupError), raising=False)

    assert launcher.main(["stop"]) == 0
    assert not (env["data"] / ".server.json").exists()

    write_state(env, pid=321)
    monkeypatch.setattr(launcher, "_IS_WINDOWS", True)
    env["run"].side_effect = OSError("taskkill unavailable")
    assert launcher.main(["stop"]) == 0
    assert not (env["data"] / ".server.json").exists()


@pytest.mark.parametrize("argv", [
    ["unknown-command"],
    ["--unknown-flag"],
    ["open", "--port", "abc"],
    ["open", "--port", "0"],
    ["open", "--port", "-1"],
    ["open", "--port", "70000"],
])
def test_invalid_cli_arguments_exit_with_usage_error(env, argv):
    with pytest.raises(SystemExit) as exit_info:
        launcher.main(argv)
    assert exit_info.value.code == 2
    env["popen"].assert_not_called()


@pytest.fixture
def registration(monkeypatch):
    register = Mock(return_value=0)
    monkeypatch.setattr(launcher.mcp_setup, "register_clients", register)
    return register


def test_setup_installs_builds_and_registers(env, registration):
    assert launcher.main(["setup"]) == 0
    web = env["root"] / "web"
    assert [call.args[0] for call in env["run"].call_args_list] == [
        ["/bin/pnpm", "install"],
        ["/bin/pnpm", "build"],
        ["/bin/pnpm", "mcp:build"],
    ]
    assert all(call.kwargs["cwd"] == web for call in env["run"].call_args_list)
    registration.assert_called_once_with(env["root"])


def test_setup_no_mcp_skips_registration(env, registration):
    assert launcher.main(["setup", "--no-mcp"]) == 0
    registration.assert_not_called()


def test_setup_demo_seeds_after_the_build(env, registration):
    assert launcher.main(["setup", "--demo", "--no-mcp"]) == 0
    last = env["run"].call_args_list[-1]
    assert last.args[0] == [sys.executable, str(env["root"] / "scripts" / "seed_demo.py"), "."]
    assert last.kwargs["cwd"] == env["root"]


@pytest.mark.parametrize("missing", ["node", "pnpm"])
def test_setup_names_the_missing_tool(env, registration, monkeypatch, capsys, missing):
    monkeypatch.setattr(launcher.shutil, "which", lambda name: None if name == missing else f"/bin/{name}")
    assert launcher.main(["setup"]) == 1
    assert missing in capsys.readouterr().err
    env["run"].assert_not_called()


def test_setup_stops_at_the_first_failing_step(env, registration):
    env["run"].side_effect = [subprocess.CompletedProcess([], 0), subprocess.CompletedProcess([], 5)]
    assert launcher.main(["setup"]) == 5
    assert env["run"].call_count == 2
    registration.assert_not_called()


def test_scrape_passes_arguments_through_to_main_py(env):
    env["run"].return_value = subprocess.CompletedProcess([], 4)
    assert launcher.main(["scrape", "--job", "data", "--help"]) == 4
    env["run"].assert_called_once_with(
        [sys.executable, str(env["root"] / "main.py"), "--job", "data", "--help"], cwd=env["root"]
    )


def test_query_passes_arguments_through_to_the_query_module(env):
    assert launcher.main(["query", "--json", "--status", "new"]) == 0
    env["run"].assert_called_once_with(
        [sys.executable, "-m", "jobnest.jobs.query", "--json", "--status", "new"], cwd=env["root"]
    )


def test_help_does_not_run_anything(env, capsys):
    with pytest.raises(SystemExit) as exit_info:
        launcher.main(["--help"])
    assert exit_info.value.code == 0
    assert "setup" in capsys.readouterr().out
    env["run"].assert_not_called()


def test_register_clients_runs_installed_clients_and_handles_duplicates(tmp_path, capsys):
    (tmp_path / ".git" / "info").mkdir(parents=True)
    present = {"claude": "/bin/claude", "pi": "/bin/pi"}
    duplicate = subprocess.CompletedProcess([], 1, "", mcp_setup.CLAUDE_DUPLICATE_MESSAGE + "\n")
    success = subprocess.CompletedProcess([], 0, "", "")
    run = Mock(side_effect=[duplicate, success])

    assert mcp_setup.register_clients(tmp_path, which=present.get, run=run) == 0

    bundle = str(tmp_path / "web" / "dist" / "jobnest-mcp.mjs")
    assert [call.args[0] for call in run.call_args_list] == [
        ["/bin/claude", "mcp", "add", "--scope", "local", "jobnest", "--", "node", bundle],
        ["/bin/pi", "mcp", "add", "-l", "jobnest", "--", "node", bundle],
    ]
    assert ".pi/mcp.json" in (tmp_path / ".git" / "info" / "exclude").read_text(encoding="utf-8")
    assert "already has" in capsys.readouterr().out


def test_register_clients_writes_codex_config_and_reports_when_none_found(tmp_path, capsys):
    run = Mock()
    assert mcp_setup.register_clients(tmp_path, which={}.get, run=run) == 0
    run.assert_not_called()
    assert "No supported MCP clients" in capsys.readouterr().out

    assert mcp_setup.register_clients(tmp_path, which={"codex": "/bin/codex"}.get, run=run) == 0
    assert "[mcp_servers.jobnest]" in (tmp_path / ".codex" / "config.toml").read_text(encoding="utf-8")


def test_register_clients_returns_the_failure_code(tmp_path, capsys):
    run = Mock(return_value=subprocess.CompletedProcess([], 1, "", "Could not write config\n"))
    assert mcp_setup.register_clients(tmp_path, which={"claude": "/bin/claude"}.get, run=run) == 1
    assert "Could not write config" in capsys.readouterr().err
