import errno
import json
import os
import re
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

_RETRY_ERRNOS = {errno.EACCES, errno.EPERM, errno.EBUSY}
_RETRY_WINERRORS = {5, 32}


def replace_with_retry(source, target, attempts: int = 6) -> None:
    for attempt in range(attempts):
        try:
            os.replace(source, target)
            return
        except OSError as exc:
            retryable = isinstance(exc, PermissionError) or exc.errno in _RETRY_ERRNOS or getattr(exc, "winerror", None) in _RETRY_WINERRORS
            if attempt >= attempts - 1 or not retryable:
                raise
            time.sleep(0.05 * (attempt + 1))


def scrape_token() -> str | None:
    token = os.environ.get("JOBNEST_SCRAPE_TOKEN", "")
    return token if re.fullmatch(r"[0-9a-f-]{36}", token) else None


def temporary_prefix() -> str:
    token = scrape_token()
    return f".tmp-{token}-" if token else ".tmp-"


@contextmanager
def atomic_text(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=temporary_prefix(), dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as stream:
            yield stream
        replace_with_retry(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def write_json(path, data):
    with atomic_text(path) as stream:
        json.dump(data, stream, ensure_ascii=False, indent=2)
