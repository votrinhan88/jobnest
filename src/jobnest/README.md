# Python engine

The engine collects, normalizes and merges jobs into CSV. The CLI and web
runner use the same scraper.

| Path | Responsibility |
| --- | --- |
| `src/jobnest/cli.py` | Parse scrape options and dispatch engine commands |
| `src/jobnest/paths.py` | Resolve the repository root and shared paths |
| `src/jobnest/scrape/` | Run scrapes, fetch descriptions, geocode and track source health |
| `src/jobnest/jobs/` | Match and merge rows, derive facets, track lifecycle and query saved jobs |
| `src/jobnest/storage/` | File locking and atomic writes |
| `src/jobnest/agent/` | Serve read-only job queries over MCP stdio |

`JobScraper` lives in `src/jobnest/scrape/job_scraper.py` and uses the
identity, upsert and lifecycle mixins in `src/jobnest/jobs/`.

Run the launchers from the repository root.

```sh
uv run python main.py --help
uv run python mcp_server.py --help
```

See the [engine spec](../../docs/spec/engine.md) for data flow and invariants.

