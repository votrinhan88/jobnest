import csv
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from threading import Lock
from typing import cast

import pandas as pd

from jobnest.storage.atomic_write import atomic_text, write_json as _write_json
from jobnest.scrape.ats import fetch_company
from jobnest.jobs.facets import FACET_COLUMNS, add_facets
from jobnest.scrape.geocoder import Geocoder
from jobnest.jobs.identity import IdentityMixin
from jobnest.jobs.lifecycle import LifecycleMixin
from jobnest.jobs.times import iso_time, parse_time, utc_now
from jobnest.jobs.upsert import UpsertMixin
from jobnest.scrape.health import (
    SourceRunRecorder,
    _read_json,
    _run_report_path,
    _source_health_path,
    source_in_cooldown,
    update_source_health,
)
from jobnest.storage.lock import (
    ScrapeBusyError,
    acquire_scrape_lock as _acquire_scrape_lock,
    csv_write_lock as _csv_write_lock,
)
from jobnest.jobs.schema import schema_columns, validate_jobs_frame
from jobnest.scrape.linkedin_gate import LOG_NAME as LINKEDIN_GATE_LOG, install as install_linkedin_gate


_iso_time = iso_time
_parse_time = parse_time
_utc_now = utc_now


# Job descriptions can exceed the CSV parser's default field limit.
csv.field_size_limit(max(csv.field_size_limit(), 2**31 - 1))

# Gate lines go to stderr, which the scrape subprocess writes to scrape.log.
_gate_log = logging.getLogger(LINKEDIN_GATE_LOG)
if not _gate_log.handlers:
    _gate_log.addHandler(logging.StreamHandler())
    _gate_log.setLevel(logging.INFO)


def scrape_jobs(**kwargs) -> pd.DataFrame:
    from jobspy import scrape_jobs as run_search

    return run_search(**kwargs)


class JobScraper(IdentityMixin, UpsertMixin, LifecycleMixin):
    BLACKLIST = [
        "company_logo",
        "company_url_direct",
        "company_addresses",
        "company_description",
        "skills",
        "experience_range",
        "company_rating",
        "company_reviews_count",
        "vacancy_count",
        "work_from_home_type",
    ]
    WHITELIST = [
        "title",
        "company",
        "location",
        "interval",
        "min_amount",
        "max_amount",
        "currency",
        "is_remote",
        "date_posted",
        "job_url",
    ]

    _SCRAPE_WORKERS = 4

    def __init__(self, verbose: int = 0):
        self.verbose = verbose
        self._geocoder = Geocoder(verbose=verbose)
        self._cooled_sites: set[str] = set()

    def __call__(
        self,
        save_path: str,
        job: str | list[str],
        location: str | list[str],
        results_wanted: int = 10,
        site_name: tuple[str, ...] | list[str] | str = ("linkedin", "zip_recruiter", "indeed"),  # "google" returns no data (speedyapply/JobSpy#284)
        workers: int | None = None,
        overwrite: bool = False,
        title_include: list[str] | None = None,
        title_exclude: list[str] | None = None,
        exclude_companies: list[str] | None = None,
        companies: list[str] | None = None,
        **kwargs,
    ) -> pd.DataFrame:
        """Scrape job postings from multiple job sites for given job titles and locations.

        Args:
        + `save_path`: Path to save the resulting CSV file.
        + `job`: Job title(s) to search for.
        + `location`: Location(s) to search in.
        + `results_wanted`: Number of job results to fetch per search. Defaults to 10.
        + `site_name`: List of job sites to scrape from. Defaults to ["linkedin", "zip_recruiter",
            "indeed"].
        + **`kwargs`: Additional keyword arguments passed to `scrape_jobs` (see bottom).

        Returns: pd.DataFrame containing the scraped job postings.

        ---
        Keyword arguments for `scrape_jobs`:
        + `distance`: In miles (default: 50).
        + `job_type`: Options: 'fulltime', 'parttime', 'internship', 'contract'.
        + `proxies`: Format: ['user:pass@host:port', 'localhost']. Each job board scraper will round
            robin through the proxies.
        + `is_remote`
        + `easy_apply`: Filters for jobs hosted on the job board site (LinkedIn easy apply filter no
            longer works).
        + `user_agent`: Override the default user agent (may be outdated).
        + `description_format`: Options: 'markdown', 'html'. Format type of the job descriptions.
            Default: markdown.
        + `offset`: Starts the search from an offset (e.g. 25 will start from the 25th result).
        + `hours_old`: Filters jobs by the number of hours since posted (ZipRecruiter and Glassdoor
            round up to next day).
        + `verbose`: Options: 0 (errors only), 1 (errors + warnings), 2 (all logs, default).
        + `fetch_description`: Fetches full descriptions during searches on other boards.
            LinkedIn searches always skip job pages.
        + `linkedin_company_ids`: Searches for LinkedIn jobs with specific company IDs.
        + `country_indeed`: Filters the country on Indeed & Glassdoor (see below for correct
            spelling).
        + `enforce_annual_salary`: Converts wages to annual salary.
        + `ca_cert`: Path to CA Certificate file for proxies.
        """
        save_path = str(Path(save_path).resolve())
        lock = Path(save_path + ".lock")
        _acquire_scrape_lock(lock)
        try:
            return self._scrape(
                save_path, job, location, results_wanted, site_name, workers, overwrite,
                title_include, title_exclude, exclude_companies, companies, **kwargs,
            )
        finally:
            lock.unlink(missing_ok=True)

    def _scrape(
        self, save_path, job, location, results_wanted, site_name, workers, overwrite,
        title_include, title_exclude, exclude_companies, companies, **kwargs,
    ) -> pd.DataFrame:
        if isinstance(job, str):
            job = [job]
        if isinstance(location, str):
            location = [location]

        run_started = _utc_now()
        health_path = _source_health_path(save_path)
        health = _read_json(health_path)
        self._cooled_sites = {
            site for site, entry in health.items()
            if isinstance(entry, dict) and source_in_cooldown(entry, run_started)
        }

        pairs = [(j, loc) for j in job for loc in location]
        total = len(pairs)
        if isinstance(site_name, str):
            site_name = [site_name]
        else:
            site_name = list(site_name)
        recorder = SourceRunRecorder(
            Path(save_path).with_name("scrape_progress.json"), total * len(site_name)
        )
        max_workers = workers if workers is not None else self._SCRAPE_WORKERS
        install_linkedin_gate()
        counter_lock = Lock()
        counter = [0]
        all_jobs: list[pd.DataFrame | None] = [None] * total

        def _run(idx, j, loc):
            result = self._scrape_pair(
                j, loc, site_name, results_wanted, recorder=recorder, **kwargs
            )
            with counter_lock:
                counter[0] += 1
                if self.verbose >= 1:
                    print(f"[{counter[0]}/{total}] Found: {len(result)} jobs for '{j}' @ '{loc}'")
            return idx, result

        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            futures = [executor.submit(_run, i, j, loc) for i, (j, loc) in enumerate(pairs)]
            for future in as_completed(futures):
                idx, result = future.result()
                all_jobs[idx] = result

        company_frames = self._fetch_company_boards(companies or [], recorder)

        df = self.merge(
            [frame for frame in all_jobs if frame is not None] + company_frames,
            country_hint=self._search_country(location),
        )
        df = self.filter_jobs(df, title_include=title_include, title_exclude=title_exclude, exclude_companies=exclude_companies)
        fresh = self._add_metadata(df)
        prepared = self._upsert(fresh, save_path, overwrite, now=run_started)
        prepared = self._close_gone_jobs(prepared, now=_utc_now())
        prepared = self.fill_regions(prepared)

        stats: dict = {}
        with _csv_write_lock(save_path):
            df = self._upsert(fresh, save_path, overwrite, now=run_started, stats=stats)
            self._apply_prepared_fields(df, prepared)
            canonical_total = self._count_canonical_rows_in_frame(df)
            new_jobs = max(0, canonical_total - stats.get("before", 0))
            df = self._write_jobs(df, save_path)

        sources = recorder.snapshot()
        report = {
            "started_at": _iso_time(run_started),
            "finished_at": _iso_time(_utc_now()),
            "new_jobs": int(new_jobs),
            "changed_jobs": int(stats.get("changed", 0)),
            "total_jobs": int(canonical_total),
            "sources": sources,
        }
        try:
            _write_json(_run_report_path(save_path), report)
            health = update_source_health(health, sources, _utc_now())
            _write_json(health_path, health)
        except OSError as exc:
            if self.verbose >= 1:
                print(f"Could not write the scrape report: {exc}")
        return df

    def _apply_prepared_fields(self, df: pd.DataFrame, prepared: pd.DataFrame) -> None:
        if df.empty or prepared.empty:
            return
        by_id = {row["job_id"]: row for row in prepared.to_dict("records")}
        for index, row in df.iterrows():
            previous = by_id.get(row["job_id"])
            if previous is None:
                continue
            if (row.get("location") == previous.get("location")
                    and self._has_text(previous.get("region")) and not self._has_text(row.get("region"))):
                df.at[index, "region"] = previous["region"]
            probe_fields = ("last_seen_at", "job_url", "job_url_direct", "duplicate_of")
            if not row.get("closed_at") and all(row.get(key) == previous.get(key) for key in probe_fields):
                df.at[index, "closed_at"] = previous.get("closed_at", "")
                df.at[index, "closed_reason"] = previous.get("closed_reason", "")

    def _fetch_company_boards(self, companies: list[str], recorder: SourceRunRecorder) -> list[pd.DataFrame]:
        frames = []
        for entry in companies:
            label = ":".join(str(entry).split(":")[:2])
            started = time.monotonic()
            try:
                frame = self.clean_job_list(fetch_company(entry))
            except Exception as exc:
                recorder.record_attempt(label, 0, (time.monotonic() - started) * 1000, error=str(exc))
                if self.verbose >= 1:
                    print(f"[{label}] Failed: {exc}")
                continue
            recorder.record_attempt(label, len(frame), (time.monotonic() - started) * 1000)
            frames.append(frame)
        return frames

    def fill_regions(self, df: pd.DataFrame) -> pd.DataFrame:
        # The region follows the stored location, which upsert never overwrites, so it is filled
        # after the merge and only where it is empty.
        if df.empty or "location" not in df.columns:
            return df
        df = df.copy()
        if "region" not in df.columns:
            df["region"] = ""
        df["region"] = df["region"].fillna("").astype(str)
        needs = df["region"] == ""
        locations = df.loc[needs, "location"].fillna("").astype(str)
        wanted = [loc for loc in dict.fromkeys(locations) if loc]
        if not wanted:
            return df
        region_map = self._geocoder.get_region_map(wanted)
        df.loc[needs, "region"] = locations.map(lambda loc: region_map.get(loc, ""))
        return df

    @staticmethod
    def _read_jobs_csv(path: str | Path) -> pd.DataFrame:
        return pd.read_csv(path, dtype=str, keep_default_na=False)

    def normalize_job(self, save_path: str, job_id: str) -> bool:
        # A manual job skips the scrape pipeline, so it gets the same location, region and facets here.
        resolved = str(Path(save_path).resolve())
        lock = Path(resolved + ".lock")
        try:
            _acquire_scrape_lock(lock)
        except ScrapeBusyError:
            return False
        try:
            try:
                df = self._read_jobs_csv(resolved)
            except (FileNotFoundError, pd.errors.EmptyDataError):
                return False
            mask = df["job_id"].astype(str) == job_id
            if not mask.any():
                return False
            one = df[mask].copy()
            location_map = self.get_location_map(one)
            one["location"] = one["location"].map(lambda loc: location_map.get(loc, loc))
            one = add_facets(self.fill_regions(one))
            normalized_cols = list(dict.fromkeys(["location", "region", *FACET_COLUMNS]))
            with _csv_write_lock(resolved):
                try:
                    df = self._read_jobs_csv(resolved)
                except (FileNotFoundError, pd.errors.EmptyDataError):
                    return False
                mask = df["job_id"].astype(str) == job_id
                if not mask.any():
                    return False
                for column in normalized_cols:
                    if column in one.columns:
                        if column not in df.columns:
                            df[column] = ""
                        df.loc[mask, column] = one[column].values
                self._write_jobs(df, resolved)
            return True
        finally:
            lock.unlink(missing_ok=True)

    def backfill_regions(self, save_path: str) -> int:
        resolved = str(Path(save_path).resolve())
        lock = Path(resolved + ".lock")
        _acquire_scrape_lock(lock)
        try:
            try:
                df = self._read_jobs_csv(resolved)
            except (FileNotFoundError, pd.errors.EmptyDataError):
                return 0
            before = (df["region"] != "").sum() if "region" in df.columns else 0
            filled = self.fill_regions(df)
            after = (filled["region"] != "").sum() if "region" in filled.columns else 0
            if after <= before:
                return 0
            updates = dict(zip(filled["job_id"], filled["region"])) if "job_id" in filled.columns else None
            with _csv_write_lock(resolved):
                try:
                    current = self._read_jobs_csv(resolved)
                except (FileNotFoundError, pd.errors.EmptyDataError):
                    return 0
                if "region" not in current.columns:
                    current["region"] = ""
                if updates is not None and "job_id" in current.columns:
                    empty = current["region"] == ""
                    current.loc[empty, "region"] = current.loc[empty, "job_id"].map(lambda jid: updates.get(jid, ""))
                else:
                    current["region"] = filled["region"]
                self._write_jobs(current, resolved)
            return int(after - before)
        finally:
            lock.unlink(missing_ok=True)

    def _write_jobs(self, df: pd.DataFrame, save_path: str) -> pd.DataFrame:
        validate_jobs_frame(df)
        columns = list(schema_columns())
        complete = df.copy()
        for column in columns:
            if column not in complete.columns:
                complete[column] = ""
        ordered = columns + [column for column in complete.columns if column not in columns]
        complete = complete[ordered]
        with atomic_text(save_path) as stream:
            complete.to_csv(stream, index=False, quoting=csv.QUOTE_ALL)
        return complete

    def backfill_facets(self, save_path: str) -> int:
        resolved = str(Path(save_path).resolve())
        lock = Path(resolved + ".lock")
        _acquire_scrape_lock(lock)
        try:
            try:
                df = self._read_jobs_csv(resolved)
            except (FileNotFoundError, pd.errors.EmptyDataError):
                return 0
            filled = add_facets(df)
            if list(filled.columns) != list(df.columns) or not filled.equals(df):
                by_id = {
                    row["job_id"]: {col: row[col] for col in FACET_COLUMNS}
                    for row in filled.to_dict("records")
                    if row.get("job_id")
                }
                with _csv_write_lock(resolved):
                    try:
                        current = self._read_jobs_csv(resolved)
                    except (FileNotFoundError, pd.errors.EmptyDataError):
                        return 0
                    for col in FACET_COLUMNS:
                        if col not in current.columns:
                            current[col] = ""
                    if "job_id" in current.columns:
                        for index, row in current.iterrows():
                            vals = by_id.get(row["job_id"])
                            if vals:
                                for col, val in vals.items():
                                    current.at[index, col] = val
                    else:
                        current = filled
                    self._write_jobs(current, resolved)
            present = filled[list(FACET_COLUMNS)].apply(lambda column: column.astype(str).str.strip() != "")
            return int(present.any(axis=1).sum())
        finally:
            lock.unlink(missing_ok=True)

    _LIFECYCLE_COLUMNS = ("first_seen_at", "last_seen_at", "closed_at", "closed_reason")
    _STALE_DAYS = 14
    _JOB_ID_SEGMENT_MAX = 20

    # Fields a new scrape does not change, so a difference in them is not a content change.
    _CONTENT_EXCLUDED = {
        "job_id", "status", "status_updated_at", "location",
        "region", "country", "city", "work_mode", "seniority", "employment_type",
        "first_seen_at", "last_seen_at", "closed_at", "closed_reason",
        "duplicate_of", "role_key",
    }

    def _add_metadata(self, df: pd.DataFrame, *, compute_facets: bool = True) -> pd.DataFrame:
        if df.empty:
            return df
        df = df.copy()
        if "job_id" not in df.columns:
            df["job_id"] = df.apply(self._make_job_id, axis=1)
        else:
            missing_id = cast("pd.Series[str]", df["job_id"].fillna("").astype(str)).str.strip() == ""
            if missing_id.any():
                df.loc[missing_id, "job_id"] = df[missing_id].apply(self._make_job_id, axis=1)
        if "role_key" not in df.columns:
            df["role_key"] = ""
        df["role_key"] = df["role_key"].fillna("").astype(str)
        missing_role = df["role_key"].str.strip() == ""
        if missing_role.any():
            df.loc[missing_role, "role_key"] = df[missing_role].apply(self._role_key, axis=1)
        if "duplicate_of" not in df.columns:
            df["duplicate_of"] = ""
        df["duplicate_of"] = df["duplicate_of"].fillna("").astype(str)
        if "status" not in df.columns:
            df["status"] = ""
        if "status_updated_at" not in df.columns:
            df["status_updated_at"] = ""
        return add_facets(df) if compute_facets else df

    @classmethod
    def _search_country(cls, locations: list[str]) -> str | None:
        # One hint can only be right when every search shares a country. A mixed search gets no hint.
        countries = {location.split(",")[-1].strip() for location in locations if location.strip()}
        if len(countries) != 1:
            return None
        country = next(iter(countries))
        return country if cls._country_of(country) else None

    @staticmethod
    def _country_of(location: str) -> str | None:
        from jobspy.model import Country

        # Indeed searches the USA unless it gets a country, so a search for "Vietnam" returned Puerto Rico.
        last = location.split(",")[-1].strip()
        try:
            return Country(last).value
        except ValueError:
            return None

    def _scrape_pair(
        self,
        job: str,
        location: str,
        site_name: list,
        results_wanted: int,
        recorder: SourceRunRecorder | None = None,
        **kwargs,
    ) -> pd.DataFrame:
        if isinstance(site_name, str):
            site_name = [site_name]
        else:
            site_name = list(site_name)
        if "country_indeed" not in kwargs:
            country = self._country_of(location)
            if country:
                kwargs["country_indeed"] = country

        frames = []
        for site in site_name:
            if site in self._cooled_sites:
                if recorder:
                    recorder.record_skipped(site)
                    recorder.complete_pair()
                continue
            started = time.monotonic()
            site_kwargs = {**kwargs, "fetch_description": False} if site == "linkedin" else kwargs
            try:
                df = scrape_jobs(
                    site_name=[site],
                    search_term=job,
                    google_search_term=f"{job} {location}",
                    location=location,
                    results_wanted=results_wanted,
                    verbose=self.verbose,
                    **site_kwargs,
                )
                page_warnings = (getattr(df, "attrs", {}) or {}).get("warnings", [])
                if isinstance(page_warnings, dict):
                    page_warnings = page_warnings.get(site, [])
                blocked = sum(
                    bool(re.search(r"\b(?:429|999|authwall|login|checkpoint|blocked)\b", str(message), re.I))
                    for message in (page_warnings or [])
                )
                df = self.clean_job_list(df)
            except Exception as exc:
                if recorder:
                    recorder.record_attempt(
                        site, 0, (time.monotonic() - started) * 1000, error=str(exc)
                    )
                if self.verbose >= 1:
                    print(f"[{site}] Failed: {exc}")
                continue
            finally:
                if recorder:
                    recorder.complete_pair()
            if recorder:
                recorder.record_attempt(
                    site, len(df), (time.monotonic() - started) * 1000, blocked=blocked,
                )
            frames.append(df)

        if not frames:
            return pd.DataFrame()
        return self._concat(frames)

    def clean_job_list(self, df: pd.DataFrame) -> pd.DataFrame:
        if df.empty:
            return df
        df = df.drop(columns=self.BLACKLIST, errors="ignore")
        present = [col for col in self.WHITELIST if col in df.columns]
        df = df[present + [col for col in df.columns if col not in present]]
        return df

    def filter_jobs(
        self,
        df: pd.DataFrame,
        title_include: list[str] | None = None,
        title_exclude: list[str] | None = None,
        exclude_companies: list[str] | None = None,
    ) -> pd.DataFrame:
        if df.empty:
            return df
        before = len(df)
        if title_include and "title" in df.columns:
            pattern = "|".join(re.escape(term) for term in title_include)
            df = df[cast("pd.Series[str]", df["title"].fillna("").astype(str)).str.contains(pattern, case=False, na=False)]
        if title_exclude and "title" in df.columns:
            pattern = "|".join(re.escape(term) for term in title_exclude)
            df = df[~cast("pd.Series[str]", df["title"].fillna("").astype(str)).str.contains(pattern, case=False, na=False)]
        if exclude_companies and "company" in df.columns:
            lower_set = {c.lower() for c in exclude_companies}
            df = df[~cast("pd.Series[str]", df["company"].fillna("").astype(str)).str.lower().isin(lower_set)]
        df = df.reset_index(drop=True)
        if self.verbose >= 1 and len(df) < before:
            print(f"Filtered: {before} --> {len(df)} jobs")
        return df

    def merge(self, all_jobs: list[pd.DataFrame], country_hint: str | None = None) -> pd.DataFrame:
        df = self._concat(all_jobs)
        if df.empty:
            return df
        prev_len = len(df)
        df = self._add_metadata(df, compute_facets=False)
        df = self._dedupe_exact(df)
        if self.verbose > 0:
            print(f"Remove duplicates: {prev_len} --> {len(df)} unique jobs")

        if self.verbose > 0:
            print("Geocoding and standardizing locations... Might take a while")
        location_map = (
            self.get_location_map(df, country_hint=country_hint)
            if country_hint
            else self.get_location_map(df)
        )
        df["location"] = df["location"].map(location_map)
        return self._mark_role_duplicates(df)

    # Delegate geocache attributes for test compatibility
    @property
    def GEOCACHE_PATH(self):
        return self._geocoder.GEOCACHE_PATH

    @GEOCACHE_PATH.setter
    def GEOCACHE_PATH(self, value):
        self._geocoder.GEOCACHE_PATH = value

    def _load_geocache(self) -> dict:
        return self._geocoder._load_geocache()

    def _save_geocache(self, cache: dict) -> None:
        self._geocoder._save_geocache(cache)

    def _geocode_one(self, *args, **kwargs):
        return self._geocoder._geocode_one(*args, **kwargs)

    def get_location_map(self, df: pd.DataFrame, country_hint: str | None = None) -> dict:
        return self._geocoder.get_location_map(df, country_hint=country_hint)
