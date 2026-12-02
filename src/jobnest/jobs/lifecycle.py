from datetime import datetime, timedelta
from typing import TYPE_CHECKING, ClassVar

import pandas as pd

from jobnest.jobs.probe import probe_job_url
from jobnest.jobs.times import iso_time as _iso_time
from jobnest.jobs.times import parse_time as _parse_time
from jobnest.jobs.times import utc_now as _utc_now


class LifecycleMixin:
    if TYPE_CHECKING:
        _LIFECYCLE_COLUMNS: ClassVar[tuple[str, ...]]
        _STALE_DAYS: ClassVar[int]
        verbose: int

        @staticmethod
        def _has_text(value: object) -> bool: ...

    def _add_lifecycle(
        self,
        df: pd.DataFrame,
        now: datetime | None = None,
        fill_missing: bool = True,
    ) -> pd.DataFrame:
        if df.empty:
            return df
        df = df.copy()
        now_iso = _iso_time(now or _utc_now())
        for col in self._LIFECYCLE_COLUMNS:
            if col not in df.columns:
                df[col] = ""
            df[col] = df[col].fillna("").astype(str)
        if not fill_missing:
            return df
        missing_first = df["first_seen_at"].str.strip() == ""
        if missing_first.any():
            has_last = df["last_seen_at"].str.strip() != ""
            df.loc[missing_first & has_last, "first_seen_at"] = df.loc[
                missing_first & has_last, "last_seen_at"
            ]
            df.loc[missing_first & ~has_last, "first_seen_at"] = now_iso
        missing_last = df["last_seen_at"].str.strip() == ""
        df.loc[missing_last, "last_seen_at"] = df.loc[missing_last, "first_seen_at"]
        return df

    def _close_gone_jobs(
        self,
        df: pd.DataFrame,
        now: datetime | None = None,
        probe=None,
        stale_days: int | None = None,
    ) -> pd.DataFrame:
        if df.empty:
            return df
        now = now or _utc_now()
        probe = probe or probe_job_url
        stale_days = self._STALE_DAYS if stale_days is None else stale_days
        cutoff = now - timedelta(days=stale_days)
        df = self._add_lifecycle(df, now, fill_missing=False)
        closed = 0
        for index, row in df.iterrows():
            if self._has_text(row.get("closed_at")):
                continue
            if self._has_text(row.get("duplicate_of")):
                continue
            last_seen = _parse_time(row.get("last_seen_at"))
            if not last_seen or last_seen >= cutoff:
                continue
            url = ""
            for col in ("job_url_direct", "job_url"):
                value = row.get(col, "")
                if self._has_text(value):
                    url = str(value).strip()
                    break
            if not url:
                continue
            try:
                status = probe(url)
            except Exception:
                status = None
            if status not in (404, 410):
                continue
            df.at[index, "closed_at"] = _iso_time(now)
            df.at[index, "closed_reason"] = f"url_{status}"
            closed += 1
        if self.verbose >= 1 and closed:
            print(f"Closed {closed} gone jobs")
        return df
