"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Job } from "@/shared/types/csv";
import { isSkippedStatus, isTrackedStatus, statusLabel } from "@/shared/lib/status";
import { latestCrawlAt } from "@/shared/lib/lifecycle";
import { DEFAULT_SORT, sortJobs, type SortKey } from "@/shared/lib/jobs-view";
import { pageRange } from "@/shared/lib/pagination";
import { useChangeStatus } from "@/shared/ui/use-change-status";
import { JobDialog, TriageButtons } from "@/shared/ui/job-dialog";
import { JobsTable, nextSort } from "@/features/jobs/ui/jobs-table";
import { RowActions } from "@/shared/ui/job-row-actions";
import { Pagination } from "@/shared/ui/pagination";
import { FilterPanel } from "@/shared/ui/filter-panel";
import { AddJobForm } from "@/features/jobs/ui/add-job-form";
import { JobsToolbar } from "@/shared/ui/jobs-toolbar";
import { useJobFilters } from "@/shared/ui/use-job-filters";

export default function JobsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noProfile, setNoProfile] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Job | null>(null);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [requestedPage, setPage] = useState(1);
  const tableRef = useRef<HTMLDivElement>(null);
  const previousPage = useRef(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const onUpdated = useCallback((updated: Job) => {
    setJobs((prev) => prev.map((j) => (j.job_id === updated.job_id ? updated : j)));
  }, []);
  const { changeStatus, pending } = useChangeStatus(onUpdated);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch("/api/jobs");
        if (res.status === 400) { setNoProfile(true); return; }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setJobs(await res.json());
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load jobs");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  const crawlAt = useMemo(() => latestCrawlAt(jobs), [jobs]);
  const listJobs = useMemo(() => jobs.filter((job) => !isSkippedStatus(job.status)), [jobs]);
  const { rows, toolbar, panel } = useJobFilters(listJobs, () => setPage(1), crawlAt);
  const { query, filterCount } = toolbar;
  const visible = useMemo(
    () => sortJobs(rows, sort.key, sort.dir),
    [rows, sort]
  );
  const { page, pageCount, start, end } = pageRange(requestedPage, visible.length);
  if (requestedPage !== page) setPage(page);

  useEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    const table = tableRef.current;
    if (!table) return;
    table.scrollTop = 0;
    if (window.matchMedia?.("(max-width: 768px)").matches) {
      table.scrollIntoView({ block: "start" });
    }
  }, [page]);

  const resultCount = pageCount > 1
    ? `Showing ${start + 1}–${end} of ${visible.length} jobs`
    : `${visible.length}${filterCount > 0 || query.trim() ? ` of ${listJobs.length}` : ""} ${listJobs.length === 1 ? "job" : "jobs"}`;
  const selectedJob = selectedId ? jobs.find((j) => j.job_id === selectedId) ?? null : null;

  function openDrawer(job: Job, opener: HTMLElement) {
    openerRef.current = opener;
    setSelectedId(job.job_id);
  }

  function closeDrawer() {
    setSelectedId(null);
    const opener = openerRef.current;
    requestAnimationFrame(() => opener?.focus());
  }

  function toggleSort(key: SortKey) {
    setPage(1);
    setSort((prev) => nextSort(prev, key));
  }

  if (noProfile) {
    return (
      <div className="page-content page-content--large">
        <header className="page-header"><h1 className="page-title">Jobs</h1></header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  return (
    <div className="page-content page-content--large jobs-page table-page">
      <header className="page-header">
        <h1 className="page-title">Jobs</h1>
      </header>

      {!loading && listJobs.length === 0 && (
        <div className="jobs-toolbar">
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
            Add job
          </button>
        </div>
      )}
      {!loading && listJobs.length > 0 && (
        <>
          <JobsToolbar {...toolbar} onAddJob={() => setAdding(true)} />
          {added && (
            <p role="status" className="count-badge jobs-count">
              Added {added.title} at {added.company} as {statusLabel(added.status)}.
              {isTrackedStatus(added.status) && (
                <>
                  {" "}
                  <a href="/applications">Open Applications</a>
                </>
              )}
            </p>
          )}
          {toolbar.open && <FilterPanel {...panel} />}
          <span className="count-badge jobs-count" aria-live="polite">
            {resultCount}
          </span>
        </>
      )}
      {adding && (
        <AddJobForm
          onCancel={() => setAdding(false)}
          onAdded={(job) => {
            setJobs((prev) => [...prev, job]);
            setAdded(job);
            setAdding(false);
          }}
        />
      )}

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <div className="loading-row">Loading...</div>
      ) : visible.length === 0 ? (
        <p className="empty-state">
          {jobs.length === 0
            ? "No jobs yet. Run a scrape to populate this list."
            : listJobs.length === 0
              ? "No active jobs. Skipped jobs are in Archived."
              : "No jobs match these filters."}
        </p>
      ) : (
        <JobsTable
          compact
          scrollRef={tableRef}
          jobs={visible.slice(start, end)}
          sort={sort}
          onSort={toggleSort}
          crawlAt={crawlAt}
          selectedId={selectedId}
          onOpen={openDrawer}
          renderActions={(job) => (
            <>
              <TriageButtons job={job} busy={pending.has(job.job_id)} onChange={changeStatus} />
              {job.status && <RowActions job={job} busy={pending.has(job.job_id)} onChange={changeStatus} />}
            </>
          )}
        />
      )}

      <Pagination page={page} pageCount={pageCount} onChange={setPage} />

      {selectedJob && (
        <JobDialog
          job={selectedJob}
          busy={pending.has(selectedJob.job_id)}
          onClose={closeDrawer}
          onChange={changeStatus}
        />
      )}
    </div>
  );
}
