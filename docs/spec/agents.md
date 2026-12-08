# Agent surface

Agents reach saved data through three entry points. Only the Node MCP server writes.

## Node MCP server

`cd web && pnpm mcp:build` bundles `web/mcp/` into a self-contained stdio server at `web/dist/jobnest-mcp.mjs`. It calls `web/server/` directly, so it follows the web app status-log, lock and path-safety rules. Input schemas are in `web/mcp/tools/`.

Before dispatching a tool call, the server returns `invalid_argument` for missing required arguments, wrong argument types, or undeclared arguments.

```
node <repo>/web/dist/jobnest-mcp.mjs [--profile <name>] [--data-dir <path>]
```

`--flag=value` also works. Data folder: `--data-dir`, then `JOBNEST_DATA_DIR`, then `<repo>/data` relative to the bundle. Profile per call: the `profile` argument, then `--profile`, then the sole existing profile; with several profiles and neither set, profile tools require one. The web cookie is independent.

Run `uv run jobnest setup` (or `uv run python scripts/dev.py mcp-setup` standalone) to rebuild the bundle and register `jobnest` with installed `agy`, `claude`, `codex`, and `pi` clients found on PATH, passing the absolute bundle path without a profile flag. Claude uses `--scope local`, Codex writes `.codex/config.toml`, Pi uses `-l` (`.pi/mcp.json`), and both repo-local files are excluded via `.git/info/exclude` so git stays clean; `agy` uses its user-level config. Add `--dry-run` to `dev.py mcp-setup` to preview the build and registration steps. If no clients are found, setup still builds the bundle.

For manual registration, use your client's configuration format. For example, this configuration pins a profile.

```json
{ "mcpServers": { "jobnest": { "command": "node", "args": ["<repo>/web/dist/jobnest-mcp.mjs", "--profile", "<name>"] } } }
```

| Tool | Contract |
|---|---|
| `list_profiles` | Profile names and the configured default |
| `search_jobs` | Filter saved jobs; 50 rows by default, max 500; rejects invalid filter values with `invalid_argument`; omits descriptions, duplicates and skipped jobs by default |
| `get_job` | Full row, submitted-resume state, and submitted-cover-letter state |
| `update_job_status` | Writes status and history; `untriaged` clears it |
| `attach_documents` | Freeze the supplied document versions before updating either attachment. If the second attachment write fails, restore the first. Null clears that attachment and omitted fields keep their current values. The top-level `changed` is true when either attachment is added, replaced, or cleared. Each attachment reports its own change |
| `get_resume_fit` | The same ranked resumes, matched terms, and keyword gaps as the job match API |
| `add_job` | Add a manual job with optional URL, location, description, and initial status. Identity uses the slugified company and title, with a URL hash suffix when supplied. Returns `existing: true` for a matching saved job without writing another row |
| `run_scrape` | Start the shared runner using a keyword, location, and optional result limit for this run. Returns `started: false` with `reason: "already_running"` if the profile is busy |
| `scrape_status` | Latest run status and completed/total search pairs |
| `list_applications` | Canonical tracked jobs by default, or jobs matching an explicit status. Each attachment includes its tag, version, and Changed flag |
| `list_resumes` | Metadata, optional snapshots |
| `read_resume` | Metadata and text for a tag |
| `fork_resume` | New tag pinned to a locked parent snapshot (locks the parent if needed); text defaults to the parent's |
| `save_resume_text` | Save text for an unlocked tag |
| `lock_resume` | Create or reuse a versioned snapshot |
| `export_resume` | Text and suggested filename for the live tag or selected version. Includes the existing original PDF as base64 when the selected version still uses that PDF |
| `list_cover_letters` | Metadata in a profile, optionally filtered by `job_id` |
| `read_cover_letter` | Metadata and Markdown text for a tag's current or frozen version |
| `create_cover_letter` | Create a cover letter with non-blank Markdown and optional metadata. Supplied job and resume references must exist in the target profile |
| `save_cover_letter` | Save Markdown text and optional metadata for a tag |
| `lock_cover_letter` | Freeze the current version as an immutable snapshot |
| `export_cover_letter` | Exact live or frozen Markdown with the suggested filename. The current version number works before a snapshot exists |

Status history, resume, and cover-letter rules are those in [web.md](web.md).

The `tailor-resume` and `draft-cover-letter` skills use these tools to assess job fit, save tailored resume forks, and draft cover letters through MCP.

## Python query CLI and MCP fallback (read-only)

- `uv run python -m jobnest.jobs.query --save_path <jobs.csv>` (`src/jobnest/jobs/query.py`) filters by text, status, city, country, site, work mode, seniority and employment type. Skipped rows are hidden unless `--include-archived` or a status filter asks for them. Sorted by board date then last sighting, newest first; `--limit` caps rows; `--json` prints JSON, default is a table.
- `uv run python mcp_server.py --save_path <jobs.csv>` runs a minimal stdio server with one tool, `search_jobs`, same filters, JSON text result. Use it when Node and the web bundle are unavailable. It reads one CSV and never writes.
