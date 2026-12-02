"use client";

import { useEffect, useState } from "react";

type RankedTag = { tag: string; score: number };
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
  return (
    <div className="fit-section fit-section--summary">
      <h3 className="fit-title">Resume fit</h3>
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
          <p className="fit-words">Best tag: {best.tag} {best.score}%</p>
          <a href={`/jobs/${encodeURIComponent(jobId)}/review`}>Open resume review</a>
        </>
      )}
    </div>
  );
}
