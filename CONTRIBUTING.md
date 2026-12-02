# Contributing

## Setup

Install uv, Node.js and pnpm. From the repository root, run:

```sh
uv sync
pnpm --dir web install
```

For local web development, run `pnpm --dir web dev --hostname 127.0.0.1`.

## Checks

Run the full check from the repository root:

```sh
uv run python scripts/dev.py check
```

It runs Ruff, mypy, pytest, TypeScript, ESLint, Vitest and the production build.

While iterating, `uv run python scripts/dev.py quick` runs Ruff, pytest, TypeScript and only the affected web tests. Run the full check before you commit.

## Layout and imports

- `src/jobnest/` contains the Python engine. Python tests live in `tests/`.
- `web/app/` contains Next.js pages and API routes.
- `web/features/` contains feature-specific UI and logic.
- `web/shared/` contains reusable UI, logic and types.
- `web/server/` owns web access to profile files and Python subprocesses.

App routes compose features and call server code on the server. Features can
use shared code. Keep features independent of one another and route client
requests through app APIs. Client code must never import server modules.

## Test data and commits

Tests must never call the network or use the real `data/` directory. Use
synthetic fixtures and temporary paths. Set `JOBNEST_DATA_DIR` to a temporary
directory for web tests through `web/tests/helpers.ts`.

Keep commits focused and use conventional prefixes such as `feat:`,
`fix:`, `refactor:` and `docs:`. Update [the spec](docs/SPEC.md) when
behavior or a storage contract changes.

