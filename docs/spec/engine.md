# Engine and scrape runs

The Python engine owns scraping, identity, upsert, lifecycle and facets.

## Profile folder

Files appear when their owning operation first writes them. The data folder is `JOBNEST_DATA_DIR`, else `../data` from `web/`.

| File | Purpose |
|---|---|
| `jobs.csv` | Jobs and current application state |
| `status_log.jsonl` | Status history, written by the web app and Node MCP only |
| `scrape_config.json`, `keywords.txt` | Scrape defaults; saved titles, one per line |
| `scrape_status.json`, `scrape_history.json` | Run state and latest 10 finished runs (web server) |
| `scrape_progress.json`, `scrape_run.json`, `source_health.json` | Written by the engine |
| `scrape.log` | Latest subprocess output, reset per run |
| `backfill_state.json`, `backfill.log` | Description backfill |
| `notifications.json`, `dismissed_boards.json`, `settings.json` | Notices, hidden board suggestions, settings (`autosave`, default `true`) |
| `resume-library/`, `submitted.json` | Resumes and snapshots, resumes attached to jobs |
| `cover-letters/`, `submitted_cover_letters.json` | Cover letters and versions, letters attached to jobs |

`.geocache.json` (by raw location and country hint) and `.regioncache.json` (by standardized location) are shared across profiles in the data folder; failed lookups stay uncached.

## Identity

- `job_id`: slugified company and title plus 8 hex digits of an MD5 of `job_url` (fallback: title, company, location and posted date joined with pipes).
- `role_key`: 16-char MD5 of normalized company and title. Repost matching also requires the same location.
- `duplicate_of`: `job_id` of the canonical row when a row is a repost of the same role and location.

A new row matches an existing row in this order:

1. Same `site` and `id` (Workday scopes the id by tenant).
2. Same normalized `job_url` (scheme, `www.`, query, fragment, trailing slash dropped; case folded).
3. Same `role_key` and `location`, when the new row has a URL and both fields are non-empty.
4. Same title, company, location and posted date, only when the row has no site id and no URL.

Matches 1, 2 and 4 update the row. Match 3 updates the canonical row and adds the new row with `duplicate_of` set; later sightings of the repost also refresh the canonical row. The CSV keeps both. `GET /api/jobs`, scrape counts and MCP `search_jobs` hide duplicates; CSV export keeps every row.

An incremental scrape stops with an error when the existing CSV cannot be parsed and leaves it alone; an empty CSV counts as zero rows. The engine repeats the merge under the CSV write lock, then replaces the file atomically. Writers fill missing schema columns with empty strings and put schema columns first; `readJobs` needs `job_id`, `title`, `company`, `location`. `web/server/csv.ts` has its own RFC 4180 parser.

## Lifecycle

- `first_seen_at` is set once; rows from before the lifecycle columns keep it empty (the engine never invents timestamps). `last_seen_at` updates on every match.
- A missing search result leaves a job open. The stale probe checks open canonical rows last seen over 14 days ago, using `job_url_direct` else `job_url`. HTTP 404 or 410 (probe or on-demand LinkedIn fetch) sets `closed_at` and `closed_reason` (`url_404` or `url_410`); a later sighting clears both.
- `status` is written empty by the scraper and changed only by the web app and MCP.
- `region` (state or province from the geocoder) is filled after upsert where empty and is not preserved, since it derives from `location`.

## Facets

Deterministic rules in `src/jobnest/jobs/facets.py`; no model, no network. Old rows get them on the next upsert or from `JobScraper.backfill_facets`.

- `country`/`city`: last/first comma part of `location`. A single part is a country only if it is a known country name. City is one label per metro because it is a filter: suburbs roll up (`_CITY_ALIASES`, `_canonical_city`), a lone Australian state gives an empty city, "Remote", "Anywhere" and "Worldwide" give an empty city.
- `work_mode`: `is_remote` first, then title and location, then description. A bare "remote" in a long description does not count.
- `seniority`: `job_level` first, then title ("Lead Generation" is not lead; principal and staff map to lead).
- `employment_type`: a recognized `job_type` other than `other` first, then title and description phrases.

## Direct company boards

Fetched from the employer ATS (`src/jobnest/scrape/ats.py`), so rows carry a source-native id and a live description.

- CLI: `--company provider:board[:Company Name]`; providers `greenhouse`, `lever`, `ashby`, `workday`. Workday board form `tenant.cluster/site`, for example `workday:acme.wd5/Careers:Acme`.
- Each board is fetched once per run, independent of search terms. A failed board is recorded in `scrape_run.json` as `provider:board` and does not stop other sources.
- Board discovery (`web/features/scrape/lib/board-discovery.ts`) suggests boards from ATS links in saved jobs, applying the same entry rules and hiding configured or dismissed ones.

## Scrape run flow

1. The CLI or web runner starts a scrape via `python-jobspy>=1.5.0` (supported boards: `linkedin`, `indeed`, `glassdoor`, `zip_recruiter`, `seek`, `bayt`, `naukri`, `bdjobs`, `hellowork`; `--country_indeed` applies to Indeed, Glassdoor and SEEK). CLI defaults: `./jobs.csv`, 10 results, sites `linkedin`, `zip_recruiter`, `indeed`.
2. Each title and location pair runs in a worker pool, one call per site; a failed site does not stop others. The engine then standardizes locations, derives facets and upserts.
3. LinkedIn requests share one gate (`src/jobnest/scrape/linkedin_gate.py`): the gap steps 2, 4, 8, 16 s on HTTP 429 or 999 and steps down after 10 other responses. Searches never fetch LinkedIn job pages; descriptions are filled by backfill.
4. The web runner (`POST /api/scrape/run`) resets `scrape.log`, writes `scrape_status.json` as `running` and spawns the engine. On Windows it prefers `.venv/Scripts/pythonw.exe`, else `uv run python main.py`. Output goes to `scrape.log` by file descriptor.
5. On exit 0 the server reads `scrape_run.json` (not the log) and marks the run `done`, or `error` when every source that attempted work failed all attempts. Spawn errors and nonzero exits are `error`. Statuses: `idle`, `running`, `done`, `error`, `cancelled`.
6. Cancel kills the process tree of a run this server started; a cancelled run keeps any CSV replacement already completed.

## Locks and reports

- The web runner claims `<csv-path>.scrape.lock` (PID and run token); the engine claims `<csv-path>.lock` with the same token and removes it on exit; a later run reclaims a dead owner's lock. CSV writes from Python and Node use `<csv-path>.write.lock`. A stale `running` status without a live child does not block a new run.
- `scrape_run.json`: `started_at`, `finished_at`, `new_jobs` (nonnegative net increase of canonical rows), `changed_jobs` (matched rows whose content hash changed; the hash excludes status, identity, duplicate and lifecycle fields, location, region, facets), `total_jobs`, per-source results.
- `source_health.json`: per search site failure count, cooldown and last error. Three consecutive failed runs start a 1 hour cooldown that doubles up to 24 hours; a cooling site is recorded `skipped`; success resets it. ATS boards have no cooldown.
