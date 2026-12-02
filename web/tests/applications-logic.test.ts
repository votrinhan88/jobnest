import { describe, expect, it } from "vitest";
import { groupByStatus } from "@/features/applications/lib/kanban";
import type { Job, JobStatus } from "@/server/csv";
import type { StatusLogEntry } from "@/server/status-log";
import { applyGanttRange, buildGanttRows, computeGanttScale, DAY_MS, MIN_PX_PER_DAY } from "@/features/applications/lib/gantt";
import * as status from "@/shared/lib/status";
import { STALE_DAYS, formatLastSeen, isClosed, isNew, isStale, latestCrawlAt } from "@/shared/lib/lifecycle";
import { undoPatchBody } from "@/shared/lib/undo";
import { isValidTag, normalizeTag } from "@/shared/lib/tag";

describe("kanban-order", () => {
  function job(id: string, status: string, at: string): Job {
    return { job_id: id, status, status_updated_at: at } as Job;
  }

  describe("groupByStatus", () => {
    it("orders each column by the oldest status change first", () => {
      const jobs = [
        job("a", "applied", "2026-11-01T10:00:00Z"),
        job("b", "applied", "2026-11-05T10:00:00Z"),
        job("c", "applied", "2026-11-03T10:00:00Z"),
      ];
      expect(groupByStatus(jobs, ["applied"]).applied.map((j) => j.job_id)).toEqual(["a", "c", "b"]);
    });

    it("puts jobs without a valid timestamp last and keeps their order", () => {
      const jobs = [job("a", "applied", ""), job("b", "applied", "2026-11-05T10:00:00Z"), job("c", "applied", "bad")];
      expect(groupByStatus(jobs, ["applied"]).applied.map((j) => j.job_id)).toEqual(["b", "a", "c"]);
    });

    it("returns an empty list for a column with no jobs", () => {
      expect(groupByStatus([], ["offer"]).offer).toEqual([]);
    });

    it("does not change the input order", () => {
      const jobs = [job("a", "applied", "2026-11-01T10:00:00Z"), job("b", "applied", "2026-11-05T10:00:00Z")];
      groupByStatus(jobs, ["applied"]);
      expect(jobs.map((j) => j.job_id)).toEqual(["a", "b"]);
    });
  });
});

describe("gantt", () => {
  const T = (day: number) => Date.UTC(2026, 8, day);
  const iso = (day: number) => new Date(T(day)).toISOString();
  const NOW = T(30);
  
  function job(id: string, status: JobStatus, updatedDay?: number): Job {
    return {
      job_id: id,
      title: `Title ${id}`,
      company: `Company ${id}`,
      status,
      status_updated_at: updatedDay ? iso(updatedDay) : "",
    } as unknown as Job;
  }
  
  function entry(id: string, from: JobStatus, to: JobStatus, day: number): StatusLogEntry {
    return { job_id: id, from, to, at: iso(day) };
  }
  
  const plain = (segments: { status: string; start: number; end: number }[]) =>
    segments.map((s) => [s.status, s.start, s.end]);
  
  describe("buildGanttRows", () => {
    it("a job with log entries gets segments in time order", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "shortlisted", 1), entry("a", "shortlisted", "applied", 5), entry("a", "applied", "interview", 9)],
        [job("a", "interview", 9)],
        NOW
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].segments.map((s) => s.status)).toEqual(["shortlisted", "applied", "interview"]);
      expect(rows[0]).toMatchObject({ job_id: "a", title: "Title a", company: "Company a" });
    });
  
    it("each segment ends where the next one starts, and the last one ends at now", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "shortlisted", 1), entry("a", "shortlisted", "applied", 5)],
        [job("a", "applied", 5)],
        NOW
      );
      expect(plain(rows[0].segments)).toEqual([
        ["shortlisted", T(1), T(5)],
        ["applied", T(5), NOW],
      ]);
    });
  
    it("repeated same-status entries merge into one segment", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "applied", 2), entry("a", "applied", "applied", 4), entry("a", "applied", "applied", 6)],
        [job("a", "applied", 6)],
        NOW
      );
      expect(plain(rows[0].segments)).toEqual([["applied", T(2), NOW]]);
    });
  
    it("an applied, interview, applied sequence gives three segments", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "applied", 2), entry("a", "applied", "interview", 4), entry("a", "interview", "applied", 6)],
        [job("a", "applied", 6)],
        NOW
      );
      expect(plain(rows[0].segments)).toEqual([
        ["applied", T(2), T(4)],
        ["interview", T(4), T(6)],
        ["applied", T(6), NOW],
      ]);
    });
  
    it("a job with a status and no log gets one segment from its status_updated_at", () => {
      const { rows } = buildGanttRows([], [job("a", "offer", 12)], NOW);
      expect(plain(rows[0].segments)).toEqual([["offer", T(12), NOW]]);
    });
  
    it("a job with the empty status and no log is left out", () => {
      const { rows } = buildGanttRows([], [job("a", ""), job("b", "applied", 3)], NOW);
      expect(rows.map((r) => r.job_id)).toEqual(["b"]);
    });
  
    it("a job that was moved back to new is left out", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "shortlisted", 3), entry("a", "shortlisted", "", 4)],
        [job("a", "")],
        NOW
      );
      expect(rows).toEqual([]);
    });
  
    it("log entries for unknown job ids are ignored", () => {
      const { rows } = buildGanttRows(
        [entry("ghost", "", "applied", 1), entry("a", "", "applied", 3)],
        [job("a", "applied", 3)],
        NOW
      );
      expect(rows.map((r) => r.job_id)).toEqual(["a"]);
    });
  
    it("an undo entry with an earlier time removes the undone segment", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "shortlisted", 3), entry("a", "shortlisted", "applied", 20), entry("a", "applied", "shortlisted", 3)],
        [job("a", "shortlisted", 3)],
        NOW
      );
      expect(plain(rows[0].segments)).toEqual([["shortlisted", T(3), NOW]]);
    });
  
    it("an empty status in the log ends the segment before it, with a gap until the next status", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "shortlisted", 1), entry("a", "shortlisted", "", 2), entry("a", "", "applied", 5)],
        [job("a", "applied", 5)],
        NOW
      );
      expect(plain(rows[0].segments)).toEqual([
        ["shortlisted", T(1), T(2)],
        ["applied", T(5), NOW],
      ]);
    });
  
    it("rows sort by most recent activity first", () => {
      const { rows } = buildGanttRows(
        [entry("a", "", "applied", 4), entry("b", "", "applied", 10)],
        [job("a", "applied", 4), job("b", "applied", 10), job("c", "offer", 7)],
        NOW
      );
      expect(rows.map((r) => r.job_id)).toEqual(["b", "c", "a"]);
    });
  
    it("min and max times cover all segments", () => {
      const { rows, min, max } = buildGanttRows(
        [entry("a", "", "applied", 4)],
        [job("a", "applied", 4), job("b", "rejected", 2)],
        NOW
      );
      const all = rows.flatMap((r) => r.segments);
      expect(min).toBe(Math.min(...all.map((s) => s.start)));
      expect(max).toBe(Math.max(...all.map((s) => s.end)));
      expect([min, max]).toEqual([T(2), NOW]);
    });
  
    it("returns no rows and null bounds when there is no data", () => {
      expect(buildGanttRows([], [], NOW)).toEqual({ rows: [], min: null, max: null });
    });
  });

  describe("computeGanttScale", () => {
    it("fits a fractional container width without adding a rounding gap", () => {
      const scale = computeGanttScale({ containerWidth: 336.5, labelWidth: 0, padding: 24, days: 30 });
      expect(scale.trackWidth).toBe(312.5);
      expect(scale.overflows).toBe(false);
    });
    it("computes pxPerDay from available width and days without overflow", () => {
      const scale = computeGanttScale({ containerWidth: 900, labelWidth: 220, padding: 36, days: 16 });
      expect(scale.pxPerDay).toBeCloseTo((900 - 220 - 36) / 16);
      expect(scale.overflows).toBe(false);
    });

    it("clamps pxPerDay to MIN_PX_PER_DAY and marks overflow when span is wide", () => {
      const scale = computeGanttScale({ containerWidth: 400, labelWidth: 0, padding: 24, days: 200 });
      expect(scale.pxPerDay).toBe(MIN_PX_PER_DAY);
      expect(scale.trackWidth).toBe(200 * MIN_PX_PER_DAY);
      expect(scale.overflows).toBe(true);
    });

    it("handles zero or sub-day spans safely without dividing by zero", () => {
      const scale = computeGanttScale({ containerWidth: 600, labelWidth: 220, padding: 36, days: 0 });
      expect(Number.isFinite(scale.pxPerDay)).toBe(true);
      expect(scale.days).toBe(1);
    });
  });

  describe("applyGanttRange", () => {
    it("filters out rows outside the 30d window and clamps crossing segments to the start edge", () => {
      const anchor = Date.UTC(2026, 8, 100);
      const oldEnd = anchor - 40 * DAY_MS;
      const oldStart = anchor - 60 * DAY_MS;
      const crossStart = anchor - 45 * DAY_MS;
      const recentStart = anchor - 10 * DAY_MS;
      const data = {
        rows: [
          {
            job_id: "recent",
            title: "Recent",
            company: "Co",
            segments: [{ status: "applied" as JobStatus, start: recentStart, end: anchor }],
            lastActivity: recentStart,
          },
          {
            job_id: "crossing",
            title: "Crossing",
            company: "Co",
            segments: [{ status: "shortlisted" as JobStatus, start: crossStart, end: anchor }],
            lastActivity: crossStart,
          },
          {
            job_id: "old",
            title: "Old",
            company: "Co",
            segments: [{ status: "rejected" as JobStatus, start: oldStart, end: oldEnd }],
            lastActivity: oldStart,
          },
        ],
        min: oldStart,
        max: anchor,
      };

      const ranged = applyGanttRange(data, "30d");
      expect(ranged).not.toBeNull();
      expect(ranged!.rows.map((r) => r.job_id)).toEqual(["recent", "crossing"]);
      expect(ranged!.rows[1].segments[0].start).toBe(ranged!.start);
      expect(ranged!.rows[1].segments[0].end).toBe(anchor);
    });

    it("keeps all rows when range is all", () => {
      const anchor = Date.UTC(2026, 8, 100);
      const oldStart = anchor - 120 * DAY_MS;
      const data = {
        rows: [
          {
            job_id: "old",
            title: "Old",
            company: "Co",
            segments: [{ status: "applied" as JobStatus, start: oldStart, end: anchor }],
            lastActivity: oldStart,
          },
        ],
        min: oldStart,
        max: anchor,
      };
      const ranged = applyGanttRange(data, "all");
      expect(ranged).not.toBeNull();
      expect(ranged!.rows).toHaveLength(1);
      expect(ranged!.start).toBeLessThanOrEqual(oldStart);
    });

    it("handles a single-day history with a positive span and keeps the segment", () => {
      const day = Date.UTC(2026, 8, 15);
      const data = {
        rows: [
          {
            job_id: "one",
            title: "One",
            company: "Co",
            segments: [{ status: "shortlisted" as JobStatus, start: day, end: day }],
            lastActivity: day,
          },
        ],
        min: day,
        max: day,
      };
      const ranged = applyGanttRange(data, "90d");
      expect(ranged).not.toBeNull();
      expect(ranged!.end).toBeGreaterThan(ranged!.start);
      expect(ranged!.rows).toHaveLength(1);
      expect(ranged!.rows[0].segments).toEqual([{ status: "shortlisted", start: day, end: day }]);
    });
  });
});

describe("status", () => {
  const { STATUSES, statusLabel, isActiveStatus, isArchivedStatus, isSkippedStatus, isTrackedStatus, isRemote } = status;
  
  describe("status module", () => {
    it("lists statuses in pipeline order with sentence-case labels", () => {
      expect(STATUSES).toEqual(["", "shortlisted", "applied", "interview", "offer", "accepted", "rejected", "skipped"]);
      expect(STATUSES.map(statusLabel)).toEqual([
        "Untriaged",
        "Shortlisted",
        "Applied",
        "Interview",
        "Offer",
        "Accepted",
        "Rejected",
        "Skipped",
      ]);
    });
  
    it("isActiveStatus is true for shortlisted, applied, interview, offer", () => {
      for (const s of ["shortlisted", "applied", "interview", "offer"] as const) {
        expect(isActiveStatus(s)).toBe(true);
      }
    });
  
    it("isActiveStatus is false for rejected, skipped and the empty status", () => {
      for (const s of ["rejected", "skipped", ""] as const) {
        expect(isActiveStatus(s)).toBe(false);
      }
    });
  
    it("isArchivedStatus is true for accepted, rejected and skipped only", () => {
      expect(STATUSES.filter(isArchivedStatus)).toEqual(["accepted", "rejected", "skipped"]);
    });
  
    it("isSkippedStatus is true only for skipped", () => {
      expect(STATUSES.filter(isSkippedStatus)).toEqual(["skipped"]);
    });
  
    it("isTrackedStatus leaves out new and skipped jobs", () => {
      expect(STATUSES.filter(isTrackedStatus)).toEqual([
        "shortlisted",
        "applied",
        "interview",
        "offer",
        "accepted",
        "rejected",
      ]);
    });
  
    it("isRemote accepts true, True, yes, 1 and rejects False, no, 0, empty", () => {
      for (const v of ["true", "True", "TRUE", "yes", "Yes", "1", " true "]) expect(isRemote(v)).toBe(true);
      for (const v of ["False", "false", "no", "0", "", undefined]) expect(isRemote(v)).toBe(false);
    });
  
    it("the module exports no transition table (free flow by design)", () => {
      const names = Object.keys(status);
      expect(names.filter((n) => /transition|next|allowed|graph|flow/i.test(n))).toEqual([]);
      for (const value of Object.values(status)) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
          for (const inner of Object.values(value)) expect(Array.isArray(inner)).toBe(false);
        }
      }
    });
  });
});

describe("lifecycle", () => {
  const now = Date.parse("2026-09-15T12:00:00Z");
  const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();
  
  describe("isStale", () => {
    it("treats an empty or invalid timestamp as not stale", () => {
      expect(isStale("", now)).toBe(false);
      expect(isStale("not a date", now)).toBe(false);
    });
  
    it("uses 14 days as the default", () => {
      expect(STALE_DAYS).toBe(14);
    });
  
    it("is false at the boundary and true after it", () => {
      expect(isStale(daysAgo(14), now)).toBe(false);
      expect(isStale(daysAgo(15), now)).toBe(true);
    });
  
    it("accepts a custom number of days", () => {
      expect(isStale(daysAgo(3), now, 2)).toBe(true);
      expect(isStale(daysAgo(1), now, 2)).toBe(false);
    });
  });
  
  describe("isClosed", () => {
    it("is true only for a non-empty close time", () => {
      expect(isClosed("2026-09-01T00:00:00Z")).toBe(true);
      expect(isClosed("   ")).toBe(false);
      expect(isClosed("")).toBe(false);
    });
  });
  
  describe("formatLastSeen", () => {
    it("shows the date part of the timestamp", () => {
      expect(formatLastSeen("2026-09-01T10:30:00Z")).toBe("2026-09-01");
    });
  
    it("shows a dash when there is no timestamp", () => {
      expect(formatLastSeen("")).toBe("—");
      expect(formatLastSeen("   ")).toBe("—");
    });
  });
  
  describe("latestCrawlAt", () => {
    it("is the newest last seen time", () => {
      const jobs = [
        { last_seen_at: "2026-09-10T00:00:00Z" },
        { last_seen_at: "2026-09-15T01:00:00Z" },
        { last_seen_at: "" },
        { last_seen_at: "not a date" },
      ];
      expect(latestCrawlAt(jobs)).toBe(Date.parse("2026-09-15T01:00:00Z"));
    });
  
    it("is null when no job has a last seen time", () => {
      expect(latestCrawlAt([])).toBeNull();
      expect(latestCrawlAt([{ last_seen_at: "" }])).toBeNull();
    });
  });
  
  describe("isNew", () => {
    const crawl = Date.parse("2026-09-15T01:00:00Z");
  
    it("is true when the job was first seen in the latest crawl", () => {
      expect(isNew("2026-09-15T01:00:00Z", crawl)).toBe(true);
    });
  
    it("matches a timestamp with microseconds from the engine", () => {
      expect(isNew("2026-09-15T01:00:00.266491Z", Date.parse("2026-09-15T01:00:00.266491Z"))).toBe(true);
    });
  
    it("is false when the job was first seen in an earlier crawl", () => {
      expect(isNew("2026-09-14T01:00:00Z", crawl)).toBe(false);
    });
  
    it("is false for a missing or invalid first seen time", () => {
      expect(isNew("", crawl)).toBe(false);
      expect(isNew("not a date", crawl)).toBe(false);
    });
  
    it("is false when there is no crawl", () => {
      expect(isNew("2026-09-15T01:00:00Z", null)).toBe(false);
    });
  });
});

describe("undo", () => {
  describe("undo", () => {
    it("builds a PATCH body that restores the previous status and timestamp", () => {
      expect(
        undoPatchBody({ status: "applied", status_updated_at: "2026-09-12T08:30:00.000Z" })
      ).toEqual({ status: "applied", status_updated_at: "2026-09-12T08:30:00.000Z" });
    });
  
    it("restores the empty status and an empty timestamp for a job that was new", () => {
      expect(undoPatchBody({ status: "", status_updated_at: "" })).toEqual({
        status: "",
        status_updated_at: "",
      });
      expect(undoPatchBody({ status: "", status_updated_at: undefined })).toEqual({
        status: "",
        status_updated_at: "",
      });
    });
  });
});

describe("tag", () => {
  describe("normalizeTag", () => {
    it("converts free text to kebab-case", () => {
      expect(normalizeTag("Research Assistant!")).toBe("research-assistant");
    });

    it("collapses separators and trims them", () => {
      expect(normalizeTag("  --A__b-- ")).toBe("a-b");
    });

    it("returns an empty string when nothing usable is left", () => {
      expect(normalizeTag("!!!")).toBe("");
      expect(normalizeTag("")).toBe("");
    });
  });

  describe("isValidTag", () => {
    it("accepts kebab-case", () => {
      expect(isValidTag("backend-engineer")).toBe(true);
      expect(isValidTag("acme")).toBe(true);
      expect(isValidTag("v2-acme-2026")).toBe(true);
    });

    it("rejects everything else", () => {
      for (const bad of ["", "A", "a--b", "-a", "a-", "a b", "../x", "a/b", "a_b", "a".repeat(65)]) {
        expect(isValidTag(bad)).toBe(false);
      }
    });
  });
});
