# JobNest

JobNest is a local-first job-search workspace built on [JobSpy](https://github.com/speedyapply/JobSpy). It scrapes jobs into a deduplicated CSV with standardized locations and provides a web app for job review, application tracking, and resume management. Google Jobs is disabled upstream (speedyapply/JobSpy#284).

## Always-on Skills

Always follow the instructions in `.agents/skills/test-driven-development/SKILL.md` when implementing any feature or bugfix.

When the user asks to be grilled, run the `grill-me` skill and ask each round with the `AskUserQuestion` tool (up to 4 questions per round). Never write the questions as plain text.

## Critical Rules

- No hardcoded secrets or credentials
- No comments that explain *what* the code does — only *why* when non-obvious
- No emojis in code, comments, or output
- No explanatory prose in the UI. No hints, helper text, or descriptions that restate what a control does or what a choice means. Allow only labels, values, and messages that report an error or a state the user must act on.

## Where Things Live

- **Agent files:** Plans, handoffs and skills live in `.agents/`. Claude Code reads only `.claude/skills`, so after a clone and after each skill change run `bash .agents/skills/sync-harness-setup/scripts/sync-skill-links.sh` (one junction per skill, gitignored). `.claude/CLAUDE.md` imports this file and holds the Claude-only notes. Skills use `SKILL.md` and spec-only frontmatter; extra keys go under `metadata`.
- **Spec of record:** `docs/SPEC.md` is the index; open only the relevant area file in `docs/spec/` (`engine.md`, `web.md`, `agents.md`). Update it when a decision changes; on conflict it overrides this prompt.
- **Durable design decisions:** `docs/DESIGN-DECISIONS.md` — record of durable choices and their rationale; keep it short, merge or drop entries that stop being true.
- **Session handoffs:** rotate `.agents/HANDOFF.md` each session — next-session context only. Never put durable decisions here (handoffs get overwritten).

## Non-negotiables

Engine invariants — do not break:

- `_PRESERVE_ON_UPSERT` = `{status, status_updated_at, location, job_id}`. A new scrape must never overwrite these columns on an existing row.
- `job_id` is immutable identity (see [identity rules](docs/spec/engine.md#identity)). Changing it breaks application tracking. Preserved by upsert.
- Upsert is incremental. `--overwrite` is the only wipe path.
- No concurrent scrape runs against the same profile.
- Flat files are the storage contract — no database, no authentication.

## Definition of Done

Before committing, all of:

- Docs updated in the same commit as the change: `docs/SPEC.md` or its `docs/spec/` area file, README, CONTRIBUTING, `docs/DESIGN-DECISIONS.md` as the change requires.
- Ruff clean: `uv run ruff check .`
- Python type check green: `uv run python -m mypy`
- Python suite green: `uv run python -m pytest`
- MCP bundle build green: `cd web && pnpm mcp:build`
- Web unit tests green: `cd web && pnpm test`
- Web type check green: `cd web && pnpm exec tsc --noEmit`
- Web production build green: `cd web && pnpm build`
- `cd web && pnpm lint` clean (enforced in CI)
- Tests must not depend on live job boards, network calls, or the real `.geocache.json` — use inline synthetic inputs and temp paths (geocoder/scraper tests are pure functions over provided frames).
- Web tests must not touch the real `data/` folder. Set `JOBNEST_DATA_DIR` to a temp folder (see `web/tests/helpers.ts`).

## Command Quick-ref

From the repository root:

- Workspace setup: `uv sync && uv run jobnest setup`
- Web app: `uv run jobnest` (production) or `uv run jobnest --dev`
- Server management: `uv run jobnest status` and `uv run jobnest stop`

- Full check: `uv run python scripts/dev.py check`
- Quick loop while iterating (ruff, pytest, tsc, affected web tests; no mypy, eslint, build): `uv run python scripts/dev.py quick`
- Python lint and type check: `uv run python scripts/dev.py lint`
- Python tests: `uv run python scripts/dev.py test`
- Local MCP registration: `uv run python scripts/dev.py mcp-setup`

Python:

- dev env: `uv sync`
- tests: `uv run python -m pytest` (the bare `uv run pytest` launcher fails on this Windows path)
- CLI help: `uv run jobnest --help`
- Scrape: `uv run jobnest scrape --job "..." --location "..." [--save_path ...]`

Web:

- dev: `cd web && pnpm dev`
- build: `cd web && pnpm build`
- mcp build: `cd web && pnpm mcp:build` (outputs `web/dist/jobnest-mcp.mjs`)
- lint: `cd web && pnpm lint`
- tests: `cd web && pnpm test` (Vitest; tests use a temp data folder through `JOBNEST_DATA_DIR`)

## Stack

**Python engine** (scraping)

- Python 3.12, managed with `uv`
- Key deps: `python-jobspy`, `geopy`, `pandas`
- Dev deps: `pytest`, `pytest-mock`
- Scraping: `src/jobnest/scrape/job_scraper.py` and `src/jobnest/scrape/geocoder.py`. Job identity, upsert and lifecycle live in `src/jobnest/jobs/`. File locking and atomic writes live in `src/jobnest/storage/`.
- Launchers. `jobnest` runs `src/jobnest/launcher.py` for setup, server management, scrape, and query. `main.py` calls `src/jobnest/cli.py`. `mcp_server.py` calls `src/jobnest/agent/mcp_server.py` (read-only Python MCP fallback with `search_jobs`). The full MCP server lives in `web/mcp/` (`web/dist/jobnest-mcp.mjs`).
- Saved job queries: `src/jobnest/jobs/query.py` (filters and `--json` over `jobs.csv`)
- Direct company boards: `src/jobnest/scrape/ats.py` (Greenhouse, Lever, Ashby and Workday adapters), `main.py --company provider:board[:Name]`

**Web app** (`web/`)

- Next.js, TypeScript, App Router
- shadcn/ui, Tailwind CSS
- Vitest (unit tests in `web/tests/`)
- pnpm
- Data: flat files under `data/{profile}/`

## Git Workflow

- Conventional commits: `feat:`, `fix:`, `refactor:`, `docs:`
- Work on `dev`. Keep commits focused and green. Changes to `main` require the owner's approval.
