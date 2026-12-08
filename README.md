<div align="center">

<img src="web/app/icon.svg" width="72" height="72" alt="JobNest logo" />

# JobNest

**Job boards come and go. Your search history should not.**

JobNest is a local-first job-search workspace.
It packages your application process into a single interface: scraping, preparing resumes & cover letters, and application tracking.
Plug your AI in via a local MCP server.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](#license)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org)
[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)

</div>

**Available job sites:** LinkedIn, Indeed, ZipRecruiter, Glassdoor, SEEK, Bayt, Naukri, BDJobs and HelloWork (Google Jobs is unavailable, see [JobSpy#284](https://github.com/speedyapply/JobSpy/issues/284)).  
**Company boards:** Greenhouse, Lever, Ashby, Workday.  

---

<table>
<tr>
<td width="50%"><a href="docs/screenshots/scrape-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/scrape-dark.png" /><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/scrape-light.png" /><img src="docs/screenshots/scrape-light.png" alt="JobNest Scrape page" width="100%" /></picture></a></td>
<td width="50%"><a href="docs/screenshots/review-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/review-dark.png" /><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/review-light.png" /><img src="docs/screenshots/review-light.png" alt="JobNest Jobs review drawer" width="100%" /></picture></a></td>
</tr>
<tr>
<td width="50%" valign="top"><strong>Scrape</strong> — Run searches across several boards, titles and locations (or add manually). Results are merged, deduplicated, and standardized.</td>
<td width="50%" valign="top"><strong>Review</strong> — Browse the job list to shortlist or apply. LinkedIn job descriptions are fetched on demand.</td>
</tr>
<tr>
<td width="50%"><a href="docs/screenshots/resumes-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/resumes-dark.png" /><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/resumes-light.png" /><img src="docs/screenshots/resumes-light.png" alt="JobNest Resume library and A4 preview" width="100%" /></picture></a></td>
<td width="50%"><a href="docs/screenshots/track-light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/track-dark.png" /><source media="(prefers-color-scheme: light)" srcset="docs/screenshots/track-light.png" /><img src="docs/screenshots/track-light.png" alt="JobNest Applications Kanban view" width="100%" /></picture></a></td>
</tr>
<tr>
<td width="50%" valign="top"><strong>Resumes</strong> — Edit, preview, and export your resumes and cover letters, with versioning and section-aware forking.</td>
<td width="50%" valign="top"><strong>Track</strong> — Move your applications forward and track them through Kanban / Table / Gantt views.</td>
</tr>
</table>


## Setup and quick start

**Requires [uv](https://docs.astral.sh/uv/getting-started/installation/) (it installs Python 3.12 for you). The web app also needs Node.js 22 or newer and [pnpm](https://pnpm.io/installation) 11.**

```bash
uv sync && uv run jobnest setup
```

For daily use, run this from the repository root.

```bash
uv run jobnest
```

The launcher uses the prebuilt production app by default and opens your browser at `http://127.0.0.1:3000` or the next available port. It reuses a running JobNest instance in the requested mode.

- `uv run jobnest --dev` starts the development server.
- `uv run jobnest --background` (or `-d`) detaches the server.
- `uv run jobnest status` checks the server and `uv run jobnest stop` stops it.

Being local-first, the app skips authentication and can freely switch between profiles. Each profile's data is stored in `data/<profile>/`. See [SECURITY.md](SECURITY.md).

## Usage

```bash
# Basic search
uv run jobnest scrape --job "Data Scientist" --location "Australia"
# Multiple jobs and locations
uv run jobnest scrape --job "Data Scientist" "ML Engineer" --location "Australia" "Vietnam" --results_wanted 10
# Titles from a file
uv run jobnest scrape --job_file ./keywords.example.txt --location "Australia" --save_path ./jobs_by_keywords.csv
# Scrape company boards directly
uv run jobnest scrape --job "AI Engineer" --location "Australia" --company greenhouse:gitlab:GitLab lever:acme:Acme ashby:ramp:Ramp
# All arguments
uv run jobnest scrape --help
```

Results are saved to `./jobs.csv` by default. `--company` takes `provider:board[:Company Name]`. A failed board does not stop the other sources.


### Native MCP support and query CLI

`uv run jobnest setup` builds the Node MCP server (`web/dist/jobnest-mcp.mjs`) and registers it for installed `agy`, `claude`, `codex`, and `pi` clients (pass `uv run jobnest setup --no-mcp` to skip). Agents can add jobs, start and monitor scrapes, rank resumes, attach and export documents, and list applications. See the [full MCP tool list](docs/spec/agents.md#node-mcp-server).

Included agent skills in `.agents/skills/`: [`tailor-resume`](.agents/skills/tailor-resume/SKILL.md) (assess fit against a saved JD and fork a tailored resume) and [`draft-cover-letter`](.agents/skills/draft-cover-letter/SKILL.md) (draft and save a cover letter via MCP).

Query saved jobs from the CLI:

```bash
uv run jobnest query --save_path data/myprofile/jobs.csv --query "engineer"
uv run jobnest query --save_path data/myprofile/jobs.csv --status applied --json
```

For manual registration, point your MCP client at Node with the absolute path to `web/dist/jobnest-mcp.mjs`. A read-only Python MCP fallback offers the same query filters through `search_jobs`:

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

Layout, contracts and design: [docs/SPEC.md](docs/SPEC.md).
Your profile data lives in `data/`, which Git ignores.

## Contributing

PRs and issues welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

| Contributor | |
|---|---|
| [votrinhan88](https://github.com/votrinhan88) | App |
| [JobSpy](https://github.com/speedyapply/JobSpy) | Scraping engine |

## License

[MIT](LICENSE)
