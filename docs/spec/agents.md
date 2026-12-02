# Agent surface

Agents reach saved data through three entry points. Only the Node MCP server writes.

## Node MCP server

`cd web && pnpm mcp:build` bundles `web/mcp/` into a self-contained stdio server at `web/dist/jobnest-mcp.mjs`. It calls `web/server/` directly, so it follows the web app status-log, lock and path-safety rules. Input schemas are in `web/mcp/tools/`.

```
node <repo>/web/dist/jobnest-mcp.mjs [--profile <name>] [--data-dir <path>]
```

`--flag=value` also works. Data folder: `--data-dir`, then `JOBNEST_DATA_DIR`, then `<repo>/data` relative to the bundle. Profile per call: the `profile` argument, then `--profile`, then the sole existing profile; with several profiles and neither set, profile tools require one. The web cookie is independent.

Client config:

```json
{ "mcpServers": { "jobnest": { "command": "node", "args": ["<repo>/web/dist/jobnest-mcp.mjs", "--profile", "<name>"] } } }
```

| Tool | Contract |
|---|---|
| `list_profiles` | Profile names and the configured default |
| `search_jobs` | Filter saved jobs; 50 rows by default, max 500; omits descriptions, duplicates and skipped jobs unless the status filter asks for skipped |
| `get_job` | Full row and submitted-resume state |
| `update_job_status` | Writes status and history; `untriaged` clears it |
| `list_resumes` | Metadata, optional snapshots |
| `read_resume` | Metadata and text for a tag |
| `fork_resume` | New tag pinned to a locked parent snapshot (locks the parent if needed); text defaults to the parent's |
| `save_resume_text` | Save text for an unlocked tag |
| `lock_resume` | Create or reuse a versioned snapshot |

Status history and resume rules are those in [web.md](web.md).

## Python query CLI and MCP fallback (read-only)

- `uv run python -m jobnest.jobs.query --save_path <jobs.csv>` (`src/jobnest/jobs/query.py`) filters by text, status, city, country, site, work mode, seniority and employment type. Skipped rows are hidden unless `--include-archived` or a status filter asks for them. Sorted by board date then last sighting, newest first; `--limit` caps rows; `--json` prints JSON, default is a table.
- `uv run python mcp_server.py --save_path <jobs.csv>` runs a minimal stdio server with one tool, `search_jobs`, same filters, JSON text result. Use it when Node and the web bundle are unavailable. It reads one CSV and never writes.
