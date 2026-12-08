# Handoff: JobNest

## State
- Ready to commit on `dev`: extended shared Markdown preview parser/renderer/styles (`\vspace`, `---`/`***`, hard line breaks, backslash escapes, ordered lists, nested bullets, blockquotes, `####`), unified single-line `DocumentHead` (`title`, `version`, `saveStatus`, `DocumentLinkedJob`) across Resume and Cover letter editors, tests (`document-markdown.test.tsx`, `document-head.test.tsx`, `cover-letter-preview.test.ts`, `css-contract.test.ts`), and updated `docs/spec/web.md`. Web `tsc`, `lint`, `test`, `build`, and `mcp:build` are green.
- In progress (profile `votrinhan88`): `research-ai-engineer-uts` cover letter S2 and S3 rewritten and saved; S1 polish and closing review remain.
- Next: commit the `web/` + `docs/` diff on `dev`, run a clean-clone onboarding check, then push `dev` for CI and gitleaks on owner's go.
- Later: pandas to polars at the `python-jobspy` boundary, local semantic search, and a daily scrape digest.

## Decisions
- Keep MCP dotfiles out of git (`dev.py mcp-setup` handles local registration; `agy` stays global because workspace plugins do not auto-load under Paseo).
- Keep `run_scrape` explicit-query-only; do not scrape full saved configs without opening the app.

## Open questions
- `web/tests/resume-library-ui.test.tsx` (`Save failed`) and PDF extraction tests (`resumes-api.test.ts` / `resumes-store.test.ts`) can occasionally hit 5 s timeout under heavy parallel load; all pass in isolation.

## Suggested skills
- `cheap-orchestration`: ask the owner which provider to use before spawning subagents.
