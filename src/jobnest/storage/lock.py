import hashlib
import os
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from jobnest.storage.atomic_write import scrape_token, temporary_prefix


def _pid_is_running(pid: int) -> bool:
    if not 0 < pid <= 0x7FFFFFFF:
        return True
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        process = kernel.OpenProcess(0x100000, False, pid)
        if not process:
            return ctypes.get_last_error() != 87
        try:
            kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
            return kernel.WaitForSingleObject(process, 0) != 0
        finally:
            kernel.CloseHandle(process)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


_CORRUPT_LOCK_GRACE_SECONDS = 5.0


def _scrape_lease_is_live(lock: Path, token: str) -> bool:
    base = lock.name.removesuffix(".lock").removesuffix(".write")
    lease = lock.with_name(base + ".scrape.lock")
    try:
        owner, lease_token = lease.read_text(encoding="utf-8").split()
        return lease_token == token and _pid_is_running(int(owner))
    except (FileNotFoundError, ValueError):
        return False


def _lock_state_for_recovery(lock: Path, raw_text: str) -> tuple[bool, int | None]:
    owner, _, token = raw_text.strip().partition(" ")
    try:
        pid = int(owner)
        if _pid_is_running(pid) or (token and _scrape_lease_is_live(lock, token)):
            return False, pid
        return (not token or lock.read_text(encoding="utf-8") == raw_text), pid
    except ValueError:
        try:
            age = time.time() - lock.stat().st_mtime
        except OSError:
            return False, None
        return (age >= _CORRUPT_LOCK_GRACE_SECONDS), None


@contextmanager
def _lock_recovery(lock: Path):
    # A second recovery must not delete a replacement lock.
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        name = hashlib.sha256(os.path.normcase(str(lock)).encode()).hexdigest()
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
        kernel.CreateMutexW.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.ReleaseMutex.argtypes = [wintypes.HANDLE]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        mutex = kernel.CreateMutexW(None, False, f"Local\\jobnest-{name}")
        if not mutex:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            acquired = kernel.WaitForSingleObject(mutex, 0) in (0, 128)
            try:
                if not acquired:
                    yield False
                else:
                    reclaimable, _ = _lock_state_for_recovery(lock, lock.read_text(encoding="utf-8"))
                    yield reclaimable
            finally:
                if acquired:
                    kernel.ReleaseMutex(mutex)
        finally:
            kernel.CloseHandle(mutex)
    else:
        import fcntl

        with lock.open("rb") as stream:
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
            else:
                if os.path.samestat(os.fstat(stream.fileno()), lock.stat()):
                    raw = stream.read().decode("utf-8", errors="replace")
                    reclaimable, _ = _lock_state_for_recovery(lock, raw)
                    yield reclaimable
                else:
                    yield False


class ScrapeBusyError(RuntimeError):
    pass


def _create_managed_lock(lock: Path, token: str) -> None:
    # A forced stop can interrupt lock creation, so publish the owner and token together.
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", prefix=temporary_prefix(), dir=lock.parent, delete=False
    ) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(f"{os.getpid()} {token}")
            stream.close()
            if os.name == "nt":
                temporary.rename(lock)
            else:
                os.link(temporary, lock)
        finally:
            temporary.unlink(missing_ok=True)


def acquire_scrape_lock(lock: Path) -> None:
    lock.parent.mkdir(parents=True, exist_ok=True)
    token = scrape_token()
    managed = token and _scrape_lease_is_live(lock, token)
    while True:
        try:
            if managed and token:
                _create_managed_lock(lock, token)
                return
            stream = lock.open("x", encoding="utf-8")
        except FileExistsError:
            try:
                with _lock_recovery(lock) as reclaimable:
                    if reclaimable:
                        lock.unlink()
                        continue
            except FileNotFoundError:
                continue
            raise ScrapeBusyError(f"Scrape already running for {lock}.")
        try:
            with stream:
                stream.write(str(os.getpid()))
        except BaseException:
            lock.unlink(missing_ok=True)
            raise
        return


@contextmanager
def csv_write_lock(save_path: str | Path, timeout: float = 10.0):
    lock = Path(str(Path(save_path).resolve()) + ".write.lock")
    deadline = time.monotonic() + timeout
    while True:
        try:
            acquire_scrape_lock(lock)
            break
        except ScrapeBusyError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.02)
    try:
        yield
    finally:
        lock.unlink(missing_ok=True)
