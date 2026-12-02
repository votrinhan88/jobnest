"use client";

import { useEffect, useRef, useState } from "react";
import {
  applyGanttRange,
  computeGanttScale,
  DAY_MS,
  GANTT_RANGES,
  mondayOnOrBefore,
  type GanttData,
  type GanttRange,
} from "@/features/applications/lib/gantt";
import { statusLabel } from "@/shared/lib/status";
import { formatDate } from "@/shared/lib/date-format";
import { StatusIcon } from "@/shared/ui/status-icon";
import { TogglePill } from "@/shared/ui/toggle-pill";
import { COLUMNS } from "@/shared/lib/applications-types";

const DESKTOP_LABEL_WIDTH = 220;
const DESKTOP_PADDING = 36;
const MOBILE_PADDING = 24;
const MOBILE_BREAKPOINT = 768;
const FALLBACK_CONTAINER_WIDTH = 800;

function shortDate(ms: number): string {
  return formatDate(ms, "short");
}

export function GanttView({ data, now, onOpen }: {
  data: GanttData;
  now?: number;
  onOpen: (jobId: string, opener: HTMLElement) => void;
}) {
  const [range, setRange] = useState<GanttRange>("90d");
  const [containerWidth, setContainerWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = (width: number) => {
      if (width > 0) setContainerWidth(width);
    };
    update(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        update(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const ranged = applyGanttRange(data, range);
  if (!ranged) {
    return (
      <div className="empty-card">
        <p className="empty-card-text">No status history yet.</p>
        <p className="empty-card-sub">
          Shortlist jobs from the <a href="/jobs" className="link">Jobs</a> page. Each status change adds a bar here.
        </p>
      </div>
    );
  }

  const { rows, start, end } = ranged;
  const span = end - start;
  const days = span / DAY_MS;
  const isMobile = containerWidth > 0 && containerWidth <= MOBILE_BREAKPOINT;
  const labelWidth = isMobile ? 0 : DESKTOP_LABEL_WIDTH;
  const padding = isMobile ? MOBILE_PADDING : DESKTOP_PADDING;
  const effectiveWidth = containerWidth > 0 ? containerWidth : FALLBACK_CONTAINER_WIDTH;
  const scale = computeGanttScale({ containerWidth: effectiveWidth, labelWidth, padding, days });

  const pct = (ms: number) => ((ms - start) / span) * 100;
  const labelPosition = (position: number) => ({ left: `${position}%`, translate: `${-position}%` });
  const tickStepDays = Math.max(7, Math.ceil(64 / scale.pxPerDay / 7) * 7);
  const firstTick = mondayOnOrBefore(start);
  const ticks: number[] = [];
  for (let t = firstTick; t <= end; t += tickStepDays * DAY_MS) {
    if (t >= start) ticks.push(t);
  }

  const todayMs = now ?? data.max ?? end;
  const showToday = todayMs >= start && todayMs <= end;
  const todayPct = showToday ? pct(todayMs) : 0;
  const gridStyle =
    containerWidth > 0 && scale.overflows
      ? { minWidth: `${scale.trackWidth + labelWidth + padding}px` }
      : undefined;

  return (
    <section className="gantt" aria-label="Status history by job">
      <div className="gantt-toolbar">
        <div className="gantt-legend" aria-hidden="true">
          {COLUMNS.map((s) => (
            <span key={s} className="gantt-legend-item">
              <StatusIcon status={s} size={12} className={`status-icon status-icon--${s || "none"}`} />
              {statusLabel(s)}
            </span>
          ))}
        </div>
        <div className="gantt-range" role="group" aria-label="Time range">
          {GANTT_RANGES.map((opt) => (
            <TogglePill
              key={opt.value}
              variant="segment"
              className="gantt-range-btn"
              pressed={range === opt.value}
              onClick={() => setRange(opt.value)}
            >
              {opt.label}
            </TogglePill>
          ))}
        </div>
      </div>
      <div className="gantt-scroll" ref={scrollRef}>
        <div className="gantt-grid" style={gridStyle}>
          <div className="gantt-axis">
            <div className="gantt-label gantt-label--axis">Job</div>
            <div className="gantt-track">
              {ticks.map((t) => (
                <span key={t} className="gantt-tick" style={labelPosition(pct(t))} aria-hidden="true">
                  {shortDate(t)}
                </span>
              ))}
              {showToday && (
                <span className="gantt-today-label" style={labelPosition(todayPct)}>
                  Today
                </span>
              )}
            </div>
          </div>
          <ul className="gantt-rows">
            {rows.map((row) => (
              <li key={row.job_id} className="gantt-row">
                <div className="gantt-label">
                  <button type="button" className="job-link gantt-title" onClick={(event) => onOpen(row.job_id, event.currentTarget)}>
                    {row.title || "—"}
                  </button>
                  <span className="gantt-company">{row.company}</span>
                </div>
                <div className="gantt-track">
                  {ticks.map((t) => (
                    <span key={t} className="gantt-gridline" style={{ left: `${pct(t)}%` }} aria-hidden="true" />
                  ))}
                  {showToday && (
                    <span className="gantt-today-line" style={{ left: `${todayPct}%` }} aria-hidden="true" />
                  )}
                  {row.segments.map((seg) => {
                    const leftPct = pct(seg.start);
                    const widthPct = pct(seg.end) - leftPct;
                    const segPxWidth = Math.max(3, (widthPct / 100) * scale.trackWidth);
                    const statusText = statusLabel(seg.status);
                    const showText = segPxWidth >= statusText.length * 7 + 12;
                    const label = `${statusText}, ${shortDate(seg.start)} to ${shortDate(seg.end)}`;
                    return (
                      <span
                        key={`${seg.status}-${seg.start}`}
                        role="img"
                        aria-label={label}
                        className={`gantt-bar gantt-bar--${seg.status}`}
                        style={{ left: `min(${leftPct}%, 100% - 3px)`, width: `max(3px, ${widthPct}%)` }}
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
