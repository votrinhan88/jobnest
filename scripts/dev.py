import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

COMMANDS: dict[str, list[tuple[str, list[str]]]] = {
    "test": [(".", ["uv", "run", "python", "-m", "pytest"])],
    "lint": [
        (".", ["uv", "run", "ruff", "check", "."]),
        (".", ["uv", "run", "python", "-m", "mypy"]),
    ],
    "mcp-build": [("web", ["pnpm", "mcp:build"])],
    "web-test": [("web", ["pnpm", "test"])],
    "web-types": [("web", ["pnpm", "exec", "tsc", "--noEmit"])],
    "web-lint": [("web", ["pnpm", "lint"])],
    "web-build": [("web", ["pnpm", "build"])],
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


def plan(name: str) -> list[tuple[str, list[str]]]:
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
    for cwd, command in steps:
        if dry_run:
            print(f"[{cwd}] {' '.join(command)}")
            continue
        step_started = time.perf_counter()
        result = subprocess.run(_resolve(command), cwd=REPO_ROOT / cwd)
        print(f"[{cwd}] {' '.join(command)}: {time.perf_counter() - step_started:.1f}s", flush=True)
        if result.returncode != 0:
            return result.returncode

    if not dry_run:
        print(f"total {time.perf_counter() - started:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
