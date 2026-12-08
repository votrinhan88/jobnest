# Web app

Next.js App Router, TypeScript, shadcn/ui, Tailwind, pnpm. Fonts are self-hosted (`next/font/local`). The root route redirects to `/profile`. Pages: Scrape, Jobs, Resume, Cover letter, Applications, Archived, Statistics, Profile, plus `/jobs/[jobId]/review`, `/resume/merge`, and `/cover-letters/[tag]`.

## Launcher

- `uv run jobnest setup` checks for Node and pnpm, installs web dependencies, builds the production app and MCP bundle, and registers MCP clients. `--no-mcp` skips registration. `--demo` seeds a fictional profile.
- `uv run jobnest` defaults to `open`, which starts the production server and builds the app if `web/.next/BUILD_ID` is missing. It opens the browser when the server is ready unless `--no-browser` is set. `--dev` selects the development server.
- The launcher uses the first free port on `127.0.0.1` from 3000 through 3099. An explicit `--port` must be available when starting a new server.
- The launcher tracks the PID, port, mode, URL, and start time in `data/.server.json` (under `JOBNEST_DATA_DIR` when set). It reuses a tracked instance in the same mode if the PID is alive and the port responds. Run `uv run jobnest stop` before switching modes.
- `--background` (or `-d`) detaches the server and writes its output to `data/.server.log` (under the same data directory). `uv run jobnest status` reports the tracked server state and `uv run jobnest stop` terminates the tracked server and clears its state.
- `paseo.json` defines `scripts.web` as a service with port 3000 and command `uv run jobnest --no-browser`.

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

- `scrape_config.json` is validated by `validateConfig` (`web/server/config.ts`): a bad field takes its default and adds an error; `writeConfig` writes nothing when any error exists and `PUT /api/scrape/config` returns 400. Supported `site_name` boards are `linkedin`, `indeed`, `glassdoor`, `zip_recruiter`, `seek`, `bayt`, `naukri`, `bdjobs`, and `hellowork` (default `["linkedin", "indeed", "glassdoor"]`; `google` is dropped as unsupported). Other defaults and ranges: read `config.ts`.
- `companies`: `provider:board[:Name]` entries (see [engine](engine.md)); malformed ones are dropped with an error. `providers`: ticked ATS providers; `--company` is passed only for ticked ones, so a board stays saved while its provider is off.
- `schedule`: cron or `null`, rejected while `job` is empty. One `node-cron` task per profile, registered at startup (`web/instrumentation.ts`) and on config save, using the same `startScrape`; skipped when a run is active.
- `backfill_descriptions`: after a scrape the web app fills missing LinkedIn descriptions one at a time via `--list_missing_descriptions` and `--fetch_description_for <job_id>`. Waits follow 60, 120, 300, 600 s with a 0.7 to 1.3 random factor; blocked results climb, other outcomes reset. A new scrape stops the loop. A server restart discards live state.
- The UI polls status every 5 s and the log every 1 s while running; progress is the latest `[completed/total]` log line.

## Page contracts

- Scrape: config saves debounce (800 ms) and flush before a run.
- Jobs: shows every status. Search matches title, company, location, region and display location. Filters are OR within a group, AND across groups. Salary sort compares the raw top of range. Add job posts to `POST /api/jobs`: `site = manual`, empty lifecycle times (so the latest-crawl time does not move), then `scripts/normalize_job.py` (30 s limit; failure leaves the row as typed).
- Job dialog (`web/shared/ui/job-dialog.tsx`, shared with Applications) is a compact quick-view (640 px max, 85 dvh max height, scrolling body with fixed header and footer). Header shows title link, company, one summary line (`location · job type · level`, including Remote and omitting empty parts), and salary. Body order is Status, Resume fit block, Documents (Resume and Cover letter typeaheads via `PUT /api/jobs/[jobId]/submitted` and `/api/jobs/[jobId]/cover-letter`), and a muted `Source · Posted` line with a `Details` disclosure (collapsed by default, reset per job) holding First seen, Last seen (Closed/Stale badge), Closed reason, Board date note (factual: board date versus first sighting, never a verdict on the employer), and Industry. Footer holds triage and status controls on the left and `Apply directly` on the right when `job_url_direct` is valid HTTP(S).
- Applications: tracked rows in Kanban, Table and Gantt. A Kanban drop changes status after the PATCH returns, with an undo toast. At 768 px and below, Kanban stacks as collapsible per-status sections (first non-empty open) with compact 2-line cards. Table stacks the title above the company with status and actions on the right, puts Location, Applied and Salary on a wrapped line below, and offers a Sort select and direction toggle. Gantt sizes to its container via ResizeObserver (minimum 4 px/day) with `30d`, `90d` (default) and `All` range chips that clamp crossing bars at the edge, stacking labels above full-width tracks on mobile. Gantt job titles open the shared job dialog.
- Archived: skipped canonical rows; Restore sets status to `""`.
- Statistics: the Sankey is built from the compacted status log; moving back from Rejected or Skipped resets the path to Scrape then target so counts stay conserved.
- Profile: create, switch, rename, delete (inline confirm), Autosave switch.

## Resume library

Per profile at `resume-library/{tag}/` with `original.<ext>`, `text.txt`, `meta.json`. Logic in `web/server/resumes/`; pure rules in `web/shared/lib/resumes/`.

- Tag: kebab-case, one resume per tag. Import under an existing tag is 409; tags ending `-v` plus digits are reserved (422). Import takes `.pdf`, `.tex`, `.md`, `.txt` up to 5 MB, or pasted text. The original is never changed by edits.
- Lock creates a read-only snapshot `{tag}-v{N}`; locking identical text adds nothing. The first save after a lock starts version N+1. Unlock removes one snapshot, never live text, and is refused (409) while a fork pins it.
- Fork: `meta.json` `parent` is a pinned snapshot tag; forking locks the parent first. A parent update does not move children until Update.
- Update: three-way line merge (base is the pinned snapshot), then a section merge on conflict (see [resume design decisions](../DESIGN-DECISIONS.md#resumes)). A conflict leaves the fork unchanged and links to `/resume/merge?tag=<fork>`; `POST /api/resumes/[tag]/resolve` recomputes under the lock and rejects stale hashes (409) and invalid picks (422). "Update forks" runs parents first; conflicting forks stay pinned.
- All graph and text mutations share one file-backed lock per profile (`mutation-lock.ts`).
- Delete moves folders to `.trash` (last 10). Delete and restore write a recovery journal and roll back on handled failures; `recoverPendingTrash(profile)` runs only when called, never at startup. A changed removal set returns 409. Submission records stay, marked unavailable. Rename moves snapshots, children and submissions.
- Autosave is per profile, runs 5 s after the last edit, never while locked or in parallel.
- The editor's Link job action uses the shared job picker and `PUT /api/jobs/[jobId]/submitted`. It freezes the current saved resume and attaches the snapshot to the selected application. The Jobs menu lists linked applications, and the job dialog can clear an attachment.

## Cover letters

- Per profile, `cover-letters/{tag}/` holds `meta.json`, live UTF-8 Markdown in `text.md`, and frozen copies in `versions/v{N}.md`. Tags use the shared kebab-case rules. Formats are `standard` and `selection-criteria`. Job and resume links are optional.
- Mutations share the profile's `cover-letters/.mutation.lock`. Letters start at version 1. Lock freezes the current text and hash. Re-locking that live version is a no-op. The first changed save after locking advances the live version by one. Unlock removes only the selected frozen copy and preserves the live version number.
- `submitted_cover_letters.json` maps job IDs to `{ tag, version, textHash, at }`. Attaching freezes the current version. Renaming moves the letter and updates its submission tags. Pinned copies block unlock, and any pin blocks deletion unless forced deletion also clears those references. Setting a job to `applied` leaves attachments untouched.
- `GET /api/cover-letters` lists metadata, optionally filtered by `jobId`. `POST` creates a letter and returns 201. On `/api/cover-letters/[tag]`, `GET` returns metadata and live text, `PUT` saves text, `PATCH` edits metadata or renames, and `DELETE` removes the letter with optional `?force=true`.
- `POST /api/cover-letters/[tag]/lock` freezes the live version. `DELETE` unlocks the recorded lock or the version in `?version=N`. `GET /api/cover-letters/[tag]/versions/[version]` reads frozen text.
- On `/api/jobs/[jobId]/cover-letter`, `GET` returns the submission and whether the live hash differs, `PUT` attaches by tag, and `DELETE` detaches. Routes return 400 for invalid input or a missing active profile, 404 for missing resources, and 409 for a duplicate tag or a pinned removal (`in_use`).
- Resume and Cover letters render through the shared `DocumentLibraryPage` shell (`web/shared/ui/document-library-page.tsx`): identical 400 px / 1 fr split layout, Create button and `?q=` filter bar, inline first-create form and subsequent create drawer, `Recently deleted` trash disclosure, selection styles, detail header, inline rename, delete confirmation, editor panes, and paginated A4 preview. The editor splits at 700 px and stacks below it. Both libraries use `DocumentTable` and the shared `documentTagColumn`, `documentDateColumn` (`Imported`, formatted with `formatPostedDate`), and `documentVersionColumn` factories with no per-row action column; Resume adds its fork graph column (root in lane 0; the branch with the newest import continues its parent's lane; side branches are ordered by recency and bend once, at the parent's row). At 768 px and below the rows become cards with a Sort by control. Both filter by tag. The first matching document opens by default when the previous selection is outside the filter. Both Resume and Cover letter headers link to the job review page using the linked job's company and title (with `(+N)` when a resume links to multiple jobs); in edit mode, `DocumentHead` places title, version, save status, and linked job on one line ahead of the right-aligned actions.
- `/cover-letters?newFor=<jobId>` opens Create with the job already linked. Create asks for Tag and uses the standard starter (`web/features/cover-letters/lib/templates.ts`). The Link job action uses a job select, with None to unlink.
- `/cover-letters/[tag]` opens the live editor or opens read-only if the live version is locked. Edit on a locked live version confirms starting the next version. The version selector opens frozen text read-only and returning to live preserves any draft. The library's View link opens the selected frozen version via `?version=N`. The Back button returns to the selected letter in the library. More actions contains Save (Ctrl+S) and Lock or Unlock in edit mode. Resume and Cover letters share save status labels, profile autosave settings and a five-second debounce. Autosave pauses while the live version is locked.
- Open resume and cover letter views check the document on focus, when the tab becomes visible, and every four seconds while visible. The detail routes use an ETag based on metadata and the text file's stat so unchanged checks skip reading the text. Remote edits refresh clean drafts and the selected library row. Dirty drafts keep their text and pause saving when a conflict is detected. Reload discards the draft and applies the detected update. Frozen cover letter text and submitted attachment versions stay pinned.
- Export is the first Resume detail action in library and edit views and is available once the preview loads. Text previews print as shown, including unsaved edits. The PDF viewer prints its embedded file when the browser permits frame access and opens the file in a new tab otherwise.
- Delete moves the entire letter folder into the profile's `cover-letters/.trash/`. The library and editor share the inline confirmation. If delete returns `in_use`, Delete anyway (`?force=true`) clears submitted attachments. Restoring the folder recovers metadata, live text and frozen versions. Cleared attachments stay cleared. Unlock refused with `in_use` reports "Attached to an application."
- `GET /api/cover-letter-trash` lists deleted letters as `{ entries: [{ id, tags, deletedAt }] }`. `POST /api/cover-letter-trash/[id]/restore` returns `{ tags }`, or 409 when an active letter already uses the tag. The trash routes use their own namespace so `trash` remains a valid letter tag. The library shows these entries in Recently deleted.
- The shared sheet measures and paginates Markdown for preview and browser printing, supporting `#`–`####` headings, unordered/nested/ordered lists, blockquotes, `---`/`***` horizontal rules, `\vspace` (`\vspace{<n>pt|mm|px}`) vertical spacers, `\pagebreak`, ` :: ` split rows, hard line breaks (trailing `\` or two spaces), backslash escapes, and nested links and inline formatting. Cover letters use 20 mm top and bottom margins and 22 mm sides. Export uses the displayed version and suggests the PDF filename `Cover-Letter-<tag>`.
- The job dialog uses the same tag typeahead for Resume and Cover letter. Both New buttons pass `prefill=<role-company>` (the job title and company run through `normalizeTag`), which prefills the Tag field on `/resume?create=1` and `/cover-letters?newFor=<jobId>`. Choose a document to attach it or choose None to detach it. Attachments show their version, an Open button when available, and Changed when applicable. When a ranked match is available, Resume fit shows the score and progress bar, the best tag, up to five missing keyword chips, and an Open resume review button. The review page header links the attached letter.
- A new resume can be linked to a job after creation.

## API rules

Read route files under `web/app/api/` for exact bodies. Cross-cutting rules:

- `GET /api/jobs` omits `description` and duplicate rows; `GET /api/jobs/[jobId]` includes the description.
- `PATCH /api/jobs/[jobId]` takes `{ status, status_updated_at? }`; 422 for an unknown status or bad timestamp.
- `POST /api/scrape/run` returns 202, 409 when a run is active, 400 without a profile or saved keywords.

## UI rules

- No explanatory prose in the UI (AGENTS.md). Destructive actions confirm inline in the row, never `window.confirm`; the exception is leaving unsaved document edits.
- Descriptive icons take the adjective as tooltip; actionable icons take the verb and keep it as accessible name.
- Pressable controls are at least 44 px on touch; at 768 px and below the nav collapses and Jobs rows render as cards.
- A primary button is the view main commit action; Danger is destructive.

## Workspace MCP

The [MCP tool list](agents.md#node-mcp-server) defines the agent-facing contracts. The web routes and MCP share server functions for manual job creation, resume fit, document attachment, resume downloads, and scrape runs and progress. MCP scrape parameters apply to the current run while other settings come from the profile's saved configuration.

Application listings use the same Changed checks as the job dialog. Resume export returns the selected version's saved text and can include its stored original PDF. Cover letter export uses the same filename base as browser printing with a `.md` extension.
