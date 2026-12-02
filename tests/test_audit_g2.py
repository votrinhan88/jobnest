import os
import time

import pytest

from jobnest.storage import atomic_write
from jobnest.storage import lock as lock_module
from jobnest.scrape.job_scraper import ScrapeBusyError, _acquire_scrape_lock


def test_atomic_text_retries_on_transient_permission_error(tmp_path, monkeypatch):
    target = tmp_path / "jobs.csv"
    real_replace = os.replace
    attempts = []

    def flaky_replace(src, dst):
        attempts.append(1)
        if len(attempts) < 3:
            raise PermissionError(13, "Access is denied")
        return real_replace(src, dst)

    monkeypatch.setattr(os, "replace", flaky_replace)
    monkeypatch.setattr(atomic_write.time, "sleep", lambda _: None, raising=False)

    with atomic_write.atomic_text(target) as stream:
        stream.write("hello")

    assert target.read_text(encoding="utf-8") == "hello"
    assert len(attempts) == 3


@pytest.mark.parametrize("content", ["", "not-a-pid"])
def test_acquire_scrape_lock_reclaims_old_empty_or_corrupt_lock(tmp_path, content):
    lock = tmp_path / "jobs.csv.lock"
    lock.write_text(content, encoding="utf-8")
    old = time.time() - 10
    os.utime(lock, (old, old))

    _acquire_scrape_lock(lock)
    try:
        assert lock.read_text(encoding="utf-8") == str(os.getpid())
    finally:
        lock.unlink(missing_ok=True)


def test_acquire_scrape_lock_does_not_reclaim_fresh_empty_lock(tmp_path):
    lock = tmp_path / "jobs.csv.lock"
    lock.write_text("", encoding="utf-8")
    with pytest.raises(ScrapeBusyError):
        _acquire_scrape_lock(lock)
    lock.unlink(missing_ok=True)


def test_managed_scrape_lock_survives_until_its_lease_ends(tmp_path, monkeypatch):
    lock = tmp_path / "jobs.csv.lock"
    lease = tmp_path / "jobs.csv.scrape.lock"
    token = "84bb658e-e810-4b29-be16-17c7038ed5eb"
    lease.write_text(f"{os.getpid()} {token}", encoding="utf-8")
    monkeypatch.setenv("JOBNEST_SCRAPE_TOKEN", token)
    _acquire_scrape_lock(lock)
    assert lock.read_text(encoding="utf-8") == f"{os.getpid()} {token}"
    monkeypatch.delenv("JOBNEST_SCRAPE_TOKEN")
    monkeypatch.setattr(lock_module, "_pid_is_running", lambda pid: pid == os.getpid())
    lock.write_text(f"{os.getpid() + 1} {token}", encoding="utf-8")
    with pytest.raises(ScrapeBusyError):
        _acquire_scrape_lock(lock)
    lease.unlink()
    _acquire_scrape_lock(lock)
    assert lock.read_text(encoding="utf-8") == str(os.getpid())


def test_atomic_text_tags_abandoned_temporary_files_without_exposing_partial_csv(tmp_path, monkeypatch):
    token = "84bb658e-e810-4b29-be16-17c7038ed5eb"
    monkeypatch.setenv("JOBNEST_SCRAPE_TOKEN", token)
    target = tmp_path / "jobs.csv"
    target.write_text("old", encoding="utf-8")
    with atomic_write.atomic_text(target) as stream:
        stream.write("old,new")
        assert target.read_text(encoding="utf-8") == "old"
        assert len(list(tmp_path.glob(f".tmp-{token}-*"))) == 1
    assert target.read_text(encoding="utf-8") == "old,new"
    assert list(tmp_path.glob(".tmp-*")) == []


def test_lock_recovery_uses_local_windows_mutex():
    import inspect

    source = inspect.getsource(lock_module._lock_recovery)
    assert "Local\\\\jobnest-" in source
    assert "Global\\\\jobnest-" not in source
