"use client";

import { groupByStatus } from "@/features/applications/lib/kanban";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Job } from "@/shared/types/csv";
import { isActiveStatus, isTrackedStatus } from "@/shared/lib/status";
import type { StatusLogEntry } from "@/shared/types/status-log";
import { buildGanttRows } from "@/features/applications/lib/gantt";
import { latestCrawlAt } from "@/shared/lib/lifecycle";
import { useChangeStatus } from "@/shared/ui/use-change-status";
import { JobDialog } from "@/shared/ui/job-dialog";
import { TogglePill } from "@/shared/ui/toggle-pill";
import { GanttView } from "@/features/applications/ui/gantt-view";
import { KanbanView } from "@/features/applications/ui/kanban-view";
import { TableView } from "@/features/applications/ui/table-view";
import { COLUMNS } from "@/shared/lib/applications-types";

const VIEWS = ["kanban", "table", "gantt"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABELS: Record<View, string> = { kanban: "Kanban", table: "Table", gantt: "Gantt" };
const VIEW_KEY = "applications_view";
const subscribeToView = () => () => {};
const serverView = () => null;

function readStoredView(): View {
  try {
    const value = window.localStorage.getItem(VIEW_KEY);
    return (VIEWS as readonly string[]).includes(value ?? "") ? (value as View) : "kanban";
  } catch {
    return "kanban";
  }
}

function storeView(view: View): void {
  try {
    window.localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage can be blocked. The view then resets on reload, which is acceptable.
  }
}

export default function ApplicationsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [noProfile, setNoProfile] = useState(false);
  const storedView = useSyncExternalStore(subscribeToView, readStoredView, serverView);
  const [chosenView, setView] = useState<View | null>(null);
  const view = chosenView ?? storedView;
  const [log, setLog] = useState<{ entries: StatusLogEntry[]; now: number } | null>(null);
  const [logRevision, setLogRevision] = useState(0);
  const [logError, setLogError] = useState(false);

  const onUpdated = useCallback((updated: Job) => {
    setJobs((prev) => prev.map((j) => (j.job_id === updated.job_id ? updated : j)));
    setLogRevision((revision) => revision + 1);
  }, []);
  const { changeStatus, pending } = useChangeStatus(onUpdated);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const selectedJob = selectedId ? jobs.find((j) => j.job_id === selectedId) ?? null : null;

  function openJob(job: Job, opener: HTMLElement) {
    openerRef.current = opener;
    setSelectedId(job.job_id);
  }

  function closeJob() {
    setSelectedId(null);
    const opener = openerRef.current;
    requestAnimationFrame(() => opener?.focus());
  }

  const load = useCallback(() => fetch("/api/jobs")
    .then(async (res) => {
      if (res.status === 400) { setNoProfile(true); return; }
      if (!res.ok) throw new Error("Could not load applications");
      setJobs(await res.json());
    })
    .catch(() => setLoadError(true))
    .finally(() => setLoading(false)), []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (view !== "gantt" && view !== "table") return;
    let cancelled = false;
    async function loadLog() {
      try {
        const res = await fetch("/api/jobs/log");
        if (!res.ok) throw new Error("Could not load application history");
        const entries: StatusLogEntry[] = await res.json();
        if (!cancelled) {
          setLog({ entries, now: Date.now() });
          setLogError(false);
        }
      } catch {
        if (!cancelled) setLogError(true);
      }
    }
    loadLog();
    return () => {
      cancelled = true;
    };
  }, [view, logRevision]);

  function selectView(next: View) {
    if (view !== next) setLogError(false);
    setView(next);
    storeView(next);
  }

  if (noProfile) {
    return (
      <div className="page-content page-content--large">
        <header className="page-header"><h1 className="page-title">Applications</h1></header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  const tracked = jobs.filter((j) => isTrackedStatus(j.status));
  const activeCount = tracked.filter((j) => isActiveStatus(j.status)).length;
  const acceptedCount = tracked.filter((j) => j.status === "accepted").length;
  const rejectedCount = tracked.filter((j) => j.status === "rejected").length;
  const byStatus = groupByStatus(tracked, COLUMNS);

  return (
    <div className="page-content page-content--large">
      <header className="page-header page-header--row">
        <div>
          <h1 className="page-title">Applications</h1>
          <p className="page-subtitle applications-summary">
            {loading || loadError ? null : (
              <>
                <span className="applications-summary-value">{activeCount}</span>
                {` active application${activeCount !== 1 ? "s" : ""}, `}
                <span className="applications-summary-value">{acceptedCount}</span>
                {" accepted, "}
                <span className="applications-summary-value">{rejectedCount}</span>
                {" rejected"}
              </>
            )}
          </p>
        </div>
        <div className="view-toggle" role="group" aria-label="View">
          {VIEWS.map((v) => (
            <TogglePill
              key={v}
              variant="segment"
              className="view-btn"
              pressed={view === v}
              onClick={() => selectView(v)}
            >
              {VIEW_LABELS[v]}
            </TogglePill>
          ))}
        </div>
      </header>

      {loadError ? (
        <div className="alert alert-error" role="alert">
          Could not load applications
          <button type="button" className="link-btn" onClick={() => {
            setLoadError(false);
            setLoading(true);
            void load();
          }}>Retry</button>
        </div>
      ) : loading ? (
        <p className="loading-row page-loading">Loading…</p>
      ) : tracked.length === 0 ? (
        <div className="empty-card">
          <p className="empty-card-text">No applications yet.</p>
          <p className="empty-card-sub">Shortlist jobs from the <a href="/jobs" className="link">Jobs</a> page to start tracking.</p>
        </div>
      ) : view !== "table" && view !== "gantt" ? (
        <KanbanView byStatus={byStatus} pending={pending} onChange={changeStatus} onOpen={openJob} />
      ) : view === "table" ? (
        <TableView
          jobs={tracked}
          logEntries={log?.entries ?? []}
          crawlAt={latestCrawlAt(jobs)}
          selectedId={selectedId}
          pending={pending}
          onChange={changeStatus}
          onOpen={openJob}
        />
      ) : logError ? (
        <div className="alert alert-error" role="alert">
          Could not load application history
          <button type="button" className="link-btn" onClick={() => {
            setLogError(false);
            setLogRevision((revision) => revision + 1);
          }}>Retry</button>
        </div>
      ) : log ? (
        <GanttView
          data={buildGanttRows(log.entries, tracked, log.now)}
          now={log.now}
          onOpen={(jobId, opener) => {
            const job = tracked.find((candidate) => candidate.job_id === jobId);
            if (job) openJob(job, opener);
          }}
        />
      ) : (
        <p className="loading-row">Loading…</p>
      )}
      {selectedJob && (
        <JobDialog
          job={selectedJob}
          busy={pending.has(selectedJob.job_id)}
          onClose={closeJob}
          onChange={changeStatus}
        />
      )}
    </div>
  );
}
