"use client";

import { useEffect, useState } from "react";
import type { SubmittedState } from "@/shared/types/submitted";

type RankedTag = { tag: string; score: number; matched: string[]; missing: string[] };
type MatchResponse = { hasDescription: boolean; ranking: RankedTag[] };
const WORD_LIMIT = 12;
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

export function FitReport({ jobId, tag }: { jobId: string; tag: string }) {
  const [matchState, setMatchState] = useState<{ jobId: string; data: MatchResponse | null } | null>(null);
  const [submittedState, setSubmittedState] = useState<{ jobId: string; data: SubmittedState | null } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitErrorJob, setSubmitErrorJob] = useState<string | null>(null);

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

  const matchLoading = matchState?.jobId !== jobId;
  const matchFailed = !matchLoading && matchState.data === null;
  const match = !matchLoading ? matchState.data : null;

  const submittedLoading = submittedState?.jobId !== jobId;
  const submittedFailed = !submittedLoading && submittedState.data === null;
  const submitted = !submittedLoading ? submittedState.data : null;
  const submitError = submitErrorJob === jobId;

  const entry = match?.ranking.find((r) => r.tag === tag) ?? null;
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
