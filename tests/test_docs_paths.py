import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PREFIXES = ("src/", "web/", "docs/", "scripts/", "schema/", "tests/", ".agents/", ".github/")
DOCS = [ROOT / "README.md", ROOT / "AGENTS.md", ROOT / "CONTRIBUTING.md", ROOT / "SECURITY.md"]
DOCS += sorted((ROOT / "docs").glob("*.md")) if (ROOT / "docs").is_dir() else []
DOCS += sorted((ROOT / "docs" / "spec").glob("*.md"))
DOCS += sorted((ROOT / "src").rglob("README.md")) + sorted((ROOT / "web").glob("*.md"))
DOCS = [path for path in DOCS if path.is_file()]

SKIP = re.compile(r"[*<>{}\[\]$|]|\.\.\.|node_modules|\.next|web/dist/|data/|\.pytest-tmp|\.agents/HANDOFF\.md")


def referenced_paths(text: str) -> set[str]:
    found = set()
    for token in re.findall(r"`([^`\n]+)`", text):
        token = token.strip().split(" ")[0].rstrip(".,:;)")
        if token.startswith(PREFIXES) and not SKIP.search(token):
            found.add(token.split("#")[0])
    return found


def test_documentation_exists_to_check():
    assert (ROOT / "README.md").is_file()
    assert (ROOT / "docs" / "SPEC.md").is_file()
    assert (ROOT / "LICENSE").is_file()
    assert (ROOT / "CONTRIBUTING.md").is_file()
    assert (ROOT / "SECURITY.md").is_file()


@pytest.mark.parametrize("doc", DOCS, ids=lambda path: str(path.relative_to(ROOT)))
def test_every_repo_path_a_document_mentions_exists(doc):
    missing = sorted(path for path in referenced_paths(doc.read_text(encoding="utf-8")) if not (ROOT / path).exists())
    assert missing == []
