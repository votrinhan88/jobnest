# JobNest Design Decisions

This record captures JobNest's durable design decisions and why they were made. See [the specification](SPEC.md) for current architecture, behavior, and data contracts.

## Data and storage

- **Local flat files.** Each profile owns its files, with jobs stored in `jobs.csv`. The app runs on localhost without a database or authentication, so users can inspect and back up their search data with ordinary file tools.
- **Stable job identity.** A scraped job ID combines a company/title slug with a short hash. Once assigned, `job_id` is immutable because application history and resume submissions refer to it.
- **Incremental upsert.** A scrape adds jobs and refreshes existing postings while preserving `status`, `status_updated_at`, `location`, and `job_id`. This protects application state, standardized locations, and existing references. `--overwrite` is the only scrape path that replaces the dataset.
- **Shared CSV contract.** `schema/jobs.json` defines the column order and facet enums for Python and TypeScript. Cells stay strings so blanks remain distinct from zero. Writers fill missing optional columns, and readers reject missing required columns so old files remain usable and malformed files surface clearly.
- **In-house CSV parser.** The web app handles quoted commas, embedded newlines, escaped quotes, and common line endings in its own parser. This keeps the dependency surface small while preserving compatibility with Python output.

## Scrape engine

- **One scrape per profile.** Manual and scheduled runs share a runner, and PID locks coordinate overlap with CLI scrapes. Stale locks can be reclaimed after a process dies. A separate write lock coordinates Python and Node CSV changes, and atomic replacement keeps readers from seeing partial writes.
- **Recoverable runs.** The runner records failed launches and avoids late writes to a removed profile. Profile rename and deletion are blocked during active scrapes, keeping run output tied to the profile that started it. Schedules run inside the web server so local scheduling requires no separate service.
- **Validated inputs.** Scrape configuration limits sources to supported boards and validates company board identifiers. CLI text arguments stay literal unless an explicit file flag is used, which prevents config values from accidentally reading local files into scrape output.
- **Shared LinkedIn pacing.** LinkedIn workers in one scrape process share an adaptive request gate with backoff and a bounded retry. This reduces simultaneous requests when LinkedIn throttles the process while other sources keep running.
- **Direct company boards.** Adapters for Greenhouse, Lever, Ashby, and Workday map board feeds to the shared job schema. Each configured board is fetched once per run, independent of keyword searches, so users can follow employers across roles. A failure on one board leaves the other sources available.
- **Google Jobs disabled.** JobNest excludes it because the upstream JobSpy integration cannot retrieve usable results from the JavaScript-rendered listings. See [JobSpy issue #284](https://github.com/speedyapply/JobSpy/issues/284).
- **Deterministic facets.** The engine stores location and job facets so the CLI and web app filter the same data. Source metadata takes precedence over conservative text rules, and ambiguous values can stay blank.

## Jobs and applications

- **Free-flowing statuses.** Any valid status can move to any other, including back to untriaged. Undo restores the prior status and timestamp, so mistakes and reopened applications can be corrected without a forced pipeline.
- **Separate status history.** `status_log.jsonl` records application movement and compacts history on backward moves. The CSV holds current state, and the side file gives history views the transitions they need without expanding the job schema.
- **User-directed review.** JobNest leaves job ordering to user-selected sorts and filters and avoids generic job scores. Review surfaces show posting observations and resume evidence so users can make their own decisions.

## Resumes

- **Originals and working text are separate.** The library keeps the imported original and lets users edit working text independently.
- **Locks create versions.** Edits stay in the live resume until a lock freezes a read-only snapshot. The first edit after a lock starts the next version. Forks and submissions can then refer to the exact text that existed at that point.
- **Forks pin parent snapshots.** A fork has its own editable text and takes parent updates through an explicit three-way merge against its pinned base. Section-aware merging can preserve independent edits when headings move, and unresolved conflicts require a user decision before the fork changes.
- **Per-application tailoring.** Reusable role forks hold relevant evidence, and application forks let users adapt wording and emphasis while preserving factual claims. Attaching a resume freezes the submitted version and keeps the record in `submitted.json`, so later edits preserve what was sent.
- **Recoverable deletion and restore.** Removing snapshots and removing descendant forks are independent choices. Serialized mutations and journaled trash operations protect lineage during deletion and restore. Submission records survive removal of the frozen copy and show when it is unavailable.

## Cover letters

- **Linear versions per letter.** A sibling library keeps each letter's live text and frozen versions in one folder. Cover-letter submissions pin those versions through a separate index so they can track the exact text independently of the resume fork tree.
- **Agent-first drafting via MCP.** The `draft-cover-letter` skill drafts letters and saves them through MCP for review and export in the app.

## Agent surfaces

- **Read-only Python fallback.** `mcp_server.py` exposes `search_jobs` over stdio using the same query logic as the CLI. This keeps basic saved-job discovery available from the Python environment.
- **Bundled Node MCP server.** The server in `web/mcp/` exposes workspace tools over stdio and reuses `web/server/` for domain operations. It can run independently of Next.js while sharing validation and storage behavior with the app.
- **Semantic search deferred.** Text search and deterministic filters cover the current workflow. Future semantic search must run locally and keep resume and application data on the machine.

## Repository and tooling

- **Single repository, no Docker.** The Python engine and Next.js app share a repository so storage and integration changes can land together. The local workflow uses the native toolchains and avoids container upkeep. The [MIT license](../LICENSE) permits reuse under simple terms.
- **Enforced module boundaries.** `src/jobnest/` contains the engine. In the web app, `web/app/` composes routes and features, `web/features/` holds independent feature code, `web/shared/` holds reusable code, and `web/server/` owns file and subprocess access. ESLint enforces import boundaries, including keeping server modules out of client code.
- **Isolated tests.** Tests use synthetic inputs and temporary data paths to protect real profiles and keep checks independent of live boards and local caches.
