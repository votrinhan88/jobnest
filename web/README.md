# JobNest web app

The web interface for JobNest. It is a [Next.js](https://nextjs.org) app (App Router, TypeScript, Tailwind CSS). It runs the Python scraper as a subprocess and keeps all data in flat files under `../data/<profile>/`.

This app has no login and no database. Run it on your own computer only.

## Getting started

Install Node.js and pnpm (the pnpm version is pinned in `package.json`). Then:

```bash
pnpm install
pnpm dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Create a profile on the Profile page first.

The scraper needs the Python environment. From the repository root, run `uv sync` once.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Start the development server on 127.0.0.1 |
| `pnpm build` | Make a production build |
| `pnpm start` | Serve the production build on 127.0.0.1 |
| `pnpm lint` | Run ESLint |
| `pnpm test` | Run the Vitest unit tests |
| `pnpm test:quick` | Run only the tests affected by changes |
| `pnpm mcp:build` | Bundle the MCP server to `dist/jobnest-mcp.mjs` |

## Pages

Scrape, Jobs, Resume, Applications (Kanban, Table and Gantt views), Archived, Statistics and Profile.

On the Resume page, each tag has its own URL: `/resume?tag=X` and `/resume?tag=X&mode=edit` or `mode=view`. A fork with conflicts opens `/resume/merge?tag=X`.

## Layout

- `web/app/` contains pages, layouts, API routes and styles.
- `web/features/` contains domain-specific UI and logic.
- `web/shared/` contains reusable UI, pure helpers and types.
- `web/server/` owns profile file access and Python subprocesses.
- `web/mcp/` is the MCP stdio server. It calls `web/server/` and never imports `app`, `features` or `next`.

Pages compose feature and shared UI. Features use shared code and reach
server operations through app routes. Features never import other features.
Only server modules touch `data/`, and client code never imports them.

## Data and tests

- Data folder: `../data/<profile>/`. Set `JOBNEST_DATA_DIR` to use a different folder.
- Tests are in `tests/`. They use a temporary data folder through `JOBNEST_DATA_DIR`. They never touch the real `data/` folder.

## More information

- Spec index: [`../docs/SPEC.md`](../docs/SPEC.md); web contracts in [`../docs/spec/web.md`](../docs/spec/web.md)
- Design decisions: [`../docs/DESIGN-DECISIONS.md`](../docs/DESIGN-DECISIONS.md)
- This version of Next.js has breaking changes. Read [`AGENTS.md`](AGENTS.md) before you use a Next.js API you do not know.
