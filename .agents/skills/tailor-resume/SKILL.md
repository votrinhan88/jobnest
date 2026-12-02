---
name: tailor-resume
description: Analyze a job description against candidate evidence, interview for missing facts, recommend a resume base, and create a truthful tailored fork when requested. Use for role fit and JD-specific resume curation.
metadata:
  short-description: Tailor a resume to a job
---

# Resume and Job Description Curation

Help the candidate decide whether a role is a credible target, identify the evidence and gaps, and create a truthful resume version for that role when requested.

## Workflow

1. **Understand the role.** Read the supplied JD. When referencing a JobNest job and JobNest MCP tools are available, read it via `search_jobs` / `get_job` instead of reading `data/` flat files directly. If the JD is a link or the user asks for current details, browse the posting and use the employer's page when available. Separate eligibility gates, core work, required skills, and differentiators. Do not mistake promotional copy for a qualification.
2. **Inspect candidate evidence.** When JobNest MCP tools are available, inspect resumes via `list_resumes` and `read_resume` rather than reading `data/` flat files directly. For a saved job, use `get_resume_fit` to shortlist resume variants and spot keyword gaps, then verify the matches against the source text. Read the most relevant current resume variants and, where useful, the candidate's portfolio or project source. Compare only plausible resume bases rather than scanning every old variant. Treat files and repositories as evidence of what is shown, not proof of the candidate's personal contribution unless the candidate confirms ownership.
3. **Interview for missing candidate facts.** Find facts from files and tools yourself. Ask the candidate only about facts they alone can provide, such as graduation timing, work rights, travel/location, personal ownership, actual users, deployment context, debugging depth, or willingness to learn. Ask in short rounds of up to four questions. Resolve the current round before asking dependent questions, avoid repeating answered questions, and keep unknowns explicitly unknown. Use the `grill-me` skill when the user asks to be grilled; otherwise use concise clarifications only where needed.
4. **Assess fit.** Distinguish hard eligibility from competitiveness. For each important requirement, record the JD expectation, candidate evidence, strength of match, and gap or uncertainty. State whether the candidate clears the likely bar, is an adjacent/stretch fit, or lacks a key prerequisite. Explain the basis without promising an interview or outcome. Recommend the closest existing resume to fork and why.
5. **Agree on positioning.** Summarize the key evidence, material gaps, target resume base, and proposed emphasis. If the work used a grill-me interview, wait for the candidate to confirm the shared understanding before making the resume changes.
6. **Create a separate fork when requested.** Preserve the existing resume. When JobNest MCP tools are available, create and edit tailored forks via `fork_resume`, `save_resume_text`, and `lock_resume` so parent snapshots, metadata, versions, and text hashes remain valid; do not touch `data/` flat files directly. Otherwise, use the repository's supported resume-library flow where available. Choose a distinct, readable tag. Put the most role-relevant evidence early, tailor the profile and bullets, and preserve strong accomplishments that still support the role. Keep the candidate's established voice and preferred level of detail.
7. **Review for truth and fit.** Check every claim against the resume, project, or candidate-confirmed facts. Keep measurable results and source links accurate. Report the new variant path, its base, and the material changes.

## Evidence and wording rules

- Never invent or imply skills, credentials, metrics, customers, usage, impact, deployment, or production readiness.
- Distinguish building an agent system from using agent tools, authoring agent skills/MCP tools, and understanding agent theory. These can all be valuable, but they are different evidence.
- Distinguish public source code, a local-first or self-hosted app, a public demo, and a customer-facing production deployment.
- AI-assisted implementation can support a builder story when the candidate can explain, validate, and maintain the result. Do not convert AI-assisted frontend work into a claim of frontend fluency.
- Use JD keywords only when supported. A gap can be named as a gap; do not add an unearned keyword to improve ATS matching.
- Keep work authorization, graduation-window, and location eligibility unconfirmed unless the candidate provides the facts and the JD's actual requirements are known. Do not include sensitive application facts in the resume unless the candidate asks.
- Do not submit applications or contact employers. Resume analysis and local resume edits do not authorize external communication.

## Output

For analysis-only requests, provide a concise fit verdict, evidence-backed strengths, the most important gaps or eligibility checks, resume base recommendation, and targeted wording/section changes. For a requested fork, create the separate reviewable artifact and summarize where it is and what changed.
