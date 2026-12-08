---
name: draft-cover-letter
description: Draft a truthful, tailored cover letter (standard 1-page hybrid or 2-page selection-criteria narrative) from a job description and resume, then save it directly to JobNest via MCP. Use when asked to write, draft, or revise a cover letter for a role.
metadata:
  short-description: Draft a tailored cover letter
---

# Cover Letter Drafting

Draft a truthful, role-specific cover letter grounded in candidate evidence and save it directly into the JobNest cover-letter library via MCP.

## Workflow

1. **Gather job and resume context.**
   - When referencing a JobNest job and JobNest MCP tools are available, call `get_job` (or `search_jobs` first) instead of reading `data/` flat files directly.
   - Read the target resume via `list_resumes` and `read_resume`, and check existing letters via `list_cover_letters` / `read_cover_letter` if revising.
   - If the JD is pasted or a URL, extract: company, role title, reference code (e.g. `IRC351187`), key requirements/selection criteria, spelling locale (`AU`/`UK` vs `US` from employer/posting), and any work-rights or relocation gates.

2. **Choose format and structure.**
   - `standard` (~1 page): Hybrid format — header (`# Name`, `Date :: Reference`), salutation, concise opening paragraph, 3–4 scannable bullets with `- **Bold lead-in.**` (no formal `###` section headings), and a short closing paragraph.
   - `selection-criteria` (~2 pages): Structured narrative addressing explicit or grouped thematic criteria under `### Heading` subheadings, with concrete evidence and outcomes per criterion.
   - Use JobNest Markdown conventions (`# Name`, optional `Date :: Reference` split row, `---` dividers or `\vspace` / `\vspace{12pt}` spacers, `###`/`####` headings, `- **Lead-in.**` or numbered lists, blockquotes, hard line breaks via trailing `\`, plain paragraphs).

3. **Interview concisely for missing facts.**
   - Do not guess motivation, work rights, relocation plans, or unaddressed criteria.
   - Ask short rounds of up to 4 targeted questions only for facts the candidate alone can supply (genuine interest in the team/problem, specific examples for uncovered selection criteria, work authorization/location constraints, or preferred contact details).

4. **Draft with strict truthfulness and anti-slop discipline.**
   - Never invent or inflate metrics, skills, credentials, customers, or production impact. Frame gaps honestly as adjacent experience or active learning.
   - Match the posting's spelling locale (`AU`/`UK` vs `US`).
   - Avoid generic AI filler ("passionate self-starter", "thrilled to apply", "spearheaded", "synergy", empty restatements of the JD). Use concrete, specific, plain-spoken prose.

5. **Save and version via MCP.**
   - Persist directly using `create_cover_letter` (for new tags) or `save_cover_letter` (for updates), setting `format`, `company`, `role_title`, `ref_code`, `job_id`, and `resume_tag` when known.
   - Do not edit `data/` flat files directly. When the candidate asks to attach the letter to a saved job, call `attach_documents` with `job_id` and `cover_letter_tag` to freeze and attach it. Use `lock_cover_letter` when the candidate asks only to freeze the letter.
   - Do not submit applications or contact employers.

## Output

Report the saved `tag`, `format`, `version`, linked `job_id` / `resume_tag` (if set), any remaining gaps or unconfirmed facts, and suggest reviewing/exporting the A4 preview in JobNest (`/cover-letters/<tag>`).
