import type { Job, JobStatus } from "@/shared/types/csv";
import type { StatusLogEntry } from "@/shared/types/status-log";

export interface GanttSegment {
  status: JobStatus;
  start: number;
  end: number;
}

export interface GanttRow {
  job_id: string;
  title: string;
  company: string;
  segments: GanttSegment[];
  lastActivity: number;
}

export interface GanttData {
  rows: GanttRow[];
  min: number | null;
  max: number | null;
}

interface Point {
  status: JobStatus;
  at: number;
}

// Undo writes the earlier timestamp back. A log entry that is earlier than the
// entries before it therefore cancels them, so the chart shows the restored history.
function historyFor(entries: StatusLogEntry[]): Point[] {
  const kept: Point[] = [];
  for (const entry of entries) {
    const at = Date.parse(entry.at);
    if (Number.isNaN(at)) continue;
    while (kept.length > 0 && kept[kept.length - 1].at > at) kept.pop();
    kept.push({ status: entry.to, at });
  }
  return kept;
}

function segmentsFrom(points: Point[], now: number): GanttSegment[] {
  const segments: GanttSegment[] = [];
  let open: GanttSegment | null = null;
  for (let i = 0; i < points.length; i++) {
    const { status, at } = points[i];
    if (open && open.status === status) continue;
    if (open) open.end = at;
    open = { status, start: at, end: now };
    segments.push(open);
  }
  return segments.filter((s) => s.status !== "" && s.end >= s.start);
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MIN_PX_PER_DAY = 4;

export type GanttRange = "30d" | "90d" | "all";

export const GANTT_RANGES: readonly { value: GanttRange; label: string }[] = [
  { value: "30d", label: "30d" },
  { value: "90d", label: "90d" },
  { value: "all", label: "All" },
];

export interface GanttScale {
  pxPerDay: number;
  trackWidth: number;
  days: number;
  overflows: boolean;
}

export interface RangedGanttData {
  rows: GanttRow[];
  start: number;
  end: number;
}

export function mondayOnOrBefore(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export function computeGanttScale({
  containerWidth,
  labelWidth,
  padding,
  days,
  minPxPerDay = MIN_PX_PER_DAY,
}: {
  containerWidth: number;
  labelWidth: number;
  padding: number;
  days: number;
  minPxPerDay?: number;
}): GanttScale {
  const safeDays = Math.max(1, days);
  const available = Math.max(0, containerWidth - labelWidth - padding);
  const rawPxPerDay = available / safeDays;
  const pxPerDay = Math.max(minPxPerDay, rawPxPerDay);
  const trackWidth = Math.max(available, safeDays * minPxPerDay);
  const overflows = trackWidth > available;
  return { pxPerDay, trackWidth, days: safeDays, overflows };
}

export function applyGanttRange(data: GanttData, range: GanttRange): RangedGanttData | null {
  if (data.rows.length === 0 || data.min === null || data.max === null) return null;

  const minFloor = mondayOnOrBefore(data.min);
  const rangeDays = range === "30d" ? 30 : range === "90d" ? 90 : null;
  const start = rangeDays === null ? minFloor : Math.max(minFloor, data.max - rangeDays * DAY_MS);
  const end = Math.max(data.max, start + 7 * DAY_MS);

  const rows: GanttRow[] = [];
  for (const row of data.rows) {
    const segments: GanttSegment[] = [];
    for (const seg of row.segments) {
      const overlaps =
        seg.start === seg.end
          ? seg.start >= start && seg.start <= end
          : seg.end > start && seg.start < end;
      if (!overlaps) continue;
      segments.push({
        status: seg.status,
        start: Math.max(seg.start, start),
        end: Math.min(seg.end, end),
      });
    }
    if (segments.length > 0) {
      rows.push({ ...row, segments });
    }
  }

  return { rows, start, end };
}

export function buildGanttRows(log: StatusLogEntry[], jobs: Job[], now: number): GanttData {
  const byJob = new Map<string, StatusLogEntry[]>();
  for (const entry of log) {
    const list = byJob.get(entry.job_id);
    if (list) list.push(entry);
    else byJob.set(entry.job_id, [entry]);
  }

  const rows: GanttRow[] = [];
  for (const job of jobs) {
    if (!job.status) continue;
    let points = historyFor(byJob.get(job.job_id) ?? []);
    if (points.length === 0) {
      const at = Date.parse(job.status_updated_at);
      if (Number.isNaN(at)) continue;
      points = [{ status: job.status, at }];
    }
    const segments = segmentsFrom(points, now);
    if (segments.length === 0) continue;
    rows.push({
      job_id: job.job_id,
      title: job.title,
      company: job.company,
      segments,
      lastActivity: points[points.length - 1].at,
    });
  }

  rows.sort((a, b) => b.lastActivity - a.lastActivity);

  const all = rows.flatMap((r) => r.segments);
  return {
    rows,
    min: all.length ? Math.min(...all.map((s) => s.start)) : null,
    max: all.length ? Math.max(...all.map((s) => s.end)) : null,
  };
}
