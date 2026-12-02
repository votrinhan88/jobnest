# Handoff: JobNest

## State
- Docs are centralized in `docs/`. `web/AGENTS.md` and `web/CLAUDE.md` are gitignored because `next dev` writes them.

## Shipped
- Cover letters: library, editor, PDF export, job attach
- MCP server: 22 tools, schema-validated input
- Mobile Applications table, Gantt fixes
- Shared document library UI
- Open documents refresh when edited elsewhere
- Export on Resume home
- Fork graph: newest branch on the root lane
- Dropped LLM fit analysis and LLM resume convert

## Next
- Owner checks PDF export manually. On the owner's go, push `dev` for the CI rehearsal and gitleaks.
- After the push: pandas to polars as its own test-gated slice (convert at the python-jobspy boundary, keep upsert invariants). Then local-only semantic search and a daily digest for scheduled scrapes.
