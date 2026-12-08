import json
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

MCP_ADD_ARGS = {
    "agy": ["jobnest"],
    "claude": ["--scope", "local", "jobnest", "--"],
    "pi": ["-l", "jobnest", "--"],
}
SUPPORTED_MCP_CLIENTS = ("agy", "claude", "codex", "pi")
CLAUDE_DUPLICATE_MESSAGE = "MCP server jobnest already exists in local config"
_CODEX_JOBNEST_SECTION = re.compile(r"(?ms)^\[mcp_servers\.jobnest\]\r?\n.*?(?=^\[|\Z)")


def bundle_path(root: Path) -> str:
    return str(root / "web" / "dist" / "jobnest-mcp.mjs")


def git_exclude_path(root: Path) -> Path | None:
    git_entry = root / ".git"
    if git_entry.is_dir():
        return git_entry / "info" / "exclude"
    if git_entry.is_file():
        lines = git_entry.read_text(encoding="utf-8").splitlines()
        first_line = lines[0].strip() if lines else ""
        if first_line.startswith("gitdir:"):
            git_dir = Path(first_line.removeprefix("gitdir:").strip())
            if not git_dir.is_absolute():
                git_dir = (root / git_dir).resolve()
            commondir = git_dir / "commondir"
            if commondir.is_file():
                git_dir = (git_dir / commondir.read_text(encoding="utf-8").strip()).resolve()
            return git_dir / "info" / "exclude"
    return None


def ensure_git_exclude(root: Path, pattern: str) -> None:
    exclude = git_exclude_path(root)
    if exclude is None:
        return
    exclude.parent.mkdir(parents=True, exist_ok=True)
    lines = exclude.read_text(encoding="utf-8").splitlines() if exclude.is_file() else []
    if pattern in lines:
        return
    lines.append(pattern)
    exclude.write_text("\n".join(lines) + "\n", encoding="utf-8")


def write_codex_local_mcp(root: Path, bundle: str) -> None:
    config_path = root / ".codex" / "config.toml"
    config_path.parent.mkdir(parents=True, exist_ok=True)
    section = f'[mcp_servers.jobnest]\ncommand = "node"\nargs = [{json.dumps(bundle)}]\n'
    existing = config_path.read_text(encoding="utf-8") if config_path.is_file() else ""
    if _CODEX_JOBNEST_SECTION.search(existing):
        # A callable replacement keeps Windows backslashes in the bundle path literal.
        updated = _CODEX_JOBNEST_SECTION.sub(lambda _: section + "\n", existing, count=1).rstrip() + "\n"
    elif existing:
        updated = existing.rstrip() + "\n\n" + section
    else:
        updated = section
    config_path.write_text(updated, encoding="utf-8")
    ensure_git_exclude(root, ".codex/config.toml")


def is_claude_duplicate(result: subprocess.CompletedProcess) -> bool:
    return result.returncode == 1 and (result.stderr or "").strip() == CLAUDE_DUPLICATE_MESSAGE


def register_clients(
    root: Path,
    *,
    which: Callable[[str], str | None] = shutil.which,
    run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
) -> int:
    bundle = bundle_path(root)
    found = False
    for client, args in MCP_ADD_ARGS.items():
        program = which(client)
        if not program:
            continue
        found = True
        command = [program, "mcp", "add", *args, "node", bundle]
        if client == "claude":
            result = run(command, cwd=root, stderr=subprocess.PIPE, text=True)
            if is_claude_duplicate(result):
                print("Claude already has a local jobnest MCP registration.")
                continue
            if result.stderr:
                print(result.stderr, file=sys.stderr, end="")
        else:
            result = run(command, cwd=root)
        if result.returncode != 0:
            return result.returncode
        if client == "pi":
            ensure_git_exclude(root, ".pi/mcp.json")
    if which("codex"):
        found = True
        write_codex_local_mcp(root, bundle)
        print("[.] write .codex/config.toml", flush=True)
    if not found:
        print(f"No supported MCP clients found on PATH ({', '.join(SUPPORTED_MCP_CLIENTS)}).")
    return 0
