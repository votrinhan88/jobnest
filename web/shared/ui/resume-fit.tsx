"use client";

import { useEffect, useState } from "react";
import { NavigationButton } from "@/shared/ui/navigation-button";

type RankedTag = { tag: string; score: number; missing?: string[] };
type MatchResponse = { hasDescription: boolean; ranking: RankedTag[] };

export function ResumeFit({ jobId }: { jobId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ jobId: string; attempt: number; match: MatchResponse | null } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      let match: MatchResponse | null = null;
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/match`, { signal: controller.signal });
        if (res.ok) match = await res.json() as MatchResponse;
      } catch {}
      if (!controller.signal.aborted) setLoaded({ jobId, attempt, match });
    }
    void load();
    return () => controller.abort();
  }, [jobId, attempt]);

  const current = loaded?.jobId === jobId && loaded.attempt === attempt ? loaded : null;
  const match = current?.match;
  const best = match?.ranking?.[0];
  const missing = best?.missing?.slice(0, 5) ?? [];
  return (
    <div className="fit-section fit-section--summary">
      <div className="fit-summary-header">
        <h3 className="fit-title">Resume fit</h3>
        {match?.hasDescription && best && <span className="fit-summary-score">{best.score}%</span>}
      </div>
      {current === null ? <p className="fit-words" aria-live="polite">Loading match…</p> : !match ? (
        <>
          <div role="alert" className="fit-words">Could not load the match.</div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(attempt + 1)}>Retry</button>
        </>
      ) : !match.hasDescription ? (
        <p className="fit-words">No description</p>
      ) : !best ? (
        <a href="/resume">Resume page</a>
      ) : (
        <>
          <progress className="fit-summary-progress" aria-label="Resume fit" value={best.score} max={100} />
          <p className="fit-words fit-summary-tag">Best tag: {best.tag}</p>
          {missing.length > 0 && (
            <ul className="fit-chip-list" aria-label="Missing keywords">
              {missing.map((word) => <li key={word} className="fit-chip fit-chip--missing">{word}</li>)}
            </ul>
          )}
          <div className="fit-summary-action">
            <NavigationButton path={`/jobs/${encodeURIComponent(jobId)}/review`} primary>Open resume review</NavigationButton>
          </div>
        </>
      )}
    </div>
  );
}
