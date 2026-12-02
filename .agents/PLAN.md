# jobnest - Plan

Forward work only. What exists is in `docs/SPEC.md`. Why it is that way is in `docs/DESIGN-DECISIONS.md`.

## Before the first public push

Decided 2026-12-02: keep the author email as is. Squash the history to one fresh commit at the very end (this also drops the old phone number and local paths).

1. Run gitleaks on the squashed history (Docker image, or CI).
2. Push (needs an explicit go from the owner).

## After the first push

1. pandas to polars, as its own test-gated slice. python-jobspy returns pandas, so convert at that boundary. Keep the upsert invariants and their tests intact.
2. Tailored-resume flow: base resume, job description, tailored fork, user-approved truthful edits, attach to the job. Skill: `tailor-resume`. The Node MCP server (`web/dist/jobnest-mcp.mjs`) already exposes the resume tools.
3. Semantic job search. Local only. No model chosen. Resume and application data never go to outside services.
4. Daily scheduled scrape and digest.

No generic job scoring or fixed sorting.
