import hashlib
import re
from typing import TYPE_CHECKING, ClassVar
from urllib.parse import urlsplit

import pandas as pd


class IdentityMixin:
    if TYPE_CHECKING:
        _CONTENT_EXCLUDED: ClassVar[set[str]]
        _JOB_ID_SEGMENT_MAX: ClassVar[int]

    @classmethod
    def _content_hash(cls, row: dict, columns) -> str:
        parts = []
        for column in sorted(columns):
            if column in cls._CONTENT_EXCLUDED:
                continue
            value = row.get(column, "")
            text = "" if cls._is_empty(value) else str(value)
            parts.append(f"{column}\x1f{text}")
        return hashlib.md5("\x1e".join(parts).encode("utf-8")).hexdigest()

    @staticmethod
    def _slugify(text: str, max_len: int) -> str:
        text = text.lower().strip()[:max_len]
        text = re.sub(r"[^a-z0-9]+", "-", text)
        return text.strip("-")

    @classmethod
    def _clean_str(cls, value) -> str:
        return "" if cls._is_empty(value) else str(value).strip()

    def _make_job_id(self, row: "pd.Series") -> str:
        job_url = self._clean_str(row.get("job_url", "")) if "job_url" in row.index else ""
        if job_url:
            seed = job_url
        else:
            seed = "|".join(self._clean_str(row.get(c, "")) for c in ["title", "company", "location", "date_posted"])
        hash8 = hashlib.md5(seed.encode()).hexdigest()[:8]
        company = self._slugify(self._clean_str(row.get("company", "")), self._JOB_ID_SEGMENT_MAX)
        title = self._slugify(self._clean_str(row.get("title", "")), self._JOB_ID_SEGMENT_MAX)
        return f"{company}-{title}-{hash8}"

    @staticmethod
    def _normalize_text(value) -> str:
        if value is None:
            return ""
        try:
            if pd.isna(value):
                return ""
        except (TypeError, ValueError):
            pass
        text = str(value).lower()
        text = re.sub(r"[\W_]+", " ", text, flags=re.UNICODE)
        return re.sub(r"\s+", " ", text).strip()

    @classmethod
    def _role_key(cls, row) -> str:
        # Boards rewrite the description, so it is not part of the key. Location stays separate
        # so the same role in two cities remains two jobs.
        company = cls._normalize_text(row.get("company", ""))
        title = cls._normalize_text(row.get("title", ""))
        if not company and not title:
            return ""
        seed = f"{company}\x1f{title}"
        return hashlib.md5(seed.encode("utf-8")).hexdigest()[:16]

    @staticmethod
    def _normalize_url(value) -> str:
        if value is None:
            return ""
        try:
            if pd.isna(value):
                return ""
        except (TypeError, ValueError):
            pass
        text = str(value).strip()
        if not text:
            return ""
        if "://" not in text:
            text = "https://" + text
        try:
            parts = urlsplit(text)
        except ValueError:
            return text.lower()
        host = parts.netloc.lower()
        if host.startswith("www."):
            host = host[4:]
        return f"{host}{parts.path.rstrip('/')}".lower()

    @classmethod
    def _site_id_key(cls, row) -> str:
        site = cls._clean_str(row.get("site", "")).lower()
        ident = cls._clean_str(row.get("id", ""))
        if site == "workday" and ident:
            tenant = cls._clean_str(row.get("workday_tenant", ""))
            if not tenant:
                url = cls._normalize_url(row.get("job_url", ""))
                host = url.partition("/")[0].partition(":")[0]
                tenant = host.split(".", 1)[0] if host.endswith(".myworkdayjobs.com") else ""
            return f"workday\x1f{tenant.casefold()}\x1f{ident}" if tenant else ""
        return f"{site}\x1f{ident}" if site and ident else ""

    @classmethod
    def _fallback_key(cls, row) -> str:
        return "\x1f".join(
            cls._normalize_text(row.get(col, "")) for col in ("title", "company", "location", "date_posted")
        )

    def _identity_key(self, row) -> str:
        site_id = self._site_id_key(row)
        if site_id:
            return "site:" + site_id
        url_key = self._normalize_url(row.get("job_url", ""))
        if url_key:
            return "url:" + url_key
        return "fallback:" + self._fallback_key(row)

    @staticmethod
    def _is_empty(value) -> bool:
        if value is None:
            return True
        try:
            if pd.isna(value):
                return True
        except (TypeError, ValueError):
            pass
        return isinstance(value, str) and value.strip() == ""

    @staticmethod
    def _is_true(value) -> bool:
        if IdentityMixin._is_empty(value):
            return False
        return str(value).strip().lower() in {"true", "1", "yes"}

    @staticmethod
    def _has_text(value) -> bool:
        return pd.notna(value) and str(value).strip() != ""
