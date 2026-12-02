from jobnest.scrape import descriptions as job_descriptions
from jobnest.scrape import job_scraper as scraper
from jobnest.jobs import times
from jobnest.storage import lock


def test_scraper_and_descriptions_share_one_lock_implementation():
    for module in (scraper, job_descriptions):
        assert module.ScrapeBusyError is lock.ScrapeBusyError
        assert module._acquire_scrape_lock is lock.acquire_scrape_lock
        assert module._csv_write_lock is lock.csv_write_lock


def test_time_parsing_has_one_implementation():
    assert scraper._parse_time is times.parse_time
    assert job_descriptions._parse_time is times.parse_time


def test_a_held_scrape_lock_blocks_a_second_acquire(tmp_path):
    path = tmp_path / "jobs.csv.lock"
    lock.acquire_scrape_lock(path)
    try:
        try:
            lock.acquire_scrape_lock(path)
        except lock.ScrapeBusyError:
            return
        raise AssertionError("second acquire should have raised ScrapeBusyError")
    finally:
        path.unlink(missing_ok=True)


def test_csv_write_lock_is_exclusive_and_released(tmp_path):
    target = tmp_path / "jobs.csv"
    with lock.csv_write_lock(target):
        try:
            with lock.csv_write_lock(target, timeout=0.1):
                raise AssertionError("nested write lock should time out")
        except lock.ScrapeBusyError:
            pass
    with lock.csv_write_lock(target, timeout=0.1):
        pass
