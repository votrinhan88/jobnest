import { memo, useMemo, useState, type ReactNode } from "react";
import type { Job } from "@/shared/types/csv";
import type { StatusLogEntry } from "@/shared/types/status-log";
import { formatCompactSalary, formatLocation, sortJobs, type SortDir, type SortKey } from "@/shared/lib/jobs-view";
import { formatPostedDate } from "@/shared/lib/date-format";
import { isClosed, isNew, isStale } from "@/shared/lib/lifecycle";
import { statusLabel } from "@/shared/lib/status";
import { StatusChip } from "@/shared/ui/job-dialog";
import { LifecycleIcon, type LifecycleKind } from "@/shared/ui/status-icon";
import { Tooltip } from "@/shared/ui/tooltip";
import { RowActions } from "@/shared/ui/job-row-actions";
import type { ChangeStatus, OpenJob } from "@/shared/lib/applications-types";

type AppSortKey = Exclude<SortKey, "posted" | "seen"> | "applied";
type AppSort = { key: AppSortKey; dir: SortDir };

const COLUMNS: { key: AppSortKey; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "company", label: "Company" },
  { key: "location", label: "Location" },
  { key: "applied", label: "Applied" },
  { key: "salary", label: "Salary" },
  { key: "status", label: "Status" },
];

const INITIAL_SORT: AppSort = { key: "applied", dir: "desc" };

function nextAppSort(previous: AppSort, key: AppSortKey): AppSort {
  if (previous.key === key) return { key, dir: previous.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "applied" || key === "salary" ? "desc" : "asc" };
}

function buildAppliedMap(entries: StatusLogEntry[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const entry of entries) {
    if (entry.to === "applied" && entry.at) {
      map.set(entry.job_id, entry.at);
    }
  }
  return map;
}

function sortApplicationJobs(jobs: Job[], sort: AppSort, appliedByJob: Map<string, string>): Job[] {
  if (sort.key !== "applied") {
    return sortJobs(jobs, sort.key, sort.dir);
  }
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...jobs].sort((a, b) => {
    const atA = appliedByJob.get(a.job_id) ?? "";
    const atB = appliedByJob.get(b.job_id) ?? "";
    if (atA === "" || atB === "") {
      if (atA === atB) return 0;
      return atA === "" ? 1 : -1;
    }
    if (atA < atB) return -sign;
    if (atA > atB) return sign;
    return 0;
  });
}

function SortIcon({ dir }: { dir: SortDir | null }) {
  return (
    <svg className="sort-icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      {dir !== "desc" && <path d="M2.5 4.5L5 2l2.5 2.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity={dir ? 1 : 0.35} />}
      {dir !== "asc" && <path d="M2.5 5.5L5 8l2.5-2.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity={dir ? 1 : 0.35} />}
    </svg>
  );
}

function SortHeader({
  label,
  sortKey,
  active,
  dir,
  onToggle,
}: {
  label: string;
  sortKey: AppSortKey;
  active: boolean;
  dir: SortDir | null;
  onToggle: (key: AppSortKey) => void;
}) {
  return (
    <th aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="sort-btn" onClick={() => onToggle(sortKey)}>
        {label}
        <SortIcon dir={active ? dir : null} />
      </button>
    </th>
  );
}

function LifecycleMark({ kind, label }: { kind: LifecycleKind; label: string }) {
  return (
    <Tooltip label={label}>
      <span className={`lifecycle-badge lifecycle-badge--${kind} lifecycle-badge--icon`} role="img" aria-label={label}>
        <LifecycleIcon kind={kind} size={12} />
      </span>
    </Tooltip>
  );
}

const ApplicationRow = memo(function ApplicationRow({
  job,
  appliedAt,
  crawlAt,
  currentYear,
  selected,
  onOpen,
  actions,
}: {
  job: Job;
  appliedAt: string;
  crawlAt: number | null;
  currentYear: number;
  selected: boolean;
  onOpen: OpenJob;
  actions: ReactNode;
}) {
  const salary = formatCompactSalary(job);
  const location = formatLocation(job) || "—";
  const appliedLabel = appliedAt ? formatPostedDate(appliedAt.slice(0, 10), currentYear) : "—";
  const applied = appliedAt && appliedLabel !== "—" ? <time dateTime={appliedAt}>{appliedLabel}</time> : "—";
  const closed = isClosed(job.closed_at);
  const stale = !closed && isStale(job.last_seen_at);
  return (
    <tr className={`job-row job-row--${job.status || "none"}${selected ? " job-row--selected" : ""}`}>
      <td className="job-title-cell" data-label="Title">
        <button type="button" className="job-link" onClick={(e) => onOpen(job, e.currentTarget)}>
          {job.title || "—"}
        </button>
      </td>
      <td className="job-company-cell" data-label="Company">{job.company || "—"}</td>
      <td className="job-detail job-location-cell" data-label="Location">{location}</td>
      <td className="job-detail applied-cell" data-label="Applied">
        {applied}
      </td>
      <td className="job-detail job-salary-cell" data-label="Salary">{salary || "—"}</td>
      <td className="job-status-cell" data-label="Status">
        <span className="status-action-state">
          {job.status ? <StatusChip status={job.status} iconOnly /> : <span className="sr-only">{statusLabel("")}</span>}
          {isNew(job.first_seen_at, crawlAt) && <LifecycleMark kind="new" label="New" />}
          {closed ? <LifecycleMark kind="closed" label="Closed" /> : stale ? <LifecycleMark kind="stale" label="Stale" /> : null}
        </span>
      </td>
      <td className="job-actions-cell" data-label="Actions">
        <div className="row-actions row-actions--end">{actions}</div>
      </td>
      <td className="application-mobile-meta" colSpan={COLUMNS.length + 1}>
        Location: {location} · Applied: {applied} · Salary: {salary || "—"}
      </td>
    </tr>
  );
});

export function TableView({
  jobs,
  logEntries = [],
  crawlAt,
  selectedId = null,
  pending,
  onChange,
  onOpen,
}: {
  jobs: Job[];
  logEntries?: StatusLogEntry[];
  crawlAt: number | null;
  selectedId?: string | null;
  pending: Set<string>;
  onChange: ChangeStatus;
  onOpen: OpenJob;
}) {
  const [sort, setSort] = useState<AppSort>(INITIAL_SORT);
  const appliedByJob = useMemo(() => buildAppliedMap(logEntries), [logEntries]);
  const sorted = useMemo(() => sortApplicationJobs(jobs, sort, appliedByJob), [jobs, sort, appliedByJob]);
  const currentYear = new Date().getFullYear();

  return (
    <div className="table-wrap table-wrap--cards">
      <div className="applications-sort-bar">
        <label className="applications-sort-label" htmlFor="applications-sort-select">Sort</label>
        <select
          id="applications-sort-select"
          className="input applications-sort-select"
          aria-label="Sort by"
          value={sort.key}
          onChange={(e) => {
            const key = e.target.value as AppSortKey;
            setSort({ key, dir: key === "applied" || key === "salary" ? "desc" : "asc" });
          }}
        >
          {COLUMNS.map(({ key, label }) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-secondary btn-sm applications-sort-dir"
          aria-label={sort.dir === "asc" ? "Sort descending" : "Sort ascending"}
          onClick={() => setSort((previous) => ({ ...previous, dir: previous.dir === "asc" ? "desc" : "asc" }))}
        >
          <SortIcon dir={sort.dir} />
          <span>{sort.dir === "asc" ? "Asc" : "Desc"}</span>
        </button>
      </div>
      <table className="jobs-table jobs-table--cards jobs-table--compact applications-table">
        <thead>
          <tr>
            {COLUMNS.map(({ key, label }) => (
              <SortHeader
                key={key}
                sortKey={key}
                label={label}
                active={sort.key === key}
                dir={sort.dir}
                onToggle={(nextKey) => setSort((previous) => nextAppSort(previous, nextKey))}
              />
            ))}
            <th scope="col" className="job-actions-cell">Actions</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((job) => (
            <ApplicationRow
              key={job.job_id}
              job={job}
              appliedAt={appliedByJob.get(job.job_id) ?? ""}
              crawlAt={crawlAt}
              currentYear={currentYear}
              selected={selectedId === job.job_id}
              onOpen={onOpen}
              actions={<RowActions job={job} busy={pending.has(job.job_id)} onChange={onChange} />}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
