"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Job } from "@/shared/types/csv";
import { formatLocation, safeHttpUrl } from "@/shared/lib/jobs-view";
import { formatPostedDate } from "@/shared/lib/date-format";
import { pageRange } from "@/shared/lib/pagination";
import { isSkippedStatus } from "@/shared/lib/status";
import { Pagination } from "@/shared/ui/pagination";
import { useChangeStatus } from "@/shared/ui/use-change-status";
import { FilterPanel } from "@/shared/ui/filter-panel";
import { JobsToolbar } from "@/shared/ui/jobs-toolbar";
import { useJobFilters } from "@/shared/ui/use-job-filters";

function formatSkippedDate(iso: string | undefined, currentYear: number): string {
  const value = (iso ?? "").trim();
  if (!value || Number.isNaN(Date.parse(value))) return "—";
  return formatPostedDate(value.slice(0, 10), currentYear);
}

export default function ArchivedPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [noProfile, setNoProfile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestedPage, setPage] = useState(1);
  const tableRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef(1);
  const restoringRef = useRef(new Set<string>());

  const onUpdated = useCallback((updated: Job) => {
    setJobs((prev) => prev.map((job) => (job.job_id === updated.job_id ? updated : job)));
  }, []);
  const { changeStatus, pending } = useChangeStatus(onUpdated);

  const handleRestore = useCallback(
    async (job: Job) => {
      if (restoringRef.current.has(job.job_id)) return;
      restoringRef.current.add(job.job_id);
      try {
        await changeStatus(job, "");
      } finally {
        restoringRef.current.delete(job.job_id);
      }
    },
    [changeStatus]
  );

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/jobs");
        if (res.status === 400) {
          setNoProfile(true);
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setJobs(await res.json());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load archived jobs");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const archived = useMemo(
    () =>
      jobs
        .filter((job) => isSkippedStatus(job.status))
        .sort(
          (a, b) =>
            (b.status_updated_at || "").localeCompare(a.status_updated_at || "") ||
            (a.title || "").localeCompare(b.title || "")
        ),
    [jobs]
  );

  const { rows: visible, toolbar, panel } = useJobFilters(archived, () => setPage(1));
  const { page, pageCount, start, end } = pageRange(requestedPage, visible.length);
  if (requestedPage !== page) setPage(page);

  useEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    const table = tableRef.current;
    if (!table) return;
    table.scrollTop = 0;
    if (window.matchMedia?.("(max-width: 768px)").matches) {
      table.scrollIntoView?.({ block: "start" });
    }
  }, [page]);

  const countLabel = archived.length === 1 ? "archived job" : "archived jobs";
  const resultCount = pageCount > 1
    ? `Showing ${start + 1}–${end} of ${visible.length} archived jobs`
    : `${visible.length}${toolbar.filterCount > 0 || toolbar.query.trim() ? ` of ${archived.length}` : ""} ${countLabel}`;

  if (noProfile) {
    return (
      <div className="page-content page-content--large">
        <header className="page-header"><h1 className="page-title">Archived</h1></header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  return (
    <div className="page-content page-content--large table-page">
      <header className="page-header">
        <h1 className="page-title">Archived</h1>
      </header>

      {error && <div className="alert alert-error">{error}</div>}

      {!loading && archived.length > 0 && (
        <>
          <JobsToolbar {...toolbar} />
          {toolbar.open && <FilterPanel {...panel} showStatuses={false} />}
          <span className="count-badge archived-count" aria-live="polite">
            {resultCount}
          </span>
        </>
      )}
      {loading ? (
        <p className="loading-row page-loading">Loading...</p>
      ) : archived.length === 0 ? (
        <div className="empty-card">
          <p className="empty-card-text">No archived jobs.</p>
          <p className="empty-card-sub">Use Skip on the Jobs page to move a job here.</p>
        </div>
      ) : visible.length === 0 ? (
        <p className="empty-state">No jobs match these filters.</p>
      ) : (
        <>
          <div ref={tableRef} className="table-wrap table-wrap--cards jobs-table-scroll">
            <table className="jobs-table jobs-table--cards archived-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Company</th>
                  <th>Location</th>
                  <th>Skipped</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(start, end).map((job) => {
                  const title = job.title || "job";
                  const jobHref = safeHttpUrl(job.job_url);
                  const skippedDate = formatSkippedDate(job.status_updated_at, new Date().getFullYear());
                  return (
                    <tr key={job.job_id} className="job-row job-row--skipped">
                      <td className="job-title-cell" data-label="Title">
                        {jobHref ? (
                          <a href={jobHref} target="_blank" rel="noopener noreferrer" className="archived-title archived-title-link">
                            {title}
                          </a>
                        ) : (
                          <span className="archived-title">{title}</span>
                        )}
                      </td>
                      <td className="job-company-cell" data-label="Company">{job.company || "—"}</td>
                      <td className="muted archived-location-cell" data-label="Location">{formatLocation(job) || "—"}</td>
                      <td className="muted archived-date-cell" data-label="Skipped">
                        {skippedDate !== "—" ? <time dateTime={job.status_updated_at}>{skippedDate}</time> : "—"}
                      </td>
                      <td className="action-cell">
                        <div className="row-actions row-actions--end">
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost archived-restore-btn"
                            aria-label={`Restore ${title}`}
                            disabled={pending.has(job.job_id)}
                            onClick={() => handleRestore(job)}
                          >
                            Restore
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageCount={pageCount} onChange={setPage} />
        </>
      )}
    </div>
  );
}
