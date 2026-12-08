import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import webbrowser
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jobnest.agent import mcp_setup
from jobnest.paths import repo_root
from jobnest.storage.atomic_write import write_json

HOST = "127.0.0.1"
DEFAULT_PORT = 3000
PORT_SCAN_LIMIT = 100
READY_TIMEOUT_SECONDS = 30.0
STATE_KEYS = {"pid", "port", "mode", "url", "started_at"}

_IS_WINDOWS = os.name == "nt"
_CREATE_NEW_PROCESS_GROUP = 0x00000200
_DETACHED_PROCESS = 0x00000008
_PASSTHROUGH = {"scrape", "query"}


def data_dir() -> Path:
    override = os.environ.get("JOBNEST_DATA_DIR")
    return Path(os.path.abspath(override)) if override else repo_root() / "data"


def _state_path() -> Path:
    return data_dir() / ".server.json"


def _log_path() -> Path:
    return data_dir() / ".server.log"


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _read_state() -> dict[str, Any] | None:
    try:
        state = json.loads(_state_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(state, dict) or not (STATE_KEYS <= state.keys()):
        return None
    if not _is_int(state["pid"]) or state["pid"] <= 0:
        return None
    if not _is_int(state["port"]) or not (1 <= state["port"] <= 65535):
        return None
    if not isinstance(state["mode"], str) or not isinstance(state["url"], str):
        return None
    return state


def _remove_state() -> None:
    _state_path().unlink(missing_ok=True)


def _port_open(port: int) -> bool:
    try:
        with socket.create_connection((HOST, port), timeout=0.5):
            return True
    except OSError:
        return False


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind((HOST, port))
        except OSError:
            return False
    return True


def _pid_alive(pid: int) -> bool:
    if _IS_WINDOWS:
        import ctypes

        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined,unused-ignore]
        handle = kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            return bool(kernel32.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == 259
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _terminate(pid: int) -> None:
    if _IS_WINDOWS:
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
        except OSError:
            pass
        return
    try:
        # Only a session leader owns its group; killing a shared group would take the user's shell with it.
        if getattr(os, "getpgid")(pid) == pid:
            getattr(os, "killpg")(pid, signal.SIGTERM)
        else:
            os.kill(pid, signal.SIGTERM)
    except OSError:
        pass


def _live_state() -> dict[str, Any] | None:
    state = _read_state()
    if state is None:
        _remove_state()
        return None
    if _pid_alive(int(state["pid"])) and _port_open(int(state["port"])):
        return state
    _remove_state()
    return None


def _pick_port(requested: int | None) -> int | None:
    if requested is not None:
        return requested if _port_free(requested) else None
    for port in range(DEFAULT_PORT, DEFAULT_PORT + PORT_SCAN_LIMIT):
        if _port_free(port):
            return port
    return None


def _await_ready(child: Any, port: int) -> str | None:
    deadline = time.monotonic() + READY_TIMEOUT_SECONDS
    while True:
        code = child.poll()
        if code is not None:
            return f"server exited before it was ready (code {code})"
        if _port_open(port):
            return None
        if time.monotonic() >= deadline:
            return f"server was not ready within {READY_TIMEOUT_SECONDS:.0f}s"
        time.sleep(0.25)


def _open_server(args: argparse.Namespace) -> int:
    root = repo_root()
    web = root / "web"
    mode = "dev" if args.dev else "prod"

    live = _live_state()
    if live is not None:
        if live["mode"] != mode:
            print(
                f"JobNest is already running in {live['mode']} mode at {live['url']}; run `jobnest stop` first.",
                file=sys.stderr,
            )
            return 1
        print(live["url"])
        if not args.no_browser:
            webbrowser.open(live["url"])
        return 0

    pnpm = shutil.which("pnpm")
    if not pnpm:
        print("pnpm was not found on PATH; install it and run `jobnest setup`.", file=sys.stderr)
        return 1

    port = _pick_port(args.port)
    if port is None:
        reason = f"port {args.port} is already in use" if args.port is not None else "no free port found"
        print(f"Cannot start JobNest: {reason}.", file=sys.stderr)
        return 1

    if mode == "prod" and not (web / ".next" / "BUILD_ID").is_file():
        print("Building the web app (first run)...", flush=True)
        built = subprocess.run([pnpm, "build"], cwd=web)
        if built.returncode != 0:
            return built.returncode

    command = [pnpm, "dev" if args.dev else "start", "--port", str(port)]
    url = f"http://{HOST}:{port}"
    resolved_data = data_dir()
    resolved_data.mkdir(parents=True, exist_ok=True)
    options: dict[str, Any] = {"cwd": web}
    if os.environ.get("JOBNEST_DATA_DIR"):
        options["env"] = {**os.environ, "JOBNEST_DATA_DIR": str(resolved_data)}
    if args.background:
        if _IS_WINDOWS:
            options["creationflags"] = _CREATE_NEW_PROCESS_GROUP | _DETACHED_PROCESS
        else:
            options["start_new_session"] = True
        with _log_path().open("ab") as log:
            child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=log, stderr=log, **options)
    else:
        child = subprocess.Popen(command, **options)

    write_json(
        _state_path(),
        {"pid": child.pid, "port": port, "mode": mode, "url": url, "started_at": datetime.now(UTC).isoformat()},
    )
    keep_state = False
    try:
        problem = _await_ready(child, port)
        if problem:
            if child.poll() is None:
                _terminate(child.pid)
            message = f"{problem}; see {_log_path()}" if args.background else problem
            print(message, file=sys.stderr)
            return 1
        print(url, flush=True)
        if args.background:
            print(f"log: {_log_path()}")
        if not args.no_browser:
            webbrowser.open(url)
        if args.background:
            keep_state = True
            return 0
        return int(child.wait())
    except KeyboardInterrupt:
        _terminate(child.pid)
        return 0
    finally:
        if not keep_state:
            _remove_state()


def _status(_: argparse.Namespace) -> int:
    state = _live_state()
    if state is None:
        print("not running")
        return 0
    print(f"running: {state['url']} (pid {state['pid']}, mode {state['mode']}, log {_log_path()})")
    return 0


def _stop(_: argparse.Namespace) -> int:
    state = _live_state()
    if state is None:
        print("not running")
        return 0
    try:
        _terminate(int(state["pid"]))
    finally:
        _remove_state()
    print("stopped")
    return 0


def _setup(args: argparse.Namespace) -> int:
    root = repo_root()
    tools: dict[str, str] = {}
    for tool in ("node", "pnpm"):
        found = shutil.which(tool)
        if not found:
            print(f"{tool} was not found on PATH; install it and rerun `jobnest setup`.", file=sys.stderr)
            return 1
        tools[tool] = found

    pnpm = tools["pnpm"]
    for step in (["install"], ["build"], ["mcp:build"]):
        result = subprocess.run([pnpm, *step], cwd=root / "web")
        if result.returncode != 0:
            return result.returncode

    if not args.no_mcp:
        code = mcp_setup.register_clients(root)
        if code != 0:
            return code

    if args.demo:
        seeded = subprocess.run([sys.executable, str(root / "scripts" / "seed_demo.py"), "."], cwd=root)
        return seeded.returncode
    return 0


def _parse_port(value: str) -> int:
    try:
        port = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid port: {value}") from exc
    if not (1 <= port <= 65535):
        raise argparse.ArgumentTypeError(f"port must be between 1 and 65535: {value}")
    return port


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="jobnest", description="Launch and manage the JobNest workspace.")
    commands = parser.add_subparsers(dest="command", metavar="command")

    open_cmd = commands.add_parser("open", help="start the web app (default) and open it in the browser")
    open_cmd.add_argument("--dev", action="store_true", help="run the development server")
    open_cmd.add_argument("--port", type=_parse_port, help="port to listen on")
    open_cmd.add_argument("--no-browser", action="store_true", help="do not open the browser")
    open_cmd.add_argument("--background", "-d", action="store_true", help="detach and return")
    open_cmd.set_defaults(handler=_open_server)

    commands.add_parser("status", help="show whether the web app is running").set_defaults(handler=_status)
    commands.add_parser("stop", help="stop the background web app").set_defaults(handler=_stop)

    setup_cmd = commands.add_parser("setup", help="install, build and register MCP clients")
    setup_cmd.add_argument("--demo", action="store_true", help="seed demo data")
    setup_cmd.add_argument("--no-mcp", action="store_true", help="skip MCP client registration")
    setup_cmd.set_defaults(handler=_setup)

    commands.add_parser("scrape", help="run a scrape (arguments pass through to main.py)")
    commands.add_parser("query", help="query saved jobs (arguments pass through)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)

    if args and args[0] in _PASSTHROUGH:
        root = repo_root()
        if args[0] == "scrape":
            command = [sys.executable, str(root / "main.py"), *args[1:]]
        else:
            command = [sys.executable, "-m", "jobnest.jobs.query", *args[1:]]
        return subprocess.run(command, cwd=root).returncode

    if not args or (args[0].startswith("-") and args[0] not in ("-h", "--help")):
        args = ["open", *args]

    parsed = _build_parser().parse_args(args)
    return int(parsed.handler(parsed))


if __name__ == "__main__":
    raise SystemExit(main())
