"use client";

import { useEffect, useState } from "react";
import { VERDICTS, type Verdict } from "@/shared/lib/analysis";
import type { SavedAnalysis } from "@/shared/types/analysis-store";
import type { SubmittedState } from "@/shared/types/submitted";

type RankedTag = { tag: string; score: number; matched: string[]; missing: string[] };
type MatchResponse = { hasDescription: boolean; ranking: RankedTag[] };
type TagAnalysis = { available: boolean; sendChars: number; saved: SavedAnalysis | null; stale: boolean };
type Rewrite = { original: string; suggested: string };
type Requirement = { requirement: string; evidence: string; verdict: Verdict; reasoning: string };

const WORD_LIMIT = 12;
const COPIED_MS = 2000;
const JSON_HEADERS = { "Content-Type": "application/json" };

function WordTerms({
  label,
  words,
  variant,
}: {
  label: string;
  words: string[];
  variant: "matched" | "missing";
}) {
  const [expanded, setExpanded] = useState(false);

  if (words.length === 0) {
    return (
      <div className="fit-terms">
        {label}: <span className="muted">none</span>
      </div>
    );
  }

  const shown = expanded ? words : words.slice(0, WORD_LIMIT);
  return (
    <div className="fit-terms">
      {label}:{" "}
      <ul className="fit-chip-list">
        {shown.map((w, i) => (
          <li key={w} className={`fit-chip fit-chip--${variant}`}>
            {w}
            {i < shown.length - 1 ? <span className="sr-only">, </span> : null}
          </li>
        ))}
      </ul>
      {words.length > WORD_LIMIT && (
        <button
          type="button"
          className="link-btn fit-terms-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : `Show all (${words.length})`}
        </button>
      )}
    </div>
  );
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function matchesTag(submittedTag: string | undefined, tag: string): boolean {
  if (!submittedTag) return false;
  if (submittedTag === tag) return true;
  return submittedTag.startsWith(`${tag}-v`) && /^\d+$/.test(submittedTag.slice(tag.length + 2));
}

export function FitReport({ jobId, tag, onApplied }: { jobId: string; tag: string; onApplied?: () => void }) {
  const [matchState, setMatchState] = useState<{ jobId: string; data: MatchResponse | null } | null>(null);
  const [analysis, setAnalysis] = useState<{ tag: string; data: TagAnalysis | null } | null>(null);
  const [submittedState, setSubmittedState] = useState<{ jobId: string; data: SubmittedState | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitErrorJob, setSubmitErrorJob] = useState<string | null>(null);
  const [confirmTag, setConfirmTag] = useState<string | null>(null);
  const [runningTag, setRunningTag] = useState<string | null>(null);
  const [postError, setPostError] = useState<{ tag: string; message: string } | null>(null);

  const encodedJobId = encodeURIComponent(jobId);

  useEffect(() => {
    let cancelled = false;
    getJson<MatchResponse>(`/api/jobs/${encodedJobId}/match`)
      .then((data) => {
        if (!cancelled) setMatchState({ jobId, data });
      })
      .catch(() => {
        if (!cancelled) setMatchState({ jobId, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, encodedJobId]);

  useEffect(() => {
    let cancelled = false;
    getJson<SubmittedState>(`/api/jobs/${encodedJobId}/submitted`)
      .then((data) => {
        if (!cancelled) {
          setSubmittedState({ jobId, data });
          setSubmitErrorJob(null);
        }
      })
      .catch(() => {
        if (!cancelled) setSubmittedState({ jobId, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [jobId, encodedJobId]);

  useEffect(() => {
    let cancelled = false;
    getJson<TagAnalysis>(`/api/jobs/${encodedJobId}/analysis?tag=${encodeURIComponent(tag)}`)
      .then((data) => {
        if (!cancelled) setAnalysis({ tag, data });
      })
      .catch(() => {
        if (!cancelled) setAnalysis({ tag, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [encodedJobId, tag]);

  async function runAnalysis(target: string) {
    setConfirmTag(null);
    setPostError(null);
    setRunningTag(target);
    try {
      const res = await fetch(`/api/jobs/${encodedJobId}/analysis`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ tag: target }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setPostError({ tag: target, message: body.error ?? "Could not run the analysis." });
        return;
      }
      const saved = (await res.json()) as SavedAnalysis;
      setAnalysis((prev) =>
        prev && prev.tag === target && prev.data
          ? { tag: target, data: { ...prev.data, saved, stale: false } }
          : prev
      );
    } catch {
      setPostError({ tag: target, message: "Could not run the analysis." });
    } finally {
      setRunningTag(null);
    }
  }

  const matchLoading = matchState?.jobId !== jobId;
  const matchFailed = !matchLoading && matchState.data === null;
  const match = !matchLoading ? matchState.data : null;

  const submittedLoading = submittedState?.jobId !== jobId;
  const submittedFailed = !submittedLoading && submittedState.data === null;
  const submitted = !submittedLoading ? submittedState.data : null;
  const submitError = submitErrorJob === jobId;

  const entry = match?.ranking.find((r) => r.tag === tag) ?? null;
  const analysisHere = analysis?.tag === tag ? analysis.data : undefined;
  const unavailable = submitted?.available === false;
  const submittedHere = !unavailable && (submitted?.resumeTag !== undefined
    ? submitted.resumeTag === tag || submitted.submitted?.tag === tag
    : matchesTag(submitted?.submitted?.tag, tag));
  const otherTag = !unavailable && submitted?.submitted && !submittedHere ? submitted.submitted.tag : null;
  const changedHere = submittedHere && submitted?.changed === true;

  async function toggleSubmitted() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/jobs/${encodedJobId}/submitted`, {
        method: "PUT",
        headers: JSON_HEADERS,
        body: JSON.stringify({ tag: submittedHere ? null : tag }),
      });
      if (!res.ok) {
        setSubmitErrorJob(jobId);
        return;
      }
      setSubmittedState({ jobId, data: (await res.json()) as SubmittedState });
      setSubmitErrorJob(null);
    } catch {
      setSubmitErrorJob(jobId);
    } finally {
      setSubmitting(false);
    }
  }

  function renderAnalysis(data: TagAnalysis | null | undefined) {
    if (data === undefined) return <p className="hint">Loading analysis…</p>;
    if (data === null) {
      return <div role="alert" className="alert alert-error">Could not load the analysis.</div>;
    }
    if (!data.available) {
      return <p className="hint">Set ANTHROPIC_API_KEY or LLM_BASE_URL.</p>;
    }
    const running = runningTag === tag;
    return (
      <div className="fit-section">
        {data.stale && (
          <div role="status" className="alert alert-warning">
            This analysis is out of date. The resume or the job text changed since it ran.
          </div>
        )}

        {confirmTag === tag ? (
          <div className="fit-confirm">
            <p className="fit-words">
              Send resume and job text to the model? About {data.sendChars} characters.
            </p>
            <div className="fit-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => runAnalysis(tag)}>
                Send
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmTag(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="fit-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={running}
              onClick={() => {
                setPostError(null);
                setConfirmTag(tag);
              }}
            >
              {running ? "Analysing..." : data.saved ? "Re-run analysis" : "Analyse fit"}
            </button>
          </div>
        )}

        {postError?.tag === tag && (
          <div role="alert" className="alert alert-error">{postError.message}</div>
        )}

        {data.saved && <ResultView saved={data.saved} tag={tag} onApplied={onApplied} />}
      </div>
    );
  }

  return (
    <div className="fit-report">
      <section className={`fit-panel${match === null && !matchFailed ? " fit-match--loading" : ""}`}>
        {matchFailed ? (
          <>
            <h2 className="fit-panel-title">Keyword match</h2>
            <div role="alert" className="alert alert-error">Could not load the match.</div>
          </>
        ) : match === null ? (
          <>
            <h2 className="fit-panel-title">Keyword match</h2>
            <p className="hint">Loading match…</p>
          </>
        ) : !match.hasDescription ? (
          <>
            <h2 className="fit-panel-title">Keyword match</h2>
            <p className="hint">This job has no description. Run a scrape with descriptions on.</p>
          </>
        ) : entry ? (
          <>
            <h2 className="fit-panel-title fit-match-head">
              Keyword match <span className="fit-match-score">{entry.score}%</span>
            </h2>
            <div
              className="fit-progress"
              role="progressbar"
              aria-valuenow={entry.score}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Keyword match"
            >
              <div
                className="fit-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, entry.score))}%` }}
              />
            </div>
            <WordTerms key={`m-${tag}`} label="Matched" words={entry.matched} variant="matched" />
            <WordTerms key={`x-${tag}`} label="Missing" words={entry.missing} variant="missing" />
          </>
        ) : (
          <h2 className="fit-panel-title">Keyword match</h2>
        )}
      </section>

      {match?.hasDescription !== false && (
        <section className="fit-panel">
          <h2 className="fit-panel-title">AI analysis</h2>
          {renderAnalysis(analysisHere)}
        </section>
      )}

      <section className="fit-panel">
        <h2 className="fit-panel-title">Submitted</h2>
        {submittedFailed ? (
          <div role="alert" className="alert alert-error">Could not load the submitted record.</div>
        ) : (
          <>
            <div className="fit-check-row">
              <label className="fit-check">
                <input
                  type="checkbox"
                  checked={submittedHere}
                  disabled={submitting}
                  onChange={toggleSubmitted}
                />
                Submitted with this resume
              </label>
              {submittedHere && submitted?.submitted && (
                <span className="mono muted">{`v${submitted.submitted.version}`}</span>
              )}
            </div>
            {unavailable && <p role="status">Submitted copy unavailable</p>}
            {otherTag && <p className="hint">Submitted with resume {otherTag}.</p>}
            {changedHere && <p className="hint">The resume changed after you submitted.</p>}
            {submitError && (
              <div role="alert" className="alert alert-error">Could not save the submitted record.</div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function ResultView({ saved, tag, onApplied }: { saved: SavedAnalysis; tag: string; onApplied?: () => void }) {
  const a = saved.analysis;
  return (
    <div className="fit-result">
      <p className="fit-score">
        Fit score <span className="fit-score-badge">{`${a.score}/100`}</span>
      </p>
      <p className="fit-words">{a.summary}</p>

      {a.strengths.length > 0 && (
        <>
          <h3 className="fit-title">Strengths</h3>
          <ul className="fit-list">
            {a.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </>
      )}

      {a.requirements.length > 0 && <RequirementTable requirements={a.requirements} />}

      {a.gaps.length > 0 && (
        <>
          <h3 className="fit-title">Gaps</h3>
          <ul className="fit-gap-list" aria-label="Gaps">
            {a.gaps.map((g, i) => (
              <li key={i} className="fit-gap-row">
                <strong>{g.gap}</strong>
                <span className="fit-gap-fix">{g.fix}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {a.rewrites.length > 0 && (
        <RewriteList key={`${tag}:${saved.created_at}`} rewrites={a.rewrites} tag={tag} onApplied={onApplied} />
      )}

      <p className="hint">
        {saved.model} · saved {saved.created_at.slice(0, 10)} · resume version {saved.resume_version}
      </p>
    </div>
  );
}

function RequirementTable({ requirements }: { requirements: Requirement[] }) {
  const counts: Record<Verdict, number> = { strong: 0, partial: 0, weak: 0, missing: 0 };
  for (const r of requirements) counts[r.verdict] += 1;
  const summary = VERDICTS.filter((v) => counts[v] > 0)
    .map((v) => `${counts[v]} ${v}`)
    .join(" · ");

  return (
    <>
      <div className="fit-req-head">
        <h3 className="fit-title">Requirements</h3>
        {summary && <span className="fit-verdict-counts">{summary}</span>}
      </div>
      <div className="table-wrap">
        <table className="fit-table" aria-label="Requirements">
          <thead>
            <tr>
              <th>Requirement</th>
              <th>Evidence</th>
              <th>Verdict</th>
              <th>Reasoning</th>
            </tr>
          </thead>
          <tbody>
            {requirements.map((r, i) => (
              <tr key={i}>
                <td data-label="Requirement">{r.requirement}</td>
                <td data-label="Evidence">{r.evidence || "Not shown"}</td>
                <td data-label="Verdict">
                  <span className={`verdict verdict--${r.verdict}`}>{r.verdict}</span>
                </td>
                <td data-label="Reasoning">{r.reasoning}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function RewriteList({ rewrites, tag, onApplied }: { rewrites: Rewrite[]; tag: string; onApplied?: () => void }) {
  const [copied, setCopied] = useState<number | null>(null);
  const [copyError, setCopyError] = useState<number | null>(null);
  const [applying, setApplying] = useState<number | null>(null);
  const [applied, setApplied] = useState<number[]>([]);
  const [applyError, setApplyError] = useState<{ index: number; message: string } | null>(null);

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(text: string, index: number) {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setCopyError(index);
      return;
    }
    setCopied(index);
  }

  async function apply(rw: Rewrite, index: number) {
    if (applying !== null) return;
    setApplyError(null);
    setApplying(index);
    try {
      const res = await fetch(`/api/resumes/${encodeURIComponent(tag)}/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ original: rw.original, suggested: rw.suggested }),
      }).catch(() => null);
      if (!res?.ok) {
        const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
        setApplyError({ index, message: data?.error ?? "The suggestion could not be applied." });
        return;
      }
      setApplied((list) => [...list, index]);
      onApplied?.();
    } finally {
      setApplying(null);
    }
  }

  return (
    <>
      <h3 className="fit-title">Suggested wording</h3>
      <ul className="fit-rewrite-list" aria-label="Suggested wording">
        {rewrites.map((rw, i) => {
          const isCopied = copied === i;
          const isApplying = applying === i;
          const isApplied = applied.includes(i);
          const num = i + 1;
          return (
            <li key={i} className="fit-rewrite">
              <span className="fit-rewrite-original">{rw.original}</span>
              <span className="fit-rewrite-suggested">{rw.suggested}</span>
              <div className="fit-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm fit-rewrite-btn"
                  aria-label={isCopied ? `Copied suggestion ${num}` : `Copy suggestion ${num}`}
                  onClick={() => copy(rw.suggested, i)}
                >
                  {isCopied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm fit-rewrite-btn"
                  disabled={isApplying || isApplied}
                  aria-label={isApplied ? `Applied suggestion ${num}` : `Apply suggestion ${num}`}
                  onClick={() => apply(rw, i)}
                >
                  {isApplied ? "Applied" : isApplying ? "Applying..." : "Apply"}
                </button>
              </div>
              {copyError === i && (
                <div role="alert" className="alert alert-error">Could not copy.</div>
              )}
              {applyError?.index === i && (
                <div role="alert" className="alert alert-error">{applyError.message}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
