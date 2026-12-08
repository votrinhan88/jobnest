import shutil
import subprocess
import sys
import time
from pathlib import Path

from jobnest.agent import mcp_setup
from jobnest.agent.mcp_setup import MCP_ADD_ARGS, SUPPORTED_MCP_CLIENTS

REPO_ROOT = Path(__file__).resolve().parent.parent

COMMANDS: dict[str, list[tuple[str, list[str]]]] = {
    "test": [(".", ["uv", "run", "python", "-m", "pytest"])],
    "lint": [
        (".", ["uv", "run", "ruff", "check", "."]),
        (".", ["uv", "run", "python", "-m", "mypy"]),
    ],
    "mcp-build": [("web", ["pnpm", "mcp:build"])],
    "mcp-setup": [],
    "web-test": [("web", ["pnpm", "test"])],
    "web-types": [("web", ["pnpm", "exec", "tsc", "--noEmit"])],
    "web-lint": [("web", ["pnpm", "lint"])],
    "web-build": [("web", ["pnpm", "build"])],
    "screenshots": [("web", ["pnpm", "screenshots"])],
    "dev": [("web", ["pnpm", "dev"])],
}

CHECK_GATES = ["lint", "test", "web-types", "web-lint", "mcp-build", "web-test", "web-build"]
COMMANDS["quick"] = [
    (".", ["uv", "run", "ruff", "check", "."]),
    (".", ["uv", "run", "python", "-m", "pytest", "-x", "-q"]),
    ("web", ["pnpm", "exec", "tsc", "--noEmit"]),
    ("web", ["pnpm", "test:quick"]),
]
COMMANDS["check"] = [step for gate in CHECK_GATES for step in COMMANDS[gate]]

def _git_exclude_path() -> Path | None:
    return mcp_setup.git_exclude_path(REPO_ROOT)


def _ensure_git_exclude(pattern: str) -> None:
    mcp_setup.ensure_git_exclude(REPO_ROOT, pattern)


def _write_codex_local_mcp(bundle: str) -> None:
    mcp_setup.write_codex_local_mcp(REPO_ROOT, bundle)


def plan(name: str) -> list[tuple[str, list[str]]]:
    if name == "mcp-setup":
        bundle = mcp_setup.bundle_path(REPO_ROOT)
        return [
            *COMMANDS["mcp-build"],
            *[
                (".", [client, "mcp", "add", *args, "node", bundle])
                for client, args in MCP_ADD_ARGS.items()
                if shutil.which(client)
            ],
        ]
    return list(COMMANDS[name])


def _resolve(argv: list[str]) -> list[str]:
    if argv[:2] == ["uv", "run"]:
        executable = "Scripts/python.exe" if sys.platform == "win32" else "bin/python"
        python = REPO_ROOT / ".venv" / executable
        if python.is_file():
            if argv[2] == "python":
                return [str(python), *argv[3:]]
            return [str(python), "-m", *argv[2:]]
    program = shutil.which(argv[0])
    return [program or argv[0], *argv[1:]]


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)

    if args == ["--list"]:
        for name in COMMANDS:
            print(name)
        return 0

    dry_run = "--dry-run" in args
    names = [arg for arg in args if arg != "--dry-run"]
    if len(names) != 1:
        print("usage: dev.py <name> [--dry-run] | --list", file=sys.stderr)
        return 2

    name = names[0]
    try:
        steps = plan(name)
    except KeyError:
        print(f"unknown command: {name}", file=sys.stderr)
        return 2

    started = time.perf_counter()
    codex_installed = name == "mcp-setup" and bool(shutil.which("codex"))
    for cwd, command in steps:
        if dry_run:
            print(f"[{cwd}] {' '.join(command)}")
            continue
        step_started = time.perf_counter()
        resolved = _resolve(command)
        if name == "mcp-setup" and command[0] == "claude":
            result = subprocess.run(resolved, cwd=REPO_ROOT / cwd, stderr=subprocess.PIPE, text=True)
            if mcp_setup.is_claude_duplicate(result):
                print("Claude already has a local jobnest MCP registration.")
                continue
            if result.stderr:
                print(result.stderr, file=sys.stderr, end="")
        else:
            result = subprocess.run(resolved, cwd=REPO_ROOT / cwd)
        print(f"[{cwd}] {' '.join(command)}: {time.perf_counter() - step_started:.1f}s", flush=True)
        if result.returncode != 0:
            return result.returncode
        if name == "mcp-setup" and command[0] == "pi":
            _ensure_git_exclude(".pi/mcp.json")

    if codex_installed:
        if dry_run:
            print("[.] write .codex/config.toml")
        else:
            _write_codex_local_mcp(mcp_setup.bundle_path(REPO_ROOT))
            print("[.] write .codex/config.toml", flush=True)

    if name == "mcp-setup" and steps == COMMANDS["mcp-build"] and not codex_installed:
        print(f"No supported MCP clients found on PATH ({', '.join(SUPPORTED_MCP_CLIENTS)}).")
    if not dry_run:
        print(f"total {time.perf_counter() - started:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
