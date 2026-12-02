import { memo, type ReactNode, type Ref } from "react";
import type { Job } from "@/shared/types/csv";
import { formatCompactSalary, formatLocation, type SortDir, type SortKey } from "@/shared/lib/jobs-view";
import { formatPostedDate } from "@/shared/lib/date-format";
import { isClosed, isNew, isStale } from "@/shared/lib/lifecycle";
import { statusLabel } from "@/shared/lib/status";
import { StatusChip, formatSalary } from "@/shared/ui/job-dialog";
import { LifecycleIcon, type LifecycleKind } from "@/shared/ui/status-icon";
import { Tooltip } from "@/shared/ui/tooltip";

export type JobsSort = { key: SortKey; dir: SortDir };

const SORT_COLUMNS: { key: SortKey; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "company", label: "Company" },
  { key: "location", label: "Location" },
  { key: "posted", label: "Posted" },
  { key: "salary", label: "Salary" },
];

export function nextSort(previous: JobsSort, key: SortKey): JobsSort {
  if (previous.key === key) return { key, dir: previous.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "posted" || key === "salary" ? "desc" : "asc" };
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
  suffix,
}: {
  label: string;
  sortKey: SortKey;
  active: boolean;
  dir: SortDir | null;
  onToggle: (key: SortKey) => void;
  suffix?: string;
}) {
  return (
    <th aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="sort-btn" onClick={() => onToggle(sortKey)}>
        {label}
        <SortIcon dir={active ? dir : null} />
      </button>
      {suffix && <span className="sort-suffix">{suffix}</span>}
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

const JobRow = memo(function JobRow({
  job,
  crawlAt,
  currentYear,
  compact,
  selected,
  onOpen,
  actions,
}: {
  job: Job;
  crawlAt: number | null;
  currentYear: number;
  compact: boolean;
  selected: boolean;
  onOpen: (job: Job, opener: HTMLElement) => void;
  actions: ReactNode;
}) {
  const salary = compact ? formatCompactSalary(job) : formatSalary(job);
  const posted = (compact ? formatPostedDate(job.date_posted, currentYear) : job.date_posted) || "—";
  const closed = isClosed(job.closed_at);
  const stale = !closed && isStale(job.last_seen_at);
  const status = (
    <span className="status-action-state">
      {job.status ? <StatusChip status={job.status} iconOnly /> : <span className="sr-only">{statusLabel("")}</span>}
      {isNew(job.first_seen_at, crawlAt) && <LifecycleMark kind="new" label="New" />}
      {closed ? <LifecycleMark kind="closed" label="Closed" /> : stale ? <LifecycleMark kind="stale" label="Stale" /> : null}
    </span>
  );
  const rowActions = <div className="row-actions row-actions--end">{actions}</div>;
  return (
    <tr className={`job-row job-row--${job.status || "none"}${selected ? " job-row--selected" : ""}`}>
      <td className="job-title-cell" data-label="Title">
        <button type="button" className="job-link" onClick={(e) => onOpen(job, e.currentTarget)}>
          {job.title || "—"}
        </button>
      </td>
      <td className="job-company-cell" data-label="Company">{job.company || "—"}</td>
      <td className={compact ? "job-detail" : "muted"} data-label="Location">{formatLocation(job) || "—"}</td>
      <td className={compact ? "job-detail posted-cell" : "muted mono posted-cell"} data-label="Posted">
        {compact && posted !== "—" ? <time dateTime={job.date_posted}>{posted}</time> : posted}
      </td>
      <td className={compact ? "job-detail" : "salary-display"} data-label="Salary">{salary || "—"}</td>
      {compact ? (
        <>
          <td className="job-status-cell" data-label="Status">{status}</td>
          <td className="job-actions-cell" data-label="Actions">{rowActions}</td>
        </>
      ) : (
        <td className="status-action-cell" data-label="Status">
          <div className="status-action">
            {status}
            <span className="status-action-divider" aria-hidden="true" />
            {rowActions}
          </div>
        </td>
      )}
    </tr>
  );
});

export function JobsTable({
  jobs,
  sort,
  onSort,
  crawlAt,
  selectedId,
  onOpen,
  renderActions,
  compact = false,
  scrollRef,
}: {
  jobs: Job[];
  sort: JobsSort;
  onSort: (key: SortKey) => void;
  crawlAt: number | null;
  selectedId: string | null;
  onOpen: (job: Job, opener: HTMLElement) => void;
  renderActions: (job: Job) => ReactNode;
  compact?: boolean;
  scrollRef?: Ref<HTMLDivElement>;
}) {
  const currentYear = new Date().getFullYear();
  const row = (job: Job) => (
    <JobRow
      key={job.job_id}
      job={job}
      crawlAt={crawlAt}
      currentYear={currentYear}
      compact={compact}
      selected={selectedId === job.job_id}
      onOpen={onOpen}
      actions={renderActions(job)}
    />
  );
  return (
    <div ref={scrollRef} className={`table-wrap table-wrap--cards${scrollRef ? " jobs-table-scroll" : ""}`}>
      <table className={`jobs-table jobs-table--cards${compact ? " jobs-table--compact" : ""}`}>
        <thead>
          <tr>
            {SORT_COLUMNS.map(({ key, label }) => (
              <SortHeader
                key={key}
                sortKey={key}
                label={label}
                active={sort.key === key}
                dir={sort.dir}
                onToggle={onSort}
              />
            ))}
            <SortHeader
              sortKey="status"
              label="Status"
              suffix={compact ? undefined : "| Action"}
              active={sort.key === "status"}
              dir={sort.dir}
              onToggle={onSort}
            />
            {compact && <th scope="col" className="job-actions-cell">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {jobs.map(row)}
        </tbody>
      </table>
    </div>
  );
}
