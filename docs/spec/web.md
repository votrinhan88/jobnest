# Web app

Next.js App Router, TypeScript, shadcn/ui, Tailwind, pnpm. Fonts are self-hosted (`next/font/local`). The root route redirects to `/profile`. Pages: Scrape, Jobs, Resume, Applications, Archived, Statistics, Profile, plus `/jobs/[jobId]/review` and `/resume/merge`.

## Layers

- `web/app/`: pages, layouts, styles and API routes (`web/app/api/` is the route list of record). `web/features/`: domain UI and logic. `web/shared/`: reusable UI, pure helpers, types. `web/server/`: the only layer that touches `data/` and spawns Python.
- Pages import features and shared; server-side app code may import `web/server/`. Features reach the server through app APIs, import shared code, and never import one another. Shared never imports features or server. Client code never imports server modules.
- `web/mcp/` imports `web/server/` and `web/shared/`, never `app`, `features`, `web/server/profile.ts` or `next/*`.
- Pure view logic lives outside components: `web/shared/lib/jobs-view.ts`, `web/features/statistics/lib/`, `web/features/applications/lib/gantt.ts`.
- Colors are tokens in `web/app/styles/tokens.css` (status colors as `--status-<name>`). Theme is in localStorage `theme`; System removes `data-theme`.
- `pnpm test` runs all tests; `pnpm test:quick` runs affected ones.

## Profiles

- A profile is a campaign (roles, locations, CV) at `data/{profile}/`. The active one is the HTTP-only `active_profile` cookie. None exists by default; creating one switches to it.
- `getActiveProfile()` trusts the cookie only for a valid name (`[a-zA-Z0-9_-]{1,64}`, no Windows reserved names) whose folder exists; else the first profile alphabetically, or `null`. It never writes the cookie.
- Every helper in `web/server/profile-paths.ts` throws on an invalid name and checks containment in the data folder.
- Rename is a folder rename; delete switches to the next profile or clears the cookie. Schedules follow both. Mutating routes return 400 without a profile.

## Status model

- Order: `""` (untriaged), `shortlisted`, `applied`, `interview`, `offer`, `accepted`, `rejected`, `skipped` (`web/shared/lib/status.ts`). Any status moves to any other, including `""`; no confirmation, undo is the safety net.
- Active: shortlisted to offer. Archived: accepted, rejected, skipped. Tracked (in Applications): not empty and not skipped. Skipped rows live on Archived.
- New is not a status: `isNew` is true when `first_seen_at` equals the newest `last_seen_at` in the CSV (`web/shared/lib/lifecycle.ts`). Stale: unseen over 14 days. Closed: `closed_at` set.
- `status_log.jsonl` lines are `{"job_id","from","to","at"}`, written by `PATCH /api/jobs/[jobId]` and MCP `update_job_status`. A forward move appends. A backward move (and undo) cuts the job's steps after the last arrival at the target; with no earlier arrival it records one step from Scrape; returning to untriaged clears its history. `at` is the stored `status_updated_at`. Readers skip corrupt lines and compact legacy logs (`web/server/status-log.ts`). The engine never reads it.
- `useChangeStatus` (`web/shared/ui/use-change-status.ts`) keeps the previous `status` and `status_updated_at` so Undo restores them.

## Scrape config and runs

- `scrape_config.json` is validated by `validateConfig` (`web/server/config.ts`): a bad field takes its default and adds an error; `writeConfig` writes nothing when any error exists and `PUT /api/scrape/config` returns 400. Defaults and ranges: read `config.ts`.
- `companies`: `provider:board[:Name]` entries (see [engine](engine.md)); malformed ones are dropped with an error. `providers`: ticked ATS providers; `--company` is passed only for ticked ones, so a board stays saved while its provider is off.
- `schedule`: cron or `null`, rejected while `job` is empty. One `node-cron` task per profile, registered at startup (`web/instrumentation.ts`) and on config save, using the same `startScrape`; skipped when a run is active.
- `backfill_descriptions`: after a scrape the web app fills missing LinkedIn descriptions one at a time via `--list_missing_descriptions` and `--fetch_description_for <job_id>`. Waits follow 60, 120, 300, 600 s with a 0.7 to 1.3 random factor; blocked results climb, other outcomes reset. A new scrape stops the loop. A server restart discards live state.
- The UI polls status every 5 s and the log every 1 s while running; progress is the latest `[completed/total]` log line.

## Page contracts

- Scrape: config saves debounce (800 ms) and flush before a run.
- Jobs: shows every status. Search matches title, company, location, region and display location. Filters are OR within a group, AND across groups. Salary sort compares the raw top of range. Add job posts to `POST /api/jobs`: `site = manual`, empty lifecycle times (so the latest-crawl time does not move), then `scripts/normalize_job.py` (30 s limit; failure leaves the row as typed).
- Job dialog (`web/shared/ui/job-dialog.tsx`, shared with Applications) shows lifecycle facts and the attached resume (`PUT /api/jobs/[jobId]/submitted`). Posting evidence is factual (board date versus first sighting), never a verdict on the employer.
- Applications: tracked rows in Kanban, Table and Gantt. A Kanban drop changes status after the PATCH returns, with an undo toast.
- Archived: skipped canonical rows; Restore sets status to `""`.
- Statistics: the Sankey is built from the compacted status log; moving back from Rejected or Skipped resets the path to Scrape then target so counts stay conserved.
- Profile: create, switch, rename, delete (inline confirm), Autosave switch.

## Resume library

Per profile at `resume-library/{tag}/` with `original.<ext>`, `text.txt`, `meta.json`. Logic in `web/server/resumes/`; pure rules in `web/shared/lib/resumes/`.

- Tag: kebab-case, one resume per tag. Import under an existing tag is 409; tags ending `-v` plus digits are reserved (422). Import takes `.pdf`, `.tex`, `.md`, `.txt` up to 5 MB, or pasted text. The original is never changed by edits.
- Lock creates a read-only snapshot `{tag}-v{N}`; locking identical text adds nothing. The first save after a lock starts version N+1. Unlock removes one snapshot, never live text, and is refused (409) while a fork pins it.
- Fork: `meta.json` `parent` is a pinned snapshot tag; forking locks the parent first. A parent update does not move children until Update.
- Update: three-way line merge (base is the pinned snapshot), then a section merge on conflict (see DESIGN-DECISIONS, Section-Aware Fork Merge). A conflict leaves the fork unchanged and links to `/resume/merge?tag=<fork>`; `POST /api/resumes/[tag]/resolve` recomputes under the lock and rejects stale hashes (409) and invalid picks (422). "Update forks" runs parents first; conflicting forks stay pinned.
- All graph and text mutations share one file-backed lock per profile (`mutation-lock.ts`); analysis releases it while waiting for the model and rechecks before saving.
- Delete moves folders to `.trash` (last 10). Delete and restore write a recovery journal and roll back on handled failures; `recoverPendingTrash(profile)` runs only when called, never at startup. A changed removal set returns 409. Saved analyses for removed tags are deleted; submission records stay, marked unavailable. Rename moves snapshots, children, analyses and submissions.
- Fit analysis and convert (`web/server/analysis.ts`): `LLM_BASE_URL` (OpenAI-compatible; `LLM_MODEL`, optional `LLM_API_KEY`) wins over `ANTHROPIC_API_KEY` (`ANTHROPIC_MODEL` overrides the default). Full job and resume text, including contact details, is sent after a size confirmation; with no provider the UI shows a notice and no button. Results save to `analysis/{jobId}--{tag}.json` and show out of date when either input hash changes. The model never edits a resume; Apply replaces one exact line only when it appears once (409 otherwise).
- Autosave is per profile, runs 5 s after the last edit, never while locked or in parallel.

## API rules

Read route files under `web/app/api/` for exact bodies. Cross-cutting rules:

- `GET /api/jobs` omits `description` and duplicate rows; `GET /api/jobs/[jobId]` includes the description.
- `PATCH /api/jobs/[jobId]` takes `{ status, status_updated_at? }`; 422 for an unknown status or bad timestamp.
- `POST /api/scrape/run` returns 202, 409 when a run is active, 400 without a profile or with empty `job`.

## UI rules

- No explanatory prose in the UI (AGENTS.md). Destructive actions confirm inline in the row, never `window.confirm`; the one exception is leaving unsaved resume edits.
- Descriptive icons take the adjective as tooltip; actionable icons take the verb and keep it as accessible name.
- Pressable controls are at least 44 px on touch; at 768 px and below the nav collapses and Jobs rows render as cards.
- A primary button is the view main commit action; Danger is destructive.
