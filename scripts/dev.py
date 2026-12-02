import shutil
import subprocess
import sys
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

    for cwd, command in steps:
        if dry_run:
            print(f"[{cwd}] {' '.join(command)}")
            continue
        result = subprocess.run(_resolve(command), cwd=REPO_ROOT / cwd)
        if result.returncode != 0:
            return result.returncode

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
