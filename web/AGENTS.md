<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Web layout

- Keep routes and layouts in `web/app/` and domain-specific UI and logic in `web/features/`.
- Put reusable UI, pure logic and types in `web/shared/`.
- Only `web/server/` may access `data/`. Client code uses app routes and never imports server modules.
- `web/mcp/` is the MCP server. It calls `web/server/` and never imports `app`, `features` or `next`.
- Features may import shared code. Features never import one another.

See [the web spec](../docs/spec/web.md) for contracts and API rules.
