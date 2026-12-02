import type { GanttData } from "@/features/applications/lib/gantt";
import { statusLabel } from "@/shared/lib/status";
import { formatDate } from "@/shared/lib/date-format";
import { StatusIcon } from "@/shared/ui/status-icon";
import { COLUMNS } from "@/shared/lib/applications-types";

const DAY_MS = 24 * 60 * 60 * 1000;
const PX_PER_DAY = 22;

function shortDate(ms: number): string {
  return formatDate(ms, "short");
}

function mondayOnOrBefore(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export function GanttView({ data, now }: { data: GanttData; now?: number }) {
  if (data.rows.length === 0 || data.min === null || data.max === null) {
    return (
      <div className="empty-card">
        <p className="empty-card-text">No status history yet.</p>
        <p className="empty-card-sub">
          Shortlist jobs from the <a href="/jobs" className="link">Jobs</a> page. Each status change adds a bar here.
        </p>
      </div>
    );
  }

  const start = mondayOnOrBefore(data.min);
  const end = Math.max(data.max, start + 7 * DAY_MS);
  const width = Math.max(640, Math.ceil(((end - start) / DAY_MS) * PX_PER_DAY));
  const x = (ms: number) => ((ms - start) / (end - start)) * width;
  const ticks: number[] = [];
  for (let t = start; t <= end; t += 7 * DAY_MS) ticks.push(t);
  const todayMs = now ?? data.max;
  const showToday = todayMs >= start && todayMs <= end;
  const todayX = showToday ? x(todayMs) : 0;

  return (
    <section className="gantt" aria-label="Status history by job">
      <div className="gantt-legend" aria-hidden="true">
        {COLUMNS.map((s) => (
          <span key={s} className="gantt-legend-item">
            <StatusIcon status={s} size={12} className={`status-icon status-icon--${s || "none"}`} />
            {statusLabel(s)}
          </span>
        ))}
      </div>
      <div className="gantt-scroll">
        <div className="gantt-grid" style={{ ["--gantt-width" as string]: `${width}px` }}>
          <div className="gantt-axis">
            <div className="gantt-label gantt-label--axis">Job</div>
            <div className="gantt-track">
              {ticks.map((t) => (
                <span key={t} className="gantt-tick" style={{ left: x(t) }} aria-hidden="true">
                  {shortDate(t)}
                </span>
              ))}
              {showToday && (
                <span className="gantt-today-label" style={{ left: todayX }}>
                  Today
                </span>
              )}
            </div>
          </div>
          <ul className="gantt-rows">
            {data.rows.map((row) => (
              <li key={row.job_id} className="gantt-row">
                <div className="gantt-label">
                  <span className="gantt-title">{row.title}</span>
                  <span className="gantt-company">{row.company}</span>
                </div>
                <div className="gantt-track">
                  {ticks.map((t) => (
                    <span key={t} className="gantt-gridline" style={{ left: x(t) }} aria-hidden="true" />
                  ))}
                  {showToday && (
                    <span className="gantt-today-line" style={{ left: todayX }} aria-hidden="true" />
                  )}
                  {row.segments.map((seg) => {
                    const segWidth = Math.max(3, x(seg.end) - x(seg.start));
                    const statusText = statusLabel(seg.status);
                    const showText = segWidth >= statusText.length * 7 + 12;
                    const label = `${statusText}, ${shortDate(seg.start)} to ${shortDate(seg.end)}`;
                    return (
                      <span
                        key={`${seg.status}-${seg.start}`}
                        role="img"
                        aria-label={label}
                        className={`gantt-bar gantt-bar--${seg.status}`}
                        style={{ left: x(seg.start), width: segWidth }}
                      >
                        {showText && <span className="gantt-bar-label">{statusText}</span>}
                      </span>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
