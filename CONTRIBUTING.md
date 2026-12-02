# Contributing

## Setup

Install uv, Node.js and pnpm. From the repository root, run:

```sh
uv sync
pnpm --dir web install
```

For local web development, run `pnpm --dir web dev`.

## Checks

Run the full check from the repository root before you commit:

```sh
uv run python scripts/dev.py check
```

While iterating, `uv run python scripts/dev.py quick` runs a faster subset. The gates, layering rules and test-data rules are in the [spec](docs/SPEC.md) and [AGENTS.md](AGENTS.md).

## Commits

Keep commits focused and use conventional prefixes such as `feat:`, `fix:`, `refactor:` and `docs:`. Update the spec when behavior or a storage contract changes.
