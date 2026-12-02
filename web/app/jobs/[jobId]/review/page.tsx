"use client";

import { useEffect, useState } from "react";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { visibleResumes } from "@/shared/lib/resumes/snapshots";
import { safeHttpUrl } from "@/shared/lib/jobs-view";
import type { SubmittedState } from "@/shared/types/submitted";
import { Disclosure } from "@/shared/ui/disclosure";
import { ResumeViewer } from "@/shared/ui/resume-viewer";
import { FitReport } from "@/features/jobs/ui/fit-report";

type JobSummary = {
  job_id: string;
  title: string;
  company: string;
  description?: string;
  site?: string;
  job_url?: string;
};
type MatchResponse = { hasDescription: boolean; ranking: { tag: string }[] };
type Loaded = { job: JobSummary; resumes: ResumeMeta[]; bestTag: string | null };
type PageState = Loaded | "missing" | "failed" | "no-profile" | null;

async function getJson<T>(url: string): Promise<{ ok: boolean; status: number; body: T | null }> {
  try {
    const res = await fetch(url);
    const body = res.ok ? ((await res.json()) as T) : null;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

function CoverLetterChip({ jobId }: { jobId: string }) {
  const [attached, setAttached] = useState<{ tag: string; version: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    getJson<{ submitted: { tag: string; version: number } | null }>(`/api/jobs/${encodeURIComponent(jobId)}/cover-letter`).then(
      ({ body }) => {
        if (!cancelled) setAttached(body?.submitted ?? null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [jobId]);
  if (!attached) return null;
  return (
    <a href={`/cover-letters/${encodeURIComponent(attached.tag)}`} className="letter-badge">
      {`Cover letter ${attached.tag} v${attached.version}`}
    </a>
  );
}

export default function ReviewPage({ params }: { params: Promise<{ jobId: string }> }) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [state, setState] = useState<PageState>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);

  // Unwrapping with use() suspends forever under the test renderer, so the promise is awaited in an effect.
  useEffect(() => {
    let cancelled = false;
    params.then((p) => {
      if (!cancelled) setJobId(p.jobId);
    });
    return () => {
      cancelled = true;
    };
  }, [params]);

  useEffect(() => {
    if (jobId === null) return;
    const encodedId = encodeURIComponent(jobId);
    let cancelled = false;
    async function load() {
      const [initialJobRes, resumesRes, matchRes, submittedRes] = await Promise.all([
        getJson<JobSummary>(`/api/jobs/${encodedId}`),
        getJson<{ resumes: ResumeMeta[] }>("/api/resumes"),
        getJson<MatchResponse>(`/api/jobs/${encodedId}/match`),
        getJson<SubmittedState>(`/api/jobs/${encodedId}/submitted`),
      ]);
      if (cancelled) return;
      if (initialJobRes.status === 400 || resumesRes.status === 400) return setState("no-profile");
      if (initialJobRes.status === 404) return setState("missing");
      if (!initialJobRes.body || !resumesRes.body) return setState("failed");

      let job = initialJobRes.body;
      if (job.site === "linkedin" && !(job.description ?? "").trim()) {
        try {
          await fetch(`/api/jobs/${encodedId}/description`, { method: "POST" });
          const refreshed = await getJson<JobSummary>(`/api/jobs/${encodedId}`);
          if (refreshed.body) job = refreshed.body;
        } catch {}
      }
      if (cancelled) return;

      const submittedTag = submittedRes.body?.available === false ? undefined : submittedRes.body?.submitted?.tag;
      const selectable = visibleResumes(resumesRes.body.resumes).filter(
        (r) => !r.locked || r.tag === submittedTag
      );
      const names = new Set(selectable.map((r) => r.tag));
      const best = matchRes.body?.hasDescription ? matchRes.body.ranking[0]?.tag : undefined;
      setState({
        job,
        resumes: selectable,
        bestTag: best !== undefined && names.has(best) ? best : null,
      });
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [jobId, reloadCount]);

  function retry() {
    setState(null);
    setReloadCount((n) => n + 1);
  }

  if (jobId === null || state === null) {
    return (
      <div className="page-content page-content--large">
        <header className="review-header">
          <a href="/jobs" className="btn btn-sm btn-secondary">Back to jobs</a>
        </header>
        <div className="empty-card">
          <p className="loading-row empty-card-text">Loading…</p>
        </div>
      </div>
    );
  }

  if (state === "no-profile") {
    return (
      <div className="page-content page-content--large">
        <header className="review-header">
          <a href="/jobs" className="btn btn-sm btn-secondary">Back to jobs</a>
          <div className="review-title-block">
            <h1 className="review-title">Resume review</h1>
          </div>
        </header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  if (state === "missing") {
    return (
      <div className="page-content page-content--large">
        <header className="review-header">
          <a href="/jobs" className="btn btn-sm btn-secondary">Back to jobs</a>
          <div className="review-title-block">
            <h1 className="review-title">Job not found</h1>
          </div>
        </header>
        <div className="empty-card">
          <p className="empty-card-text">This job was not found.</p>
        </div>
      </div>
    );
  }

  if (state === "failed") {
    return (
      <div className="page-content page-content--large">
        <header className="review-header">
          <a href="/jobs" className="btn btn-sm btn-secondary">Back to jobs</a>
          <div className="review-title-block">
            <h1 className="review-title">Resume review</h1>
          </div>
        </header>
        <div className="empty-card">
          <div role="alert" className="alert alert-error">The job could not be loaded.</div>
          <button type="button" className="btn btn-secondary" onClick={retry}>Retry</button>
        </div>
      </div>
    );
  }

  const { job, resumes, bestTag } = state;
  const chosen = resumes.find((r) => r.tag === (picked ?? bestTag)) ?? resumes[0] ?? null;
  const description = (job.description ?? "").trim();

  return (
    <div className="page-content page-content--large">
      <header className="review-header">
        <a href="/jobs" className="btn btn-sm btn-secondary">Back to jobs</a>
        <div className="review-title-block">
          <h1 className="review-title">
            {(() => {
              const jobHref = safeHttpUrl(job.job_url);
              return jobHref ? (
                <a href={jobHref} target="_blank" rel="noopener noreferrer" className="review-title-link">
                  {job.title}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : job.title;
            })()}{" "}
            <span className="review-company">{job.company}</span>
          </h1>
        </div>
        <CoverLetterChip jobId={jobId} />
        {chosen && (
          <div className="review-resume-control">
            <label htmlFor="review-resume-select" className="review-resume-label">
              Resume
            </label>
            <select
              id="review-resume-select"
              className="input review-resume-select"
              value={chosen.tag}
              onChange={(e) => setPicked(e.target.value)}
            >
              {resumes.map((r) => (
                <option key={r.tag} value={r.tag}>
                  {r.tag}
                </option>
              ))}
            </select>
            <a
              href={`/resume?tag=${encodeURIComponent(chosen.tag)}&mode=edit`}
              className="btn btn-sm btn-secondary"
            >
              Edit
            </a>
          </div>
        )}
      </header>

      {chosen ? (
        <div className="review-layout">
          <section className="review-report-col">
            {description !== "" && (
              <Disclosure title="Job description">
                <div className="review-job-desc">{job.description}</div>
              </Disclosure>
            )}
            <FitReport jobId={jobId} tag={chosen.tag} />
          </section>
          <section className="review-viewer-col">
            <ResumeViewer
              tag={chosen.tag}
              ext={chosen.ext}
              edited={chosen.edited}
            />
          </section>
        </div>
      ) : (
        <div className="empty-card">
          <p className="empty-card-text">
            Import a resume on the <a href="/resume">Resume page</a> to review this job.
          </p>
        </div>
      )}
    </div>
  );
}
