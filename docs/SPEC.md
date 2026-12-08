# JobNest Specification

Spec of record: update it when a decision changes; on conflict it overrides AGENTS.md. Rationale for past choices is in [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md). Open only the area file you need. Details that code states precisely (defaults, ranges, route bodies, field mappings) are not repeated here; read the named source.

JobNest is a local-first job-search workspace: scrape jobs into a deduplicated CSV per profile, review them, track applications, manage resumes and cover letters, and expose the data to agents through MCP and a query CLI. The engine uses `python-jobspy` for aggregator searches and ATS adapters for direct company boards. The Next.js app runs the engine as a subprocess and reads and writes flat files under `data/{profile}/`. No database, no authentication, localhost only.

## Areas

- [spec/engine.md](spec/engine.md): profile folder, job identity and dedup, lifecycle, facets, direct boards, scrape runs, locks, reports.
- [spec/web.md](spec/web.md): launcher, profiles, status model, scrape config, layering, page contracts, document libraries, API rules, UI rules.
- [spec/agents.md](spec/agents.md): Node MCP server (22 tools), Python query CLI and MCP fallback.

## Engine invariants

- `_PRESERVE_ON_UPSERT` (`src/jobnest/jobs/upsert.py`) is `status`, `status_updated_at`, `location`, `job_id`. A scrape never overwrites them on an existing row. A missing description never erases an old one.
- `job_id` is immutable identity; application records key on it.
- Upsert is incremental. `--overwrite` is the only wipe path.
- One scrape per profile at a time.
- Flat files are the storage contract. No database, no authentication.

## Repository layout

- `jobnest` runs `src/jobnest/launcher.py` (setup, server lifecycle, scrape/query passthrough). `main.py` runs the scrape CLI (`src/jobnest/cli.py`). `mcp_server.py` runs the Python MCP fallback.
- `src/jobnest/scrape/`: scraper, ATS adapters, geocoding. `jobs/`: identity, upsert, lifecycle, facets, queries. `storage/`: atomic writes and locks. `agent/`: fallback MCP server and local MCP client registration (`mcp_setup.py`).
- `schema/jobs.json`: the shared CSV contract (`required` and the ordered `x-columns`), checked by `tests/test_jobs_schema.py` and `web/tests/jobs-logic.test.ts`.
- `web/`: Next.js app (`app/`, `features/`, `shared/`, `server/`) and the MCP server (`mcp/`).
- `data/{profile}/`: profile files. `scripts/dev.py`: dev commands. `tests/`, `web/tests/`: tests.

## Quality gates

`uv run python scripts/dev.py check` runs the local gates and prints each step's duration and a total (`--list` shows the available commands): ruff, mypy, pytest, `pnpm mcp:build`, `pnpm test`, `tsc --noEmit`, `pnpm lint` and `pnpm build`. CI (`.github/workflows/ci.yml`) runs them on Ubuntu and Windows and scans with gitleaks. Boundaries are enforced by ESLint, `web/tests` layout tests and `tests/test_import_boundaries.py`. `tests/test_docs_paths.py` checks that paths named in the docs exist.

Tests use synthetic inputs and temp paths: no live boards, no network, no real `.geocache.json`, no real `data/` (web tests set `JOBNEST_DATA_DIR`, see `web/tests/helpers.ts`).

## Known constraints

- Google Jobs is disabled upstream (speedyapply/JobSpy#284); it is not a default site and the web config drops it.
- The scrape subprocess runs from the repository root, one directory above the web server's working directory; the runner passes an absolute `--save_path`.
- Resume originals are served only through `/api/resumes/[tag]/file`.
- Job review computes keyword matches locally and records the submitted resume. Agent-assisted tailoring uses the Node MCP server.
- Schedules run in server local time and only while the server runs.
