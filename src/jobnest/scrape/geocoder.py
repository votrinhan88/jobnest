from __future__ import annotations

import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from threading import Lock
from typing import TYPE_CHECKING

from jobnest import paths
from jobnest.storage.atomic_write import write_json

if TYPE_CHECKING:
    from geopy.geocoders import Nominatim as NominatimClient


def Nominatim(**kwargs) -> NominatimClient:
    from geopy.geocoders import Nominatim as client

    return client(**kwargs)

_DEFAULT_DATA_DIR = str(paths.data_dir())
_DEFAULT_GEOCACHE_PATH = os.path.join(_DEFAULT_DATA_DIR, ".geocache.json")
_DEFAULT_REGION_CACHE_PATH = os.path.join(_DEFAULT_DATA_DIR, ".regioncache.json")
_CACHE_THREAD_LOCK = Lock()


class Geocoder:
    GEOCACHE_PATH = _DEFAULT_GEOCACHE_PATH
    REGION_CACHE_PATH = _DEFAULT_REGION_CACHE_PATH
    _REGION_KEYS = ("state", "province", "region", "state_district", "county")
    # Most specific place first. A suburb is the last resort, because a city name gives a better group.
    _PLACE_KEYS = ("city", "town", "village", "municipality", "suburb", "hamlet")
    # LinkedIn adds these words to a metro name, and Nominatim does not know them.
    _LOCATION_SUFFIXES = (r"\s+metropolitan\s+area$", r"\s+capital\s+region$")
    _RATE_LIMIT = 1.0  # seconds between Nominatim requests (ToS: 1 req/sec)
    _MAX_WORKERS = 4

    def __init__(self, verbose: int = 0):
        self.verbose = verbose
        data_dir = os.environ.get("JOBNEST_DATA_DIR")
        if data_dir:
            if type(self).GEOCACHE_PATH == _DEFAULT_GEOCACHE_PATH:
                self.GEOCACHE_PATH = os.path.join(data_dir, ".geocache.json")
            if type(self).REGION_CACHE_PATH == _DEFAULT_REGION_CACHE_PATH:
                self.REGION_CACHE_PATH = os.path.join(data_dir, ".regioncache.json")

    def _resolve_cache_path(self, current: str, default: str, filename: str) -> str:
        if current != default:
            return current
        data_dir = os.environ.get("JOBNEST_DATA_DIR")
        return os.path.join(data_dir, filename) if data_dir else current

    def _read_json_cache(self, path: str | Path) -> dict:
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, dict) else {}
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            return {}

    def _merge_json_cache(self, path: str | Path, updates: dict) -> None:
        from jobnest.storage.lock import ScrapeBusyError, acquire_scrape_lock as _acquire_scrape_lock

        resolved = Path(path).resolve()
        lock = resolved.with_name(resolved.name + ".lock")
        with _CACHE_THREAD_LOCK:
            deadline = time.monotonic() + 10.0
            while True:
                try:
                    _acquire_scrape_lock(lock)
                    break
                except ScrapeBusyError:
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.02)
            try:
                merged = self._read_json_cache(resolved)
                merged.update(updates)
                write_json(resolved, merged)
            finally:
                lock.unlink(missing_ok=True)

    def _load_geocache(self) -> dict:
        return self._read_json_cache(self._resolve_cache_path(self.GEOCACHE_PATH, _DEFAULT_GEOCACHE_PATH, ".geocache.json"))

    def _save_geocache(self, cache: dict) -> None:
        self._merge_json_cache(self._resolve_cache_path(self.GEOCACHE_PATH, _DEFAULT_GEOCACHE_PATH, ".geocache.json"), cache)

    def _load_region_cache(self) -> dict:
        return self._read_json_cache(self._resolve_cache_path(self.REGION_CACHE_PATH, _DEFAULT_REGION_CACHE_PATH, ".regioncache.json"))

    def _save_region_cache(self, cache: dict) -> None:
        self._merge_json_cache(self._resolve_cache_path(self.REGION_CACHE_PATH, _DEFAULT_REGION_CACHE_PATH, ".regioncache.json"), cache)

    def _clean_location(self, loc: str) -> str:
        # Boards write "Remote, Vietnam". Nominatim would look for a place called "Remote".
        query = re.sub(r"^\s*remote\b[\s,\-]*", "", loc, flags=re.IGNORECASE).strip()
        previous = None
        while query != previous:
            previous = query
            for suffix in self._LOCATION_SUFFIXES:
                query = re.sub(suffix, "", query, flags=re.IGNORECASE).strip(" ,")
        return query

    @staticmethod
    def _with_country_hint(query: str, country_hint: str | None) -> str:
        if not country_hint or country_hint.casefold() in query.casefold():
            return query
        return f"{query}, {country_hint}"

    def _pace_rate_limit(self, rate_lock: Lock, last_request: list[float] | None) -> None:
        if self._RATE_LIMIT <= 0:
            return
        with rate_lock:
            if last_request is not None:
                wait = last_request[0] + self._RATE_LIMIT - time.monotonic()
                if wait > 0:
                    time.sleep(wait)
                last_request[0] = time.monotonic()
            else:
                time.sleep(self._RATE_LIMIT)

    def _geocode_one(
        self,
        loc: str,
        geolocator: NominatimClient,
        rate_lock: Lock,
        country_hint: str | None = None,
        last_request: list[float] | None = None,
    ) -> tuple[str, str | None]:
        query = self._clean_location(loc)
        if not query:
            return loc, None
        query = self._with_country_hint(query, country_hint)
        try:
            self._pace_rate_limit(rate_lock, last_request)
            geocoded = geolocator.geocode(query, addressdetails=True)
            if geocoded and geocoded.address:
                details = (getattr(geocoded, "raw", None) or {}).get("address", {})
                place = next((details[key] for key in self._PLACE_KEYS if details.get(key)), None)
                if place and details.get("country"):
                    return loc, f"{place}, {details['country']}"
                parts = [p.strip() for p in geocoded.address.split(",")]
                address = f"{parts[0]}, {parts[-1]}" if len(parts) >= 2 else geocoded.address
                return loc, address
        except Exception:
            pass
        return loc, None

    def _region_one(
        self,
        loc: str,
        geolocator: NominatimClient,
        rate_lock: Lock,
        last_request: list[float] | None = None,
    ) -> tuple[str, str | None]:
        # None means the lookup failed, so the caller must not cache it. "" means the place has no region.
        query = self._clean_location(loc) or loc
        try:
            self._pace_rate_limit(rate_lock, last_request)
            geocoded = geolocator.geocode(query, addressdetails=True)
        except Exception:
            return loc, None
        if not geocoded:
            return loc, None
        address = (getattr(geocoded, "raw", None) or {}).get("address", {})
        for key in self._REGION_KEYS:
            if address.get(key):
                return loc, address[key]
        # Vietnam and a few other countries file province-level cities such as Hanoi under "city", not "state".
        if address.get("city") and address.get("ISO3166-2-lvl4"):
            return loc, address["city"]
        return loc, ""

    def get_region_map(self, locations) -> dict:
        cache = self._load_region_cache()
        region_map = {"": ""}
        wanted = [loc for loc in dict.fromkeys(locations) if loc]
        misses = [loc for loc in wanted if loc not in cache]
        for loc in wanted:
            if loc in cache:
                region_map[loc] = cache[loc]

        if misses:
            if self.verbose > 0:
                print(f"Looking up the region of {len(misses)} locations ({len(wanted) - len(misses)} cached)...")
            geolocator = Nominatim(user_agent="jobscrape")
            rate_lock = Lock()
            last_request = [time.monotonic() - self._RATE_LIMIT]
            updates = {}
            with ThreadPoolExecutor(max_workers=self._MAX_WORKERS) as executor:
                futures = [
                    executor.submit(self._region_one, loc, geolocator, rate_lock, last_request)
                    for loc in misses
                ]
                for future in as_completed(futures):
                    loc, region = future.result()
                    region_map[loc] = region or ""
                    if region is not None:
                        updates[loc] = region
            if updates:
                self._save_region_cache(updates)
        return region_map

    def get_location_map(self, df, country_hint: str | None = None) -> dict:
        cache = self._load_geocache()
        geolocator = Nominatim(user_agent="jobscrape")
        rate_lock = Lock()
        last_request = [time.monotonic() - self._RATE_LIMIT]

        unique_locations = [loc for loc in df["location"].dropna().unique() if loc != ""]
        location_map = {"": ""}

        hint = country_hint.strip().casefold() if country_hint else ""
        keys = {loc: f"\x00{hint}\x00{loc}" if hint else loc for loc in unique_locations}
        misses = [loc for loc in unique_locations if keys[loc] not in cache]
        hits = [loc for loc in unique_locations if keys[loc] in cache]

        for loc in hits:
            location_map[loc] = cache[keys[loc]]

        if misses:
            if self.verbose > 0:
                print(f"Geocoding {len(misses)} new locations ({len(hits)} cached)...")
            updates = {}
            with ThreadPoolExecutor(max_workers=self._MAX_WORKERS) as executor:
                futures = {
                    executor.submit(self._geocode_one, loc, geolocator, rate_lock, country_hint, last_request): loc
                    for loc in misses
                }
                for future in as_completed(futures):
                    loc, result = future.result()
                    location_map[loc] = result if result is not None else loc
                    if result is not None:
                        updates[keys[loc]] = result
            if updates:
                self._save_geocache(updates)
        elif self.verbose > 0:
            print(f"Geocoding: all {len(hits)} locations resolved from cache.")

        return location_map
