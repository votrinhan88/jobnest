"use client";

import { useEffect, useRef, useState } from "react";
import type { Job, JobStatus } from "@/shared/types/csv";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { isSnapshot, resumeTagOf } from "@/shared/lib/resumes/snapshots";
import type { SubmittedState } from "@/shared/types/submitted";
import type { CoverLetterMeta } from "@/shared/types/cover-letters/meta-store";
import type { SubmittedCoverLetterEntry } from "@/shared/types/submitted-cover-letters";
import { isRemote, statusLabel } from "@/shared/lib/status";
import { formatLastSeen, isClosed, isStale } from "@/shared/lib/lifecycle";
import { firstSeenDays, isReposted } from "@/shared/lib/posting-signals";
import { formatLocation, safeHttpUrl } from "@/shared/lib/jobs-view";
import { normalizeTag } from "@/shared/lib/tag";
import { formatPostedDate } from "@/shared/lib/date-format";
import { StatusMenu } from "@/shared/ui/status-menu";
import { LifecycleIcon, StatusActionButton, StatusIcon } from "@/shared/ui/status-icon";
import { useToast } from "@/shared/ui/toast";
import { Tooltip } from "@/shared/ui/tooltip";
import { ResumeFit } from "@/shared/ui/resume-fit";
import { DocumentTypeahead } from "@/shared/ui/document-typeahead";
import { NavigationButton } from "@/shared/ui/navigation-button";

export function formatSalary(job: Job): string | null {
  const min = job.min_amount ? parseFloat(job.min_amount) : null;
  const max = job.max_amount ? parseFloat(job.max_amount) : null;
  if (!min && !max) return null;
  const cur = job.currency || "";
  const iv = job.interval ? ` / ${job.interval}` : "";
  if (min && max) return `${cur} ${min.toLocaleString()} – ${max.toLocaleString()}${iv}`;
  if (min) return `${cur} ${min.toLocaleString()}+${iv}`;
  return `${cur} up to ${max!.toLocaleString()}${iv}`;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function StatusChip({ status, iconOnly = false }: { status: JobStatus; iconOnly?: boolean }) {
  const label = statusLabel(status);
  const colour = `status-chip status-chip--${status || "none"}`;
  if (!iconOnly) {
    return (
      <span className={`${colour} status-chip--with-icon`}>
        <StatusIcon status={status} />
        {label}
      </span>
    );
  }
  return (
    <Tooltip label={label}>
      <span className={`${colour} status-chip--icon`} role="img" aria-label={label}>
        <StatusIcon status={status} />
      </span>
    </Tooltip>
  );
}

export function TriageButtons({
  job,
  busy,
  onChange,
}: {
  job: Job;
  busy: boolean;
  onChange: (job: Job, next: JobStatus) => void;
}) {
  if (job.status) return null;
  return (
    <>
      <StatusActionButton status="shortlisted" verb="Shortlist" onClick={() => onChange(job, "shortlisted")} disabled={busy} />
      <StatusActionButton status="skipped" verb="Skip" onClick={() => onChange(job, "skipped")} disabled={busy} />
    </>
  );
}

function parseResumes(data: unknown): ResumeMeta[] {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return [];
  const list = (data as { resumes?: unknown }).resumes;
  return Array.isArray(list) ? (list as ResumeMeta[]) : [];
}

function parseSubmitted(data: unknown): SubmittedState | null {
  if (typeof data !== "object" || data === null || Array.isArray(data) || !("submitted" in data)) return null;
  const record = data as { submitted?: unknown; changed?: unknown; available?: unknown; resumeTag?: unknown };
  const sub =
    typeof record.submitted === "object" && record.submitted !== null && !Array.isArray(record.submitted)
      ? (record.submitted as SubmittedState["submitted"])
      : null;
  return {
    submitted: sub,
    changed: Boolean(record.changed),
    available: record.available !== false,
    resumeTag: typeof record.resumeTag === "string" ? record.resumeTag : undefined,
  };
}

function JobResumeField({ jobId, suggestedTag }: { jobId: string; suggestedTag: string }) {
  const toast = useToast();
  const [resumes, setResumes] = useState<ResumeMeta[]>([]);
  const [submission, setSubmission] = useState<SubmittedState | null>(null);
  const [pendingTag, setPendingTag] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const [resumesRes, submittedRes] = await Promise.all([
        fetch("/api/resumes", { signal: controller.signal }).catch(() => null),
        fetch(`/api/jobs/${encodeURIComponent(jobId)}/submitted`, { signal: controller.signal }).catch(() => null),
      ]);
      if (controller.signal.aborted) return;
      if (resumesRes?.ok) {
        const data: unknown = await resumesRes.json().catch(() => null);
        if (!controller.signal.aborted) setResumes(parseResumes(data));
      }
      if (submittedRes?.ok) {
        const data: unknown = await submittedRes.json().catch(() => null);
        const parsed = parseSubmitted(data);
        if (!controller.signal.aborted && parsed) {
          setSubmission(parsed);
        }
      }
    }
    load();
    return () => {
      controller.abort();
    };
  }, [jobId]);

  const currentResumes = resumes.filter((item) => !isSnapshot(item));
  const submitted = submission?.submitted;
  const unavailable = Boolean(submitted && submission?.available === false);
  const unavailableValue = ":unavailable";
  const savedTag = unavailable ? unavailableValue
    : submitted ? (submission?.resumeTag ?? resumeTagOf(resumes, submitted.tag) ?? submitted.tag) : "";
  const selectedTag = pendingTag ?? savedTag;
  const snapshotOnly = selectedTag !== "" && !currentResumes.some((item) => item.tag === selectedTag);

  async function onSelect(nextTag: string) {
    if (saving || nextTag === unavailableValue) return;
    setPendingTag(nextTag);
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/submitted`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: nextTag === "" ? null : nextTag }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = parseSubmitted(await res.json().catch(() => null));
      if (!parsed) throw new Error("Invalid response");
      setSubmission({
        ...parsed,
        resumeTag: parsed.submitted ? parsed.resumeTag ?? nextTag : undefined,
      });
    } catch {
      toast({ kind: "error", message: "Could not save the resume." });
    } finally {
      setPendingTag(null);
      setSaving(false);
    }
  }

  return (
    <div className="drawer-field drawer-field--resume">
      <DocumentTypeahead
        label="Resume"
        tags={[...(snapshotOnly && !unavailable ? [selectedTag] : []), ...currentResumes.map((item) => item.tag)]}
        value={selectedTag}
        unavailable={unavailable ? `${submitted?.tag} (Unavailable)` : undefined}
        disabled={saving}
        onSelect={(tag) => void onSelect(tag)}
        createPath="/resume"
        createParams={{ create: "1", prefill: suggestedTag }}
      />
      {submitted && (
        <div className="drawer-resume-meta">
          <span className="mono muted">{`v${submitted.version}`}</span>
          {!unavailable && (
            <NavigationButton path="/resume" params={{ tag: submitted.tag }} label="Open resume">Open</NavigationButton>
          )}
          {!unavailable && submission?.changed && <span className="lifecycle-badge lifecycle-badge--changed">Changed</span>}
        </div>
      )}
    </div>
  );
}

type LetterSubmission = { submitted: SubmittedCoverLetterEntry | null; changed: boolean };

function parseLetterSubmission(data: unknown): LetterSubmission | null {
  if (typeof data !== "object" || data === null || Array.isArray(data) || !("submitted" in data)) return null;
  const record = data as { submitted?: unknown; changed?: unknown };
  const submitted =
    typeof record.submitted === "object" && record.submitted !== null && !Array.isArray(record.submitted)
      ? (record.submitted as SubmittedCoverLetterEntry)
      : null;
  return { submitted, changed: Boolean(record.changed) };
}

function JobCoverLetterField({ jobId, suggestedTag }: { jobId: string; suggestedTag: string }) {
  const toast = useToast();
  const [letters, setLetters] = useState<CoverLetterMeta[]>([]);
  const [submission, setSubmission] = useState<LetterSubmission | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const [listRes, submittedRes] = await Promise.all([
        fetch("/api/cover-letters", { signal: controller.signal }).catch(() => null),
        fetch(`/api/jobs/${encodeURIComponent(jobId)}/cover-letter`, { signal: controller.signal }).catch(() => null),
      ]);
      if (controller.signal.aborted) return;
      if (listRes?.ok) {
        const data: unknown = await listRes.json().catch(() => null);
        if (!controller.signal.aborted && Array.isArray(data)) {
          setLetters((data as CoverLetterMeta[]).filter((item) => typeof item?.tag === "string"));
        }
      }
      if (submittedRes?.ok) {
        const parsed = parseLetterSubmission(await submittedRes.json().catch(() => null));
        if (!controller.signal.aborted && parsed) setSubmission(parsed);
      }
    }
    void load();
    return () => controller.abort();
  }, [jobId]);

  const submitted = submission?.submitted ?? null;
  const missing = submitted !== null && !letters.some((item) => item.tag === submitted.tag);

  async function onSelect(tag: string) {
    if (saving) return;
    setSaving(true);
    try {
      const url = `/api/jobs/${encodeURIComponent(jobId)}/cover-letter`;
      const res =
        tag === ""
          ? await fetch(url, { method: "DELETE" })
          : await fetch(url, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ tag }),
            });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const parsed = parseLetterSubmission(await res.json().catch(() => null));
      if (!parsed) throw new Error("Invalid response");
      setSubmission(parsed);
    } catch {
      toast({ kind: "error", message: "Could not save the cover letter." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="drawer-field drawer-field--resume">
      <DocumentTypeahead
        label="Cover letter"
        tags={[...(missing ? [submitted.tag] : []), ...letters.map((item) => item.tag)]}
        value={submitted?.tag ?? ""}
        disabled={saving}
        onSelect={(tag) => void onSelect(tag)}
        createPath="/cover-letters"
        createParams={{ newFor: jobId, prefill: suggestedTag }}
      />
      {submitted && (
        <div className="drawer-resume-meta">
          <span className="mono muted">{`v${submitted.version}`}</span>
          {!missing && (
            <NavigationButton path={`/cover-letters/${encodeURIComponent(submitted.tag)}`} label="Open cover letter">Open</NavigationButton>
          )}
          {submission?.changed && <span className="lifecycle-badge lifecycle-badge--changed">Changed</span>}
        </div>
      )}
    </div>
  );
}

export function JobDialog({
  job,
  busy,
  onClose,
  onChange,
}: {
  job: Job;
  busy: boolean;
  onClose: () => void;
  onChange: (job: Job, next: JobStatus) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [detailsJobId, setDetailsJobId] = useState<string | null>(null);
  const detailsOpen = detailsJobId === job.job_id;
  const titleId = `job-dialog-title-${job.job_id}`;
  const detailsId = `job-dialog-details-${job.job_id}`;
  const salary = formatSalary(job);
  const suggestedTag = normalizeTag(`${job.title} ${job.company}`);
  const remote = isRemote(job.is_remote);
  const extra = job as Record<string, string>;
  const ageDays = firstSeenDays(job.first_seen_at);
  const reposted = isReposted(job.first_seen_at, job.date_posted);
  const locationText = job.location ? formatLocation(job) : "";
  const summaryParts = [
    locationText,
    remote ? "Remote" : "",
    extra["job_type"]?.trim() ?? "",
    extra["job_level"]?.trim() ?? "",
  ].filter(Boolean);
  const rawPosted = (job.date_posted ?? "").trim();
  const formattedPosted = rawPosted ? formatPostedDate(rawPosted, new Date().getFullYear()) : "—";
  const postedText = formattedPosted !== "—" ? formattedPosted : rawPosted || "—";
  const secondaryParts = [extra["site"]?.trim() ?? "", `Posted ${postedText}`].filter(Boolean);
  const directHref = safeHttpUrl(extra["job_url_direct"]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "Tab" || !dialogRef.current) return;
    const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (n) => n.offsetParent !== null || n === document.activeElement
    );
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (e.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
      >
        <div className="drawer-header">
          <div className="drawer-header-main">
            <h2 id={titleId} className="drawer-title">
              {(() => {
                const href = safeHttpUrl(job.job_url);
                return href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="drawer-title-link">
                    {job.title || "—"}
                    <span className="sr-only"> (opens in a new tab)</span>
                    <svg className="drawer-title-icon" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                      <path d="M4.5 2.5h5v5M9.5 2.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                  </a>
                ) : (
                  <span className="drawer-title-link">{job.title || "—"}</span>
                );
              })()}
            </h2>
            <p className="drawer-company">{job.company || "—"}</p>
            {summaryParts.length > 0 && (
              <p className="drawer-summary">{summaryParts.join(" · ")}</p>
            )}
            {salary && <p className="drawer-salary salary-display">{salary}</p>}
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-btn drawer-close"
            onClick={onClose}
            aria-label="Close job details"
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="drawer-body">
          <div className="drawer-field">
            <span className="drawer-label">Status</span>
            <StatusChip status={job.status} />
          </div>

          <ResumeFit jobId={job.job_id} key={job.job_id} />

          <div className="drawer-documents">
            <JobResumeField jobId={job.job_id} suggestedTag={suggestedTag} key={`resume-${job.job_id}`} />
            <JobCoverLetterField jobId={job.job_id} suggestedTag={suggestedTag} key={`cover-letter-${job.job_id}`} />
          </div>

          <div className="drawer-meta-row">
            <span className="drawer-meta-line">{secondaryParts.join(" · ")}</span>
            <button
              type="button"
              className="drawer-details-toggle"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsJobId((current) => (current === job.job_id ? null : job.job_id))}
            >
              Details
            </button>
          </div>

          {detailsOpen && (
            <div id={detailsId} className="drawer-details">
              <div className="drawer-field">
                <span className="drawer-label">First seen</span>
                <span className="mono">{formatLastSeen(job.first_seen_at)}</span>
                {ageDays !== null && (
                  <span className="muted">
                    {ageDays === 1 ? "1 day ago" : `${ageDays} days ago`}
                  </span>
                )}
              </div>

              <div className="drawer-field">
                <span className="drawer-label">Last seen</span>
                <span className="mono">{formatLastSeen(job.last_seen_at)}</span>
                {isClosed(job.closed_at) ? (
                  <span className="lifecycle-badge lifecycle-badge--closed">
                    <LifecycleIcon kind="closed" size={12} />
                    Closed
                  </span>
                ) : isStale(job.last_seen_at) ? (
                  <span className="lifecycle-badge lifecycle-badge--stale">
                    <LifecycleIcon kind="stale" size={12} />
                    Stale
                  </span>
                ) : null}
              </div>

              {isClosed(job.closed_at) && (
                <div className="drawer-field">
                  <span className="drawer-label">Closed</span>
                  <span className="mono">
                    {formatLastSeen(job.closed_at)}
                    {job.closed_reason ? ` · ${job.closed_reason}` : ""}
                  </span>
                </div>
              )}

              {reposted && (
                <div className="drawer-field">
                  <span className="drawer-label">Board date</span>
                  <span>Later than the first sighting</span>
                </div>
              )}

              {extra["company_industry"] && (
                <div className="drawer-field">
                  <span className="drawer-label">Industry</span>
                  <span>{extra["company_industry"]}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="drawer-footer">
          <div className="drawer-footer-left">
            <TriageButtons job={job} busy={busy} onChange={onChange} />
            <StatusMenu
              current={job.status}
              jobTitle={job.title || "job"}
              disabled={busy}
              onSelect={(s) => onChange(job, s)}
            />
          </div>
          {directHref && (
            <a
              href={directHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm"
            >
              Apply directly
            </a>
          )}
        </div>
      </div>
    </>
  );
}
