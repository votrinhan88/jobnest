import warnings
from datetime import datetime
from typing import TYPE_CHECKING, cast

import pandas as pd

from jobnest.jobs.facets import FACET_COLUMNS
from jobnest.jobs.times import utc_now as _utc_now


class UpsertMixin:
    if TYPE_CHECKING:
        verbose: int

        def _add_metadata(self, df: pd.DataFrame, *, compute_facets: bool = True) -> pd.DataFrame: ...
        def _add_lifecycle(
            self, df: pd.DataFrame, now: datetime | None = None, fill_missing: bool = True
        ) -> pd.DataFrame: ...
        def _identity_key(self, row) -> str: ...

        @classmethod
        def _clean_str(cls, value) -> str: ...
        @classmethod
        def _content_hash(cls, row: dict, columns) -> str: ...
        @classmethod
        def _site_id_key(cls, row) -> str: ...
        @classmethod
        def _fallback_key(cls, row) -> str: ...

        @staticmethod
        def _normalize_url(value) -> str: ...
        @staticmethod
        def _is_empty(value) -> bool: ...
        @staticmethod
        def _is_true(value) -> bool: ...
        @staticmethod
        def _has_text(value: object) -> bool: ...

    # Fields preserved from the existing row on upsert (never overwritten by a new scrape).
    _PRESERVE_ON_UPSERT = {"status", "status_updated_at", "location", "job_id"}

    def _upsert(
        self,
        df: pd.DataFrame,
        save_path: str,
        overwrite: bool,
        now: datetime | None = None,
        stats: dict | None = None,
    ) -> pd.DataFrame:
        now = now or _utc_now()
        stats = stats if stats is not None else {}
        stats.setdefault("changed", 0)
        df = self._add_lifecycle(df, now)
        if overwrite:
            return self._resolve_duplicates(df, {})
        try:
            text_columns = self._PRESERVE_ON_UPSERT | {"id", "duplicate_of", "workday_tenant"}
            existing = pd.read_csv(
                save_path, engine="python", keep_default_na=False, dtype=dict.fromkeys(text_columns, str)
            )
            if not isinstance(existing.index, pd.RangeIndex) or existing.isna().any().any():
                raise ValueError("A row has a different field count from the CSV header.")
        except (FileNotFoundError, pd.errors.EmptyDataError):
            return self._resolve_duplicates(df, {})
        except (OSError, ValueError) as exc:
            raise ValueError(f"Cannot read jobs CSV {save_path}. {exc}") from exc
        if existing.empty:
            return self._resolve_duplicates(df, {})
        has_all_facets = all(col in existing.columns for col in FACET_COLUMNS)
        existing = self._add_metadata(existing, compute_facets=not has_all_facets)
        existing = self._add_lifecycle(existing, now, fill_missing=False)
        before = self._count_canonical_rows_in_frame(existing)
        stats["before"] = before
        if df.empty:
            return self._resolve_duplicates(existing, {})

        existing_rows = existing.to_dict("records")
        all_columns = list(existing.columns)
        for col in df.columns:
            if col not in all_columns:
                all_columns.append(col)
                for row in existing_rows:
                    row[col] = ""
        content_columns = list(all_columns)

        by_site_id: dict[str, int] = {}
        by_url: dict[str, int] = {}
        by_role: dict[tuple[str, str], int] = {}
        by_fallback: dict[str, int] = {}
        by_job_id: dict[str, int] = {}
        for index, row in enumerate(existing_rows):
            self._index_identity(row, index, by_site_id, by_url, by_role, by_fallback)
            job_id = str(row.get("job_id", "") or "").strip()
            if job_id:
                by_job_id[job_id] = index

        def _update_target(target_idx: int, source: dict) -> None:
            before_hash = self._content_hash(existing_rows[target_idx], content_columns)
            self._update_row(existing_rows[target_idx], source)
            if self._content_hash(existing_rows[target_idx], content_columns) != before_hash:
                stats["changed"] += 1

        def _propagate_to_canonical(match_idx: int, source: dict) -> None:
            seen = {match_idx}
            cur_idx = match_idx
            while True:
                dup_of = str(existing_rows[cur_idx].get("duplicate_of", "") or "").strip()
                if not dup_of:
                    break
                canon_idx = by_job_id.get(dup_of)
                if canon_idx is None or canon_idx in seen:
                    break
                seen.add(canon_idx)
                cur_idx = canon_idx
            if cur_idx != match_idx:
                canon_source = {k: v for k, v in source.items() if k not in {"site", "id", "workday_tenant"}}
                _update_target(cur_idx, canon_source)

        matched_ids = {}
        for _, new_row in df.iterrows():
            row = {col: new_row[col] for col in df.columns}
            site_id = self._site_id_key(row)
            url_key = self._normalize_url(row.get("job_url", ""))
            role_key = self._clean_str(row.get("role_key", ""))
            location = self._clean_str(row.get("location", ""))

            match = by_site_id.get(site_id) if site_id else None
            if match is None and url_key:
                match = by_url.get(url_key)
            if match is not None:
                matched_ids[row.get("job_id", "")] = existing_rows[match].get("job_id", "")
                _update_target(match, row)
                _propagate_to_canonical(match, row)
                self._index_identity(existing_rows[match], match, by_site_id, by_url, by_role, by_fallback)
                continue

            role_match = (
                by_role.get((role_key, location)) if role_key and location and url_key else None
            )
            if role_match is not None:
                canonical = existing_rows[role_match]
                canonical_id = self._clean_str(canonical.get("job_id", ""))
                canon_source = {k: v for k, v in row.items() if k not in {"site", "id", "workday_tenant"}}
                _update_target(role_match, canon_source)
                row["duplicate_of"] = canonical_id
                existing_rows.append(row)
                new_idx = len(existing_rows) - 1
                row_job_id = self._clean_str(row.get("job_id", ""))
                if row_job_id:
                    by_job_id[row_job_id] = new_idx
                self._index_identity(row, new_idx, by_site_id, by_url, by_role, by_fallback)
                continue

            if not site_id and not url_key:
                fallback_match = by_fallback.get(self._fallback_key(row))
                if fallback_match is not None:
                    matched_ids[row.get("job_id", "")] = existing_rows[fallback_match].get("job_id", "")
                    _update_target(fallback_match, row)
                    _propagate_to_canonical(fallback_match, row)
                    self._index_identity(
                        existing_rows[fallback_match], fallback_match, by_site_id, by_url, by_role, by_fallback
                    )
                    continue

            existing_rows.append(row)
            new_idx = len(existing_rows) - 1
            if str(row.get("job_id", "") or "").strip():
                by_job_id[str(row["job_id"]).strip()] = new_idx
            self._index_identity(row, new_idx, by_site_id, by_url, by_role, by_fallback)

        combined = pd.DataFrame(existing_rows, columns=all_columns).reset_index(drop=True)
        combined = self._resolve_duplicates(combined, matched_ids)
        after = self._count_canonical_rows_in_frame(combined)
        if self.verbose >= 1:
            print(f"Appended: {max(0, after - before)} new jobs ({after} total)")
        return combined

    @staticmethod
    def _resolve_duplicates(df: pd.DataFrame, matched_ids: dict) -> pd.DataFrame:
        if df.empty or not {"job_id", "duplicate_of"}.issubset(df.columns):
            return df
        valid_ids = set(df["job_id"])
        references = df["duplicate_of"].fillna("")
        resolved = references.where(references.isin(valid_ids), references.map(matched_ids))
        df = df.copy()
        df["duplicate_of"] = resolved.where(resolved.isin(valid_ids) & resolved.ne(df["job_id"]), "")
        return df

    def _merge_run_row(self, target: pd.Series, source: pd.Series) -> pd.Series:
        merged = target.copy()
        protected = {"job_id", "job_url", "site", "id", "role_key", "duplicate_of"}
        for col in source.index:
            value = source[col]
            if col not in merged.index:
                merged[col] = value
                continue
            if col in protected or self._is_empty(value):
                continue
            if col == "description":
                current = str(merged[col] or "")
                if len(str(value)) > len(current):
                    merged[col] = value
            elif col == "date_posted":
                if self._is_empty(merged[col]) or str(value) < str(merged[col]):
                    merged[col] = value
            elif col == "is_remote":
                if self._is_true(value):
                    merged[col] = value
            elif col == "first_seen_at":
                if self._is_empty(merged[col]) or str(value) < str(merged[col]):
                    merged[col] = value
            elif col == "last_seen_at":
                if self._is_empty(merged[col]) or str(value) > str(merged[col]):
                    merged[col] = value
            elif col in {"closed_at", "closed_reason"}:
                continue
            elif col in {"min_amount", "max_amount"}:
                merged[col] = value
            elif self._is_empty(merged[col]):
                merged[col] = value
        return merged

    def _dedupe_exact(self, df: pd.DataFrame) -> pd.DataFrame:
        rows: list[pd.Series] = []
        first_index: dict[str, int] = {}
        for _, row in df.iterrows():
            key = self._identity_key(row)
            if key in first_index:
                index = first_index[key]
                rows[index] = self._merge_run_row(rows[index], row)
            else:
                first_index[key] = len(rows)
                rows.append(row.copy())
        return pd.DataFrame(rows, columns=df.columns).reset_index(drop=True)

    def _mark_role_duplicates(self, df: pd.DataFrame) -> pd.DataFrame:
        if df.empty or "role_key" not in df.columns:
            return df
        rows = [row.copy() for _, row in df.iterrows()]
        canonical_by_role: dict[tuple[str, str], int] = {}
        marked = 0
        for index, row in enumerate(rows):
            role_key = self._clean_str(row.get("role_key", ""))
            location = self._clean_str(row.get("location", ""))
            if not role_key or not location:
                continue
            key = (role_key, location)
            if key not in canonical_by_role:
                canonical_by_role[key] = index
                continue
            canonical_index = canonical_by_role[key]
            rows[canonical_index] = self._merge_run_row(rows[canonical_index], row)
            if not self._has_text(rows[index].get("duplicate_of")):
                rows[index]["duplicate_of"] = rows[canonical_index].get("job_id", "")
            marked += 1
        if self.verbose >= 1 and marked:
            print(f"Marked {marked} duplicate jobs")
        return pd.DataFrame(rows, columns=df.columns).reset_index(drop=True)

    def _index_identity(
        self,
        row: dict,
        index: int,
        by_site_id: dict[str, int],
        by_url: dict[str, int],
        by_role: dict[tuple[str, str], int],
        by_fallback: dict[str, int],
    ) -> None:
        site_id = self._site_id_key(row)
        if site_id:
            by_site_id.setdefault(site_id, index)
        url_key = self._normalize_url(row.get("job_url", ""))
        if url_key:
            by_url.setdefault(url_key, index)
        by_fallback.setdefault(self._fallback_key(row), index)
        if self._has_text(row.get("duplicate_of")):
            return
        role_key = self._clean_str(row.get("role_key", ""))
        location = self._clean_str(row.get("location", ""))
        if role_key and location:
            by_role.setdefault((role_key, location), index)

    def _update_row(self, target: dict, source: dict) -> None:
        for col, value in source.items():
            if col in {"duplicate_of", "closed_at", "closed_reason", "city", "country"}:
                continue
            if col == "first_seen_at":
                # Old rows from before the lifecycle columns cannot prove their first sighting.
                continue
            if col in self._PRESERVE_ON_UPSERT:
                continue
            if col in {"job_url", "role_key"} and self._has_text(target.get(col)):
                continue
            if self._is_empty(value):
                continue
            target[col] = value
        if self._has_text(source.get("last_seen_at")):
            target["last_seen_at"] = source["last_seen_at"]
            target["closed_at"] = ""
            target["closed_reason"] = ""

    @staticmethod
    def _concat(frames: list) -> pd.DataFrame:
        # Boards without salary or email data give all-NA columns. Pandas warns about the dtype change that
        # will come, but those columns only go to CSV, so the old behaviour is fine.
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", FutureWarning)
            return pd.concat(frames, ignore_index=True)

    @staticmethod
    def _count_canonical_rows_in_frame(df: pd.DataFrame) -> int:
        if df.empty:
            return 0
        if "duplicate_of" not in df.columns:
            return int(len(df))
        markers = cast("pd.Series[str]", df["duplicate_of"].fillna("").astype(str)).str.strip()
        return int((markers == "").sum())
