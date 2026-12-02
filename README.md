<div align="center">

<img src="web/app/icon.svg" width="72" height="72" alt="JobNest logo" />

# JobNest

**Job boards come and go. Your search history should not.**

JobNest is a local-first job-search workspace. Scrape LinkedIn, Indeed, ZipRecruiter and Glassdoor into one deduplicated list, review jobs, track applications, and manage resumes on your machine.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](#license)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

</div>

---

<table>
<tr>
<td width="25%" valign="top">
<h3 align="center">Scrape</h3>

Run searches across several boards, titles and locations. Results merge into one CSV with duplicates removed and locations standardized.

</td>
<td width="25%" valign="top">
<h3 align="center">Review</h3>

Sort and filter the job list. LinkedIn descriptions are fetched on demand or in the background.

</td>
<td width="25%" valign="top">
<h3 align="center">Track</h3>

Move each application through Kanban, Table and Gantt views. Any status to any status, with undo.

</td>
<td width="25%" valign="top">
<h3 align="center">Resumes</h3>

Lock versions, fork one per role, and update from the parent with a section-aware merge.

</td>
</tr>
</table>

> **Note:** Google Jobs is unavailable ([JobSpy#284](https://github.com/speedyapply/JobSpy/issues/284)). Glassdoor works, but Cloudflare can still block a run.

## Setup

**Requires [uv](https://docs.astral.sh/uv/getting-started/installation/) (it installs Python 3.12 for you). The web app also needs Node.js 22 or newer and [pnpm](https://pnpm.io/installation) 11.**

```bash
uv sync
cd web && pnpm install
```

Try the web app without a scrape:

```bash
uv run python scripts/seed_demo.py .   # fictional "demo" profile in data/demo/
cd web && pnpm dev                     # http://127.0.0.1:3000 (the next free port if 3000 is taken)
```

The app has no login and no database. It reads and writes flat files in `data/<profile>/`. Run it on your own computer only. Do not expose it to a network. See [SECURITY.md](SECURITY.md).

## Usage

```bash
# Basic search
uv run python ./main.py --job "Data Scientist" --location "Australia"
# Multiple jobs and locations
uv run python ./main.py --job "Data Scientist" "ML Engineer" --location "Australia" "Vietnam" --results_wanted 10
# Titles from a file
uv run python ./main.py --job_file ./keywords.example.txt --location "Australia" --save_path ./jobs_by_keywords.csv
# Company boards directly (Greenhouse, Lever, Ashby, Workday)
uv run python ./main.py --job "AI Engineer" --location "Australia" --company greenhouse:gitlab:GitLab lever:acme:Acme ashby:ramp:Ramp
# All arguments
uv run python ./main.py --help
```

Results are saved to `./jobs.csv` by default. `--company` takes `provider:board[:Company Name]`. A failed board does not stop the other sources.

### Query and agent access

```bash
uv run python -m jobnest.jobs.query --save_path data/myprofile/jobs.csv --query "engineer"
uv run python -m jobnest.jobs.query --save_path data/myprofile/jobs.csv --status applied --json
```

The same filters are available as one read-only MCP tool, `search_jobs`. The full workspace (jobs, statuses, resumes) is served by the Node MCP server: run `cd web && pnpm mcp:build`, then point your client at `node web/dist/jobnest-mcp.mjs`.

Python-only server:

```json
{
  "mcpServers": {
    "jobnest-jobs": {
      "command": "uv",
      "args": ["run", "python", "mcp_server.py", "--save_path", "data/myprofile/jobs.csv"]
    }
  }
}
```

## Development

```bash
uv run python scripts/dev.py check   # ruff, mypy, pytest, tsc, eslint, vitest, build
uv run python scripts/dev.py quick   # ruff, pytest, tsc, affected vitest only
```

Tests use no network and never touch your real `data/` folder. GitHub Actions runs everything plus gitleaks on every push and pull request to `main`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

- [`src/jobnest/`](src/jobnest/README.md): The Python engine (scrape, jobs, storage, MCP agent). `main.py` and `mcp_server.py` launch it.
- [`web/`](web/README.md): The Next.js web app
- [`schema/jobs.json`](schema/jobs.json): CSV column schema shared by the Python writer and the web reader
- [`docs/`](docs/SPEC.md): Spec and design decisions
- `data/`: Your profile data. Git ignores this folder.

## Contributing

PRs and issues welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

| Contributor | |
|---|---|
| [votrinhan88](https://github.com/votrinhan88) | App |
| [JobSpy](https://github.com/speedyapply/JobSpy) | Scraping engine |

## License

[MIT](LICENSE)
