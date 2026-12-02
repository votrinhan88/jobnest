import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readJobs, type Job, type JobStatus, updateJob, writeJobs } from "@/server/csv";
import { addManualJob } from "@/server/manual-job";
import { formatPostedDate } from "@/shared/lib/date-format";
import { DEFAULT_SORT, filterJobs, formatCompactSalary, formatLocation, jobPageItems, jobPageRange, sortJobs, splitLocation, statusCounts } from "@/shared/lib/jobs-view";
import { allCss, rule } from "@/tests/css";
import { REQUIRED_JOB_COLUMNS, missingJobColumns } from "@/shared/lib/jobs-schema";
import { FACET_FILTERS, facetOptions, facetValueLabel } from "@/shared/lib/facets";
import { extractTerms, rankTags, resumeTerms, scoreMatch } from "@/features/jobs/lib/matching";
import { firstSeenDays, isReposted } from "@/shared/lib/posting-signals";
import { abbreviateRegion } from "@/shared/lib/regions";
import { PAGE_SIZE, clampPage, pageItems, pageRange } from "@/shared/lib/pagination";
import { discoverBoards, extractBoard } from "@/features/scrape/lib/board-discovery";
import { analysisAvailable, buildMessages, localModelConfig, parseAnalysis, resolveModel, runAnalysis, type Analysis } from "@/server/analysis";
import { deleteAnalyses, readAnalysis, renameAnalyses, type SavedAnalysis, writeAnalysis } from "@/server/analysis-store";
import { makeDataDir, removeDataDir, seedProfile } from "@/tests/helpers";

describe("csv", () => {
  let dir: string;
  let file: string;
  
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "jobnest-csv-"));
    file = path.join(dir, "jobs.csv");
  });
  
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  
  async function parse(content: string): Promise<Record<string, string>[]> {
    await fs.writeFile(file, content, "utf-8");
    return readJobs(file);
  }
  
  function job(fields: Record<string, string>): Job {
    return {
      ...fields,
      company: fields.company ?? "Acme",
      location: fields.location ?? "Sydney, Australia",
    } as unknown as Job;
  }
  
  describe("readJobs", () => {
    it("parses a header and simple rows", async () => {
      expect(await parse("job_id,title,company,location\n1,2,3,4\n5,6,7,8")).toEqual([
        { job_id: "1", title: "2", company: "3", location: "4" },
        { job_id: "5", title: "6", company: "7", location: "8" },
      ]);
    });
  
    it("returns an empty list for a header-only file", async () => {
      expect(await parse("job_id,title,company,location\n")).toEqual([]);
      expect(await parse("job_id,title,company,location")).toEqual([]);
    });
  
    it("parses a quoted field that contains a comma", async () => {
      expect(await parse('job_id,title,company,location\n1,"Hanoi, Vietnam",Acme,Sydney\n')).toEqual([
        { job_id: "1", title: "Hanoi, Vietnam", company: "Acme", location: "Sydney" },
      ]);
    });
  
    it("parses a quoted field that contains a newline as one row", async () => {
      expect(await parse('job_id,title,company,location\n"line 1\nline 2",x,Acme,Sydney\n3,y,Beta,Melbourne\n')).toEqual([
        { job_id: "line 1\nline 2", title: "x", company: "Acme", location: "Sydney" },
        { job_id: "3", title: "y", company: "Beta", location: "Melbourne" },
      ]);
    });
  
    it("parses a quoted field that contains CRLF as one row", async () => {
      expect(await parse('job_id,title,company,location\r\n"line 1\r\nline 2",x,Acme,Sydney\r\n3,y,Beta,Melbourne\r\n')).toEqual([
        { job_id: "line 1\r\nline 2", title: "x", company: "Acme", location: "Sydney" },
        { job_id: "3", title: "y", company: "Beta", location: "Melbourne" },
      ]);
    });
  
    it("parses escaped quotes", async () => {
      expect(await parse('job_id,title,company,location\n"say ""hi""",""""\n')).toEqual([
        { job_id: 'say "hi"', title: '"', company: "", location: "" },
      ]);
    });
  
    it("handles CRLF row ends, a trailing newline and a blank last line", async () => {
      expect(await parse("job_id,title,company,location\r\n1,2,3,4\r\n5,6,7,8\r\n\r\n")).toEqual([
        { job_id: "1", title: "2", company: "3", location: "4" },
        { job_id: "5", title: "6", company: "7", location: "8" },
      ]);
      expect(await parse("job_id,title,company,location\n1,2,3,4\n\n")).toEqual([
        { job_id: "1", title: "2", company: "3", location: "4" },
      ]);
    });
  
    it("pads short rows with empty strings", async () => {
      expect(await parse("job_id,title,company,location\n1\n2,3\n")).toEqual([
        { job_id: "1", title: "", company: "", location: "" },
        { job_id: "2", title: "3", company: "", location: "" },
      ]);
    });
  
    it("rejects a file that has no job_id column", async () => {
      await fs.writeFile(file, "title,company,location\nEngineer,Acme,Sydney\n", "utf-8");
      await expect(readJobs(file)).rejects.toThrow(/job_id/);
    });
  
    it("strips a leading byte-order mark", async () => {
      const rows = await parse("﻿job_id,title,company,location\nx-1,Engineer,Acme,Sydney\n");
      expect(rows).toEqual([{ job_id: "x-1", title: "Engineer", company: "Acme", location: "Sydney" }]);
    });
  
    it("reads a file written by pandas that has a multi-line field (fixture in tests/fixtures/)", async () => {
      const rows = await readJobs(path.join(__dirname, "fixtures", "pandas-multiline.csv"));
      expect(rows).toHaveLength(2);
      expect(rows[0].job_id).toBe("acme-data-scientist-1a2b3c4d");
      expect(rows[0].company).toBe("Acme, Inc.");
      expect(rows[0].description.replace(/\r\n/g, "\n")).toBe('Line one\nLine two with "quotes"\n\nLine four');
      expect(rows[0].status).toBe("applied");
      expect(rows[1]).toMatchObject({ job_id: "beta-ml-engineer-5e6f7a8b", status: "", status_updated_at: "" });
    });
  });
  
  describe("updateJob", () => {
    it("keeps changes from parallel updates to different jobs", async () => {
      await writeJobs(file, [job({ job_id: "a", title: "A" }), job({ job_id: "b", title: "B" })]);
      await Promise.all([
        updateJob(file, "a", { status: "applied" }),
        updateJob(file, "b", { status: "interview" }),
      ]);
      expect(await readJobs(file)).toEqual(expect.arrayContaining([
        expect.objectContaining({ job_id: "a", status: "applied" }),
        expect.objectContaining({ job_id: "b", status: "interview" }),
      ]));
    });
  
    it("changes only the target row and keeps the others equal", async () => {
      const jobs = [
        job({ job_id: "a", title: "A", description: "multi\nline, \"text\"", status: "", status_updated_at: "" }),
        job({ job_id: "b", title: "B", description: "", status: "applied", status_updated_at: "2026-09-01T00:00:00.000Z" }),
        job({ job_id: "c", title: "C", description: "x", status: "", status_updated_at: "" }),
      ];
      await writeJobs(file, jobs);
      const updated = await updateJob(file, "b", { status: "interview", status_updated_at: "2026-09-02T00:00:00.000Z" });
      expect(updated?.after).toMatchObject({ job_id: "b", status: "interview" });
      const after = await readJobs(file);
      expect(after.map((j) => j.job_id)).toEqual(["a", "b", "c"]);
      expect(after[0]).toEqual(jobs[0]);
      expect(after[2]).toEqual(jobs[2]);
      expect(after[1]).toEqual({ ...jobs[1], status: "interview", status_updated_at: "2026-09-02T00:00:00.000Z" });
    });
  });
  
  describe("writeJobs", () => {
    it("round-trips fields with comma, quote, newline and carriage return through write and read", async () => {
      const jobs = [
        job({ job_id: "a", title: "x, y", company: 'say "hi"', location: "l1\nl2", note: "r1\rr2", other: "c\r\nd" }),
        job({ job_id: "b", title: "", company: "plain", location: " spaced ", note: "", other: "" }),
      ];
      await writeJobs(file, jobs);
      expect(await readJobs(file)).toEqual(jobs);
    });
  
    it("keeps the union of columns when later rows have extra keys", async () => {
      await writeJobs(file, [job({ job_id: "a", title: "t" }), job({ job_id: "b", extra: "e", title: "u" })]);
      const content = await fs.readFile(file, "utf-8");
      expect(content.split(/\r?\n/)[0]).toBe("job_id,title,company,location,extra");
      expect(await readJobs(file)).toEqual([
        { job_id: "a", title: "t", company: "Acme", location: "Sydney, Australia", extra: "" },
        { job_id: "b", title: "u", company: "Acme", location: "Sydney, Australia", extra: "e" },
      ]);
    });
  
    it("leaves the file untouched when the job list is empty", async () => {
      await fs.writeFile(file, "keep me", "utf-8");
      await writeJobs(file, []);
      expect(await fs.readFile(file, "utf-8")).toBe("keep me");
    });
  
    it("leaves no temporary file after a write", async () => {
      await writeJobs(file, [job({ job_id: "a" })]);
      await writeJobs(file, [job({ job_id: "b" })]);
      expect(await fs.readdir(dir)).toEqual(["jobs.csv"]);
    });
  });
  
  describe("CSV cross-call and cross-process locking", () => {
    it("keeps both rows when addManualJob runs concurrently", async () => {
      await writeJobs(file, [job({ job_id: "seed", title: "Seed" })]);
      await Promise.all([
        addManualJob(file, { title: "Role A", company: "Co A", location: "", job_url: "", description: "", status: "applied" }),
        addManualJob(file, { title: "Role B", company: "Co B", location: "", job_url: "", description: "", status: "shortlisted" }),
      ]);
      const after = await readJobs(file);
      expect(after.map((r) => r.title)).toEqual(expect.arrayContaining(["Seed", "Role A", "Role B"]));
      expect(after).toHaveLength(3);
    });
  
    it("reclaims a stale .write.lock before updating a job", async () => {
      await writeJobs(file, [job({ job_id: "a", title: "A", status: "" })]);
      await fs.writeFile(`${file}.write.lock`, "9999999", "utf-8");
      const updated = await updateJob(file, "a", { status: "applied" });
      expect(updated?.after.status).toBe("applied");
      expect(await fs.readdir(dir)).toEqual(["jobs.csv"]);
    });
  
    it("waits for an active .write.lock held by another process and releases cleanly", async () => {
      await writeJobs(file, [job({ job_id: "a", title: "A", status: "" })]);
      const lockPath = `${file}.write.lock`;
      await fs.writeFile(lockPath, String(process.pid), "utf-8");
      let released = false;
      setTimeout(async () => {
        released = true;
        await fs.rm(lockPath, { force: true });
      }, 80);
      const updated = await updateJob(file, "a", { status: "shortlisted" });
      expect(released).toBe(true);
      expect(updated?.after.status).toBe("shortlisted");
    });
  });
});

describe("jobs-compact", () => {
  describe("Posted dates", () => {
    it.each([
      ["2026-11-29", "29 Nov"],
      ["2025-11-29", "29 Nov 2025"],
      ["2026-01-01", "1 Jan"],
      ["", "—"],
    ])("formats %s without shifting the calendar day", (iso, expected) => {
      expect(formatPostedDate(iso, 2026)).toBe(expected);
    });
  });

  describe("Compact salary", () => {
    it.each([
      ["117000", "160000", "AUD", "yearly", "A$117k–160k/yr"],
      ["117500", "", "NZD", "yearly", "NZ$117.5k+/yr"],
      ["", "160000", "CAD", "yearly", "up to C$160k/yr"],
      ["1300.5", "1400.75", "USD", "hourly", "$1300.5–1400.75/hr"],
      ["2500", "", "GBP", "monthly", "£2.5k+/mo"],
      ["500", "", "EUR", "weekly", "€500+/wk"],
      ["450", "", "CHF", "daily", "CHF 450+/day"],
      ["", "", "AUD", "yearly", null],
    ])("formats %s to %s in %s per %s", (min_amount, max_amount, currency, interval, expected) => {
      const job = { min_amount, max_amount, currency, interval } as Job;
      expect(formatCompactSalary(job)).toBe(expected);
    });
  });

  it("uses compact padding and a softer divider below body cells only", () => {
    const cell = rule(allCss, ".jobs-table td");
    const header = rule(allCss, ".jobs-table th");
    expect(cell).toMatchObject({
      padding: "7px 12px",
      "border-bottom": "1px solid color-mix(in srgb, var(--app-border) 60%, transparent)",
    });
    expect(header).toMatchObject({ padding: "7px 12px", "border-bottom": "1px solid var(--app-border)" });
    expect(rule(allCss, ".sort-btn").padding).toBe("7px 12px");
  });

  it("keeps desktop headers opaque and sticky inside the Jobs table scroll container", () => {
    const desktop = allCss.split("@media (width > 768px) {").find((block) => block.includes("\n  .table-page {"));
    expect(desktop).toBeDefined();
    const rules = desktop!.replace(/^  /gm, "");
    expect(rule(rules, ".table-page .jobs-table-scroll")).toMatchObject({
      flex: "1 1 0", "min-height": "0", "max-height": "none", overflow: "auto",
    });
    expect(rule(rules, ".jobs-table-scroll th")).toMatchObject({
      position: "sticky", top: "0", background: "var(--app-panel)",
      "border-bottom": "1px solid var(--app-border)",
    });
  });

  it("gives the title and secondary details distinct typography", () => {
    expect(rule(allCss, ".jobs-table--compact .job-link")).toMatchObject({ color: "var(--app-ink)", "font-weight": "600" });
    expect(rule(allCss, ".jobs-table--compact .job-company-cell")).toMatchObject({ color: "var(--app-ink)", "font-weight": "400" });
    expect(rule(allCss, ".jobs-table .job-detail")).toMatchObject({ color: "var(--app-ink-muted)", "font-size": "var(--text-sm)" });
  });

  function luminance(hex: string) {
    const channels = [1, 3, 5].map((start) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  it("meets 4.5:1 placeholder contrast in every token palette", () => {
    expect(rule(allCss, ".input::placeholder")).toMatchObject({ color: "var(--app-ink-muted)", opacity: "1" });
    expect(rule(allCss, ".input").background).toBe("var(--app-panel)");
    const inks = [...allCss.matchAll(/--app-ink-muted: (#[0-9a-f]{6});/g)];
    const panels = [...allCss.matchAll(/--app-panel: (#[0-9a-f]{6});/g)];
    expect(inks).toHaveLength(3);
    expect(panels).toHaveLength(inks.length);
    inks.forEach((ink, index) => {
      const colors = [luminance(ink[1]), luminance(panels[index][1])];
      expect((Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05)).toBeGreaterThanOrEqual(4.5);
    });
  });
});

describe("jobs-schema", () => {
  const JOB_ROW: Job = {
    job_url: "",
    title: "",
    company: "",
    location: "",
    date_posted: "",
    interval: "",
    min_amount: "",
    max_amount: "",
    currency: "",
    is_remote: "",
    id: "",
    site: "",
    job_url_direct: "",
    job_type: "",
    salary_source: "",
    job_level: "",
    job_function: "",
    listing_type: "",
    emails: "",
    description: "",
    company_industry: "",
    company_url: "",
    company_num_employees: "",
    company_revenue: "",
    job_id: "",
    status: "",
    status_updated_at: "",
    region: "",
    role_key: "",
    duplicate_of: "",
    first_seen_at: "",
    last_seen_at: "",
    closed_at: "",
    closed_reason: "",
    country: "",
    city: "",
    work_mode: "",
    seniority: "",
    employment_type: "",
  };

  async function readSchema(): Promise<{ required: string[]; "x-columns": string[] }> {
    const raw = await fs.readFile(path.join(__dirname, "..", "..", "schema", "jobs.json"), "utf-8");
    return JSON.parse(raw);
  }

  describe("jobs.csv schema", () => {
    it("reader required columns match the schema", async () => {
      const schema = await readSchema();
      expect([...REQUIRED_JOB_COLUMNS]).toEqual(schema.required);
    });

    it("Job fields match the schema columns in order", async () => {
      const schema = await readSchema();
      expect(Object.keys(JOB_ROW)).toEqual(schema["x-columns"]);
    });

    it("reports the columns a header misses", () => {
      expect(missingJobColumns(["job_id", "title"])).toEqual(["company", "location"]);
      expect(missingJobColumns(["job_id", "title", "company", "location", "extra"])).toEqual([]);
    });
  });
});

describe("jobs-view", () => {
  it("uses 50 rows per page and clamps to the last available range", () => {
    expect(jobPageRange(469, 1)).toEqual({ page: 1, pageCount: 10, start: 0, end: 50 });
    expect(jobPageRange(469, 20)).toEqual({ page: 10, pageCount: 10, start: 450, end: 469 });
    expect(jobPageRange(0, 3)).toEqual({ page: 1, pageCount: 1, start: 0, end: 0 });
  });

  it("keeps edge pages and neighbors visible with ellipses across gaps", () => {
    expect(jobPageItems(1, 10)).toEqual([1, 2, 3, "end-gap", 10]);
    expect(jobPageItems(5, 10)).toEqual([1, "start-gap", 4, 5, 6, "end-gap", 10]);
    expect(jobPageItems(10, 10)).toEqual([1, "start-gap", 8, 9, 10]);
    expect(jobPageItems(2, 4)).toEqual([1, 2, 3, 4]);
  });

  function j(id: string, fields: Partial<Record<string, string>> = {}): Job {
    return {
      job_id: id,
      title: "",
      company: "",
      location: "",
      date_posted: "",
      is_remote: "False",
      status: "",
      ...fields,
    } as unknown as Job;
  }

  const ids = (jobs: Job[]) => jobs.map((x) => x.job_id);
  const none = { query: "", statuses: new Set<JobStatus>() };

  describe("sortJobs", () => {
    it("puts the newest job first inside a tie, in both directions", () => {
      const jobs = [
        j("old", { status: "applied", first_seen_at: "2026-08-01T00:00:00Z" }),
        j("new", { status: "applied", first_seen_at: "2026-09-01T00:00:00Z" }),
        j("none", { status: "applied" }),
        j("mid", { status: "applied", first_seen_at: "2026-08-15T00:00:00Z" }),
      ];
      expect(ids(sortJobs(jobs, "status", "asc"))).toEqual(["new", "mid", "old", "none"]);
      expect(ids(sortJobs(jobs, "status", "desc"))).toEqual(["new", "mid", "old", "none"]);
    });

    it("default sort is posted date, newest first", () => {
      const jobs = [j("a", { date_posted: "2026-08-21" }), j("b", { date_posted: "2026-09-06" }), j("c", { date_posted: "2026-09-05" })];
      expect(DEFAULT_SORT).toEqual({ key: "posted", dir: "desc" });
      expect(ids(sortJobs(jobs, DEFAULT_SORT.key, DEFAULT_SORT.dir))).toEqual(["b", "c", "a"]);
    });

    it("jobs with an empty posted date sort last in both directions", () => {
      const jobs = [j("e1"), j("a", { date_posted: "2026-08-21" }), j("e2"), j("b", { date_posted: "2026-09-06" })];
      expect(ids(sortJobs(jobs, "posted", "desc"))).toEqual(["b", "a", "e1", "e2"]);
      expect(ids(sortJobs(jobs, "posted", "asc"))).toEqual(["a", "b", "e1", "e2"]);
    });

    it("ties keep the original order (stable)", () => {
      const jobs = ["a", "b", "c", "d"].map((id) => j(id, { company: "Same" }));
      expect(ids(sortJobs(jobs, "company", "asc"))).toEqual(["a", "b", "c", "d"]);
      expect(ids(sortJobs(jobs, "company", "desc"))).toEqual(["a", "b", "c", "d"]);
    });

    it("sorts by title, company and location, ascending and descending, ignoring case", () => {
      for (const [key, field] of [["title", "title"], ["company", "company"], ["location", "location"]] as const) {
        const jobs = [j("1", { [field]: "banana" }), j("2", { [field]: "Apple" }), j("3", { [field]: "cherry" })];
        expect(ids(sortJobs(jobs, key, "asc"))).toEqual(["2", "1", "3"]);
        expect(ids(sortJobs(jobs, key, "desc"))).toEqual(["3", "1", "2"]);
      }
    });

    it("sorts by last seen, newest first and oldest first", () => {
      const jobs = [
        j("old", { last_seen_at: "2026-08-01T00:00:00Z" }),
        j("none"),
        j("new", { last_seen_at: "2026-09-01T00:00:00Z" }),
      ];
      expect(ids(sortJobs(jobs, "seen", "desc"))).toEqual(["new", "old", "none"]);
      expect(ids(sortJobs(jobs, "seen", "asc"))).toEqual(["old", "new", "none"]);
    });

    it("breaks last seen ties by the posted date, newest first", () => {
      const run = "2026-09-15T13:00:00Z";
      const jobs = [
        j("older-post", { last_seen_at: run, date_posted: "2026-08-01" }),
        j("newer-post", { last_seen_at: run, date_posted: "2026-09-10" }),
        j("none", {}),
      ];
      expect(ids(sortJobs(jobs, "seen", "desc"))).toEqual([
        "newer-post",
        "older-post",
        "none",
      ]);
      expect(ids(sortJobs(jobs, "seen", "asc"))).toEqual([
        "newer-post",
        "older-post",
        "none",
      ]);
    });

    it("breaks status ties by the posted date, newest first, in both directions", () => {
      const jobs = [
        j("old", { status: "applied", date_posted: "2026-08-01" }),
        j("none", { status: "applied" }),
        j("new", { status: "applied", date_posted: "2026-09-10" }),
        j("short", { status: "shortlisted", date_posted: "2026-07-01" }),
      ];
      expect(ids(sortJobs(jobs, "status", "asc"))).toEqual(["short", "new", "old", "none"]);
      expect(ids(sortJobs(jobs, "status", "desc"))).toEqual(["new", "old", "none", "short"]);
    });

    it("sorts by salary by the top of the range", () => {
      const jobs = [
        j("low", { min_amount: "50000", max_amount: "60000" }),
        j("none"),
        j("high", { min_amount: "150000", max_amount: "200000" }),
        j("open", { min_amount: "90000" }),
      ];
      expect(ids(sortJobs(jobs, "salary", "desc"))).toEqual(["high", "open", "low", "none"]);
      expect(ids(sortJobs(jobs, "salary", "asc"))).toEqual(["low", "open", "high", "none"]);
    });

    it("sorts by status in pipeline order", () => {
      const order: JobStatus[] = ["skipped", "offer", "", "rejected", "applied", "interview", "shortlisted"];
      const jobs = order.map((s, i) => j(String(i), { status: s }));
      expect(sortJobs(jobs, "status", "asc").map((x) => x.status)).toEqual([
        "",
        "shortlisted",
        "applied",
        "interview",
        "offer",
        "rejected",
        "skipped",
      ]);
    });

    it("does not change the input array", () => {
      const jobs = [j("a", { title: "b" }), j("b", { title: "a" })];
      const copy = [...jobs];
      sortJobs(jobs, "title", "asc");
      expect(jobs).toEqual(copy);
    });
  });

  describe("filterJobs", () => {
    const jobs = [
      j("1", { title: "Data Scientist", company: "Acme", location: "Hanoi, Vietnam", status: "" }),
      j("2", { title: "ML Engineer", company: "Hanoi Labs", location: "Sydney", status: "shortlisted", is_remote: "True" }),
      j("3", { title: "AI Engineer", company: "Beta", location: "Remote, Australia", status: "skipped", is_remote: "yes" }),
      j("4", { title: "Data Engineer", company: "Gamma", location: "Perth", status: "applied" }),
    ];

    it("query matches title, company and location, ignoring case and surrounding spaces", () => {
      expect(ids(filterJobs(jobs, { ...none, query: "  HANOI " }))).toEqual(["1", "2"]);
      expect(ids(filterJobs(jobs, { ...none, query: "engineer" }))).toEqual(["2", "3", "4"]);
      expect(ids(filterJobs(jobs, { ...none, query: "remote" }))).toEqual(["3"]);
    });

    it("a query with several words needs every word to match", () => {
      expect(ids(filterJobs(jobs, { ...none, query: "data  engineer" }))).toEqual(["4"]);
      expect(ids(filterJobs(jobs, { ...none, query: "data perth" }))).toEqual(["4"]);
    });

    it("an empty status set shows all jobs", () => {
      expect(ids(filterJobs(jobs, none))).toEqual(["1", "2", "3", "4"]);
    });

    it("the empty-string status selects new jobs", () => {
      expect(ids(filterJobs(jobs, { ...none, statuses: new Set<JobStatus>([""]) }))).toEqual(["1"]);
    });

    it("several statuses in the set show the union", () => {
      expect(ids(filterJobs(jobs, { ...none, statuses: new Set<JobStatus>(["", "applied"]) }))).toEqual(["1", "4"]);
    });

    it("filters combine", () => {
      expect(
        ids(filterJobs(jobs, { query: "engineer", statuses: new Set<JobStatus>(["skipped", "applied"]) }))
      ).toEqual(["3", "4"]);
    });

    it("status counts ignore the status filter but respect the query", () => {
      const counts = statusCounts(jobs, { query: "engineer", statuses: new Set<JobStatus>(["applied"]) });
      expect(counts).toEqual({ all: 3, new: 0, "": 0, shortlisted: 1, applied: 1, interview: 0, offer: 0, accepted: 0, rejected: 0, skipped: 1 });
    });
  });

  describe("splitLocation", () => {
    it("returns the region without the Vietnamese rank prefix", () => {
      expect(splitLocation(j("1", { location: "Ấp Củ Chi, Việt Nam", region: "Thành phố Hồ Chí Minh" })).region).toBe(
        "Hồ Chí Minh"
      );
    });

    it("takes the country from the last part, the city from the first part and the region from the region column", () => {
      expect(splitLocation(j("1", { location: "Sydney, Australia", region: "New South Wales" }))).toEqual({
        country: "Australia",
        region: "New South Wales",
        city: "Sydney",
      });
    });

    it("trims spaces and handles a location with more than two parts", () => {
      expect(splitLocation(j("1", { location: " Surry Hills ,  Sydney , Australia " }))).toEqual({
        country: "Australia",
        region: "",
        city: "Surry Hills",
      });
    });

    it("treats a single part as the country", () => {
      expect(splitLocation(j("1", { location: "Australia" }))).toEqual({ country: "Australia", region: "", city: "" });
    });

    it("returns empty parts for an empty location or a job without a region column", () => {
      expect(splitLocation(j("1"))).toEqual({ country: "", region: "", city: "" });
    });
  });

  describe("sortJobs by location tiers", () => {
    const jobs = [
      j("syd", { location: "Sydney, Australia", region: "New South Wales" }),
      j("mel", { location: "Melbourne, Australia", region: "Victoria" }),
      j("han", { location: "Hà Nội, Việt Nam", region: "Hà Nội" }),
      j("new", { location: "Newcastle, Australia", region: "New South Wales" }),
      j("car", { location: "Carlton, Australia", region: "Victoria" }),
      j("none"),
    ];

    it("sorts by country, then region, then city, and puts empty locations last", () => {
      expect(ids(sortJobs(jobs, "location", "asc"))).toEqual(["new", "syd", "car", "mel", "han", "none"]);
    });

    it("reverses the tiers in descending order and keeps empty locations last", () => {
      expect(ids(sortJobs(jobs, "location", "desc"))).toEqual(["han", "mel", "car", "syd", "new", "none"]);
    });

    it("puts a job without a region after the jobs with a region inside the same country", () => {
      const mixed = [
        j("a", { location: "Perth, Australia", region: "" }),
        j("b", { location: "Sydney, Australia", region: "New South Wales" }),
      ];
      expect(ids(sortJobs(mixed, "location", "asc"))).toEqual(["b", "a"]);
    });

    it("ignores case", () => {
      const mixed = [j("a", { location: "x, australia" }), j("b", { location: "y, Austria" }), j("c", { location: "z, Australia" })];
      expect(ids(sortJobs(mixed, "location", "asc"))).toEqual(["a", "c", "b"]);
    });
  });

  describe("formatLocation", () => {
    it("shows the city followed by the abbreviated region", () => {
      expect(formatLocation(j("1", { location: "Melbourne, Australia", region: "Victoria" }))).toBe(
        "Melbourne, VIC"
      );
    });

    it("shows the city when there is no region", () => {
      expect(formatLocation(j("1", { location: "Melbourne, Australia" }))).toBe("Melbourne");
      expect(formatLocation(j("1", { location: "Melbourne, Australia", region: "  " }))).toBe("Melbourne");
    });

    it("does not repeat a region that is already part of the location, in any letter case", () => {
      expect(formatLocation(j("1", { location: "Hà Nội, Việt Nam", region: "Hà Nội" }))).toBe("Hà Nội");
      expect(formatLocation(j("1", { location: "Victoria, Australia", region: "victoria" }))).toBe("Victoria");
      expect(formatLocation(j("1", { location: "Singapore, Singapore", region: "Singapore" }))).toBe("Singapore");
    });

    it("does not repeat a region whose name contains a stored part, such as a Vietnamese city prefix", () => {
      expect(formatLocation(j("1", { location: "Hà Nội, Việt Nam", region: "Thành phố Hà Nội" }))).toBe("Hà Nội");
      expect(
        formatLocation(j("1", { location: "Ấp Củ Chi, Việt Nam", region: "Thành phố Hồ Chí Minh" }))
      ).toBe("Ấp Củ Chi, Hồ Chí Minh");
    });

    it("drops the Vietnamese rank prefix from the region, as it does from the city", () => {
      expect(formatLocation(j("1", { location: "Ấp Củ Chi, Việt Nam", region: "TP. Hồ Chí Minh" }))).toBe(
        "Ấp Củ Chi, Hồ Chí Minh"
      );
      expect(formatLocation(j("1", { location: "Đà Nẵng, Việt Nam", region: "Thành phố Đà Nẵng" }))).toBe(
        "Đà Nẵng"
      );
    });

    it("keeps a region that only contains the country name", () => {
      expect(
        formatLocation(j("1", { location: "Canberra, Australia", region: "Australian Capital Territory" }))
      ).toBe("Canberra, ACT");
    });

    it("uses the same city as the location sort for a multipart location", () => {
      expect(formatLocation(j("1", { location: "Surry Hills, Sydney, Australia", region: "New South Wales" }))).toBe(
        "Surry Hills, NSW"
      );
    });

    it("shows the country when there is no city", () => {
      expect(formatLocation(j("1", { location: "Australia", region: "Victoria" }))).toBe("Australia");
    });

    it("returns an empty text for an empty location", () => {
      expect(formatLocation(j("1"))).toBe("");
      expect(formatLocation(j("1", { region: "Victoria" }))).toBe("");
    });
  });

  describe("filterJobs facets", () => {
    const jobs = [
      j("1", {
        country: "Australia",
        city: "Sydney",
        work_mode: "remote",
        seniority: "senior",
        employment_type: "full_time",
      }),
      j("2", {
        country: "Australia",
        city: "Melbourne",
        work_mode: "hybrid",
        seniority: "senior",
        employment_type: "contract",
      }),
      j("3", {
        country: "Vietnam",
        city: "Hanoi",
        work_mode: "onsite",
        seniority: "junior",
        employment_type: "full_time",
      }),
    ];

    it("filters by country and city", () => {
      expect(ids(filterJobs(jobs, { ...none, country: ["Australia"] }))).toEqual(["1", "2"]);
      expect(ids(filterJobs(jobs, { ...none, city: ["Hanoi"] }))).toEqual(["3"]);
    });

    it("several values in one facet show the union", () => {
      expect(ids(filterJobs(jobs, { ...none, country: ["Australia", "Vietnam"] }))).toEqual(["1", "2", "3"]);
      expect(ids(filterJobs(jobs, { ...none, city: ["Sydney", "Hanoi"] }))).toEqual(["1", "3"]);
    });

    it("different facets combine with AND", () => {
      expect(
        ids(filterJobs(jobs, { ...none, country: ["Australia"], city: ["Sydney", "Hanoi"] }))
      ).toEqual(["1"]);
    });

    it("filters by work mode, seniority and employment type", () => {
      expect(ids(filterJobs(jobs, { ...none, workMode: ["remote"] }))).toEqual(["1"]);
      expect(ids(filterJobs(jobs, { ...none, seniority: ["senior"] }))).toEqual(["1", "2"]);
      expect(ids(filterJobs(jobs, { ...none, employmentType: ["full_time"] }))).toEqual(["1", "3"]);
    });

    it("combines facet filters", () => {
      expect(
        ids(
          filterJobs(jobs, {
            ...none,
            country: ["Australia"],
            workMode: ["hybrid"],
            seniority: ["senior"],
          })
        )
      ).toEqual(["2"]);
    });

    it("an empty facet list does not filter", () => {
      expect(
        ids(
          filterJobs(jobs, {
            ...none,
            country: [],
            city: [],
            workMode: [],
            seniority: [],
            employmentType: [],
          })
        )
      ).toEqual(["1", "2", "3"]);
    });

    it("status counts respect the facet filters", () => {
      const counts = statusCounts(jobs, { ...none, country: ["Australia"] });
      expect(counts.all).toBe(2);
    });
  });

  describe("filterJobs new window", () => {
    const crawlAt = Date.parse("2026-09-15T01:00:00Z");
    const jobs = [
      j("old", { first_seen_at: "2026-08-01T00:00:00Z", last_seen_at: "2026-09-15T01:00:00Z" }),
      j("prev", { first_seen_at: "2026-09-13T00:00:00Z", last_seen_at: "2026-09-15T01:00:00Z" }),
      j("fresh", { first_seen_at: "2026-09-15T01:00:00Z", last_seen_at: "2026-09-15T01:00:00Z" }),
      j("fresh-old-post", { first_seen_at: "2026-09-15T01:00:00Z", last_seen_at: "2026-09-15T01:00:00Z", date_posted: "2026-04-16" }),
      j("none"),
    ];

    it("keeps only jobs first seen in the latest crawl, whatever the posting date", () => {
      expect(ids(filterJobs(jobs, { ...none, newOnly: true, crawlAt }))).toEqual(["fresh", "fresh-old-post"]);
    });

    it("does not filter when the chip is off", () => {
      expect(ids(filterJobs(jobs, { ...none, crawlAt }))).toEqual(["old", "prev", "fresh", "fresh-old-post", "none"]);
    });

    it("marks nothing as new when there is no crawl time", () => {
      expect(ids(filterJobs(jobs, { ...none, newOnly: true }))).toEqual([]);
    });

    it("counts new jobs", () => {
      expect(statusCounts(jobs, { ...none, crawlAt }).new).toBe(2);
    });

    it("keeps the counts the same while the chip is on", () => {
      expect(statusCounts(jobs, { ...none, newOnly: true, crawlAt })).toEqual(statusCounts(jobs, { ...none, crawlAt }));
    });
  });

  describe("filterJobs query and region", () => {
    it("matches the region too", () => {
      const jobs = [j("a", { location: "Melbourne, Australia", region: "Victoria" }), j("b", { location: "Perth, Australia" })];
      expect(ids(filterJobs(jobs, { ...none, query: "victoria" }))).toEqual(["a"]);
    });
  });

  it("finds jobs by their abbreviated display location", () => {
    const sydney = j("1", { location: "Sydney, Australia", region: "New South Wales" });
    expect(filterJobs([sydney], { query: "Sydney, NSW", statuses: new Set() })).toEqual([sydney]);
  });
});

describe("facets", () => {
  function j(fields: Partial<Record<string, string>> = {}): Job {
    return {
      job_id: "1",
      title: "",
      company: "",
      location: "",
      date_posted: "",
      is_remote: "False",
      status: "",
      country: "",
      city: "",
      work_mode: "",
      seniority: "",
      employment_type: "",
      ...fields,
    } as unknown as Job;
  }
  
  describe("facet labels", () => {
    it("lists the five filters in display order", () => {
      expect(FACET_FILTERS.map((f) => [f.key, f.label])).toEqual([
        ["country", "Country"],
        ["city", "City"],
        ["work_mode", "Work mode"],
        ["seniority", "Seniority"],
        ["employment_type", "Employment type"],
      ]);
    });
  
    it("gives display labels for the stored codes", () => {
      expect(facetValueLabel("work_mode", "remote")).toBe("Remote");
      expect(facetValueLabel("work_mode", "onsite")).toBe("On-site");
      expect(facetValueLabel("seniority", "lead")).toBe("Lead");
      expect(facetValueLabel("employment_type", "full_time")).toBe("Full-time");
    });
  
    it("keeps an unknown value as it is", () => {
      expect(facetValueLabel("work_mode", "shift")).toBe("shift");
      expect(facetValueLabel("country", "Australia")).toBe("Australia");
    });
  });
  
  describe("facetOptions", () => {
    it("removes empty values, removes repeats and sorts by display label", () => {
      const jobs = [
        j({ country: "Vietnam" }),
        j({ country: "" }),
        j({ country: "Australia" }),
        j({ country: "Australia" }),
      ];
      expect(facetOptions(jobs, "country")).toEqual(["Australia", "Vietnam"]);
    });
  
    it("sorts work modes by their display label, not their stored code", () => {
      const jobs = [j({ work_mode: "remote" }), j({ work_mode: "onsite" }), j({ work_mode: "hybrid" })];
      expect(facetOptions(jobs, "work_mode")).toEqual(["hybrid", "onsite", "remote"]);
    });
  });
  
  describe("facetOptions with a selection", () => {
    const jobs = [
      j({ country: "Australia", city: "Sydney", work_mode: "remote" }),
      j({ country: "Australia", city: "Melbourne", work_mode: "hybrid" }),
      j({ country: "Vietnam", city: "Hanoi", work_mode: "onsite" }),
    ];
  
    it("narrows city options to the selected countries", () => {
      expect(facetOptions(jobs, "city", { country: ["Vietnam"] })).toEqual(["Hanoi"]);
    });
  
    it("narrows country options to the selected cities", () => {
      expect(facetOptions(jobs, "country", { city: ["Melbourne"] })).toEqual(["Australia"]);
    });
  
    it("ignores the facet's own selection", () => {
      expect(facetOptions(jobs, "country", { country: ["Vietnam"] })).toEqual(["Australia", "Vietnam"]);
    });
  
    it("uses every other facet as context", () => {
      expect(facetOptions(jobs, "city", { country: ["Australia"], work_mode: ["hybrid"] })).toEqual([
        "Melbourne",
      ]);
    });
  
    it("returns no options when no job matches the other facets", () => {
      expect(facetOptions(jobs, "city", { country: ["Vietnam"], work_mode: ["remote"] })).toEqual([]);
    });
  });
});

describe("matching", () => {
  describe("extractTerms", () => {
    it("lowercases and keeps terms such as c++, c# and node.js", () => {
      const terms = extractTerms("Senior Python Engineer. Build with C++, C# and Node.js!");
      expect(terms).toEqual(expect.arrayContaining(["python", "engineer", "c++", "c#", "node.js"]));
    });

    it("drops stop words, single characters and plain numbers", () => {
      const terms = extractTerms("The team will use a Python stack with 5 years of experience and x");
      expect(terms).toContain("python");
      expect(terms).toContain("stack");
      for (const dropped of ["the", "and", "with", "a", "5", "x", "experience", "years", "team", "will"]) {
        expect(terms).not.toContain(dropped);
      }
    });

    it("lists each term once, in order of first use", () => {
      expect(extractTerms("Python SQL python Docker sql")).toEqual(["python", "sql", "docker"]);
    });

    it("returns nothing for empty text", () => {
      expect(extractTerms("")).toEqual([]);
    });
  });

  describe("resumeTerms", () => {
    const text = [
      "# Zelda Fitzgerald",
      "I build **PyTorch** models. [Portfolio](https://secret.example.io/x)",
      "Data Engineer - Built Airflow pipelines",
      "Languages: Python, Rust",
    ].join("\n");
    const terms = resumeTerms(text);

    it("collects the words of the resume text", () => {
      for (const t of ["pytorch", "model", "data", "engineer", "airflow", "pipeline", "python", "rust"]) {
        expect(terms.has(t)).toBe(true);
      }
    });

    it("strips markdown markup and link addresses", () => {
      expect(terms.has("portfolio")).toBe(true);
      for (const t of ["https", "secret.example.io", "**pytorch**"]) expect(terms.has(t)).toBe(false);
    });

    it("returns an empty set for empty text", () => {
      expect(resumeTerms("").size).toBe(0);
    });
  });

  describe("scoreMatch", () => {
    it("scores the share of job terms the resume has and lists both groups", () => {
      const result = scoreMatch("Python SQL Docker Kubernetes", new Set(["python", "sql"]));
      expect(result).toEqual({ score: 50, matched: ["python", "sql"], missing: ["docker", "kubernetes"] });
    });

    it("counts a repeated job word once", () => {
      const result = scoreMatch("python python python sql", new Set(["python"]));
      expect(result.score).toBe(50);
    });

    it("matches simple plurals and reports the job wording", () => {
      const result = scoreMatch("Build data pipelines", new Set(["pipeline", "data", "build"]));
      expect(result.matched).toContain("pipelines");
      expect(result.score).toBe(100);
    });

    it("returns score 0 for a job text without usable terms", () => {
      expect(scoreMatch("", new Set(["python"]))).toEqual({ score: 0, matched: [], missing: [] });
      expect(scoreMatch("the and of", new Set(["python"]))).toEqual({ score: 0, matched: [], missing: [] });
    });

    it("returns whole-number scores from 0 to 100", () => {
      const result = scoreMatch("python sql docker", new Set(["python"]));
      expect(result.score).toBe(33);
    });
  });

  describe("rankTags", () => {
    it("sorts by score, highest first", () => {
      const ranking = rankTags("python sql docker", [
        { tag: "low", text: "rust" },
        { tag: "high", text: "python sql docker" },
        { tag: "mid", text: "python" },
      ]);
      expect(ranking.map((r) => [r.tag, r.score])).toEqual([
        ["high", 100],
        ["mid", 33],
        ["low", 0],
      ]);
    });

    it("breaks a tie by tag name", () => {
      const ranking = rankTags("python", [
        { tag: "zeta", text: "python" },
        { tag: "alpha", text: "python" },
      ]);
      expect(ranking.map((r) => r.tag)).toEqual(["alpha", "zeta"]);
    });

    it("returns matched and missing words for each tag", () => {
      const [first] = rankTags("python docker", [{ tag: "a", text: "python" }]);
      expect(first).toEqual({ tag: "a", score: 50, matched: ["python"], missing: ["docker"] });
    });

    it("returns an empty list when there are no tags", () => {
      expect(rankTags("python", [])).toEqual([]);
    });
  });
});

describe("posting-signals", () => {
  const DAY_MS = 86_400_000;
  const NOW = Date.parse("2026-11-05T12:00:00Z");

  describe("firstSeenDays", () => {
    it("counts whole days since the first sighting", () => {
      expect(firstSeenDays("2026-10-06T12:00:00Z", NOW)).toBe(30);
    });

    it("returns null without a valid first sighting", () => {
      expect(firstSeenDays("", NOW)).toBeNull();
      expect(firstSeenDays("not a date", NOW)).toBeNull();
    });

    it("does not go below zero for a time in the future", () => {
      expect(firstSeenDays("2026-11-06T12:00:00Z", NOW)).toBe(0);
    });
  });

  describe("isReposted", () => {
    it("is true when the board date is later than the first sighting", () => {
      const first = "2026-10-01T00:00:00Z";
      const posted = new Date(Date.parse(first) + 3 * DAY_MS).toISOString().slice(0, 10);
      expect(isReposted(first, posted)).toBe(true);
    });

    it("is false within one day, so a time zone cannot trigger it", () => {
      expect(isReposted("2026-10-01T12:00:00Z", "2026-10-02")).toBe(false);
    });

    it("is false when either date is missing or invalid", () => {
      expect(isReposted("", "2026-10-05")).toBe(false);
      expect(isReposted("2026-10-01T00:00:00Z", "")).toBe(false);
      expect(isReposted("2026-10-01T00:00:00Z", "not a date")).toBe(false);
    });
  });
});

describe("regions", () => {
  describe("abbreviateRegion", () => {
    it("shortens every Australian state and territory", () => {
      const pairs: [string, string][] = [
        ["Victoria", "VIC"],
        ["New South Wales", "NSW"],
        ["Queensland", "QLD"],
        ["South Australia", "SA"],
        ["Western Australia", "WA"],
        ["Tasmania", "TAS"],
        ["Northern Territory", "NT"],
        ["Australian Capital Territory", "ACT"],
      ];
      for (const [name, code] of pairs) expect(abbreviateRegion(name, "Australia")).toBe(code);
    });

    it("matches in any letter case", () => {
      expect(abbreviateRegion("victoria", "australia")).toBe("VIC");
    });

    it("shortens United States states and Canadian provinces", () => {
      expect(abbreviateRegion("California", "United States")).toBe("CA");
      expect(abbreviateRegion("District of Columbia", "USA")).toBe("DC");
      expect(abbreviateRegion("Ontario", "Canada")).toBe("ON");
    });

    it("keeps a name that has no code, and a region of another country", () => {
      expect(abbreviateRegion("Hồ Chí Minh", "Việt Nam")).toBe("Hồ Chí Minh");
      expect(abbreviateRegion("Victoria", "Canada")).toBe("Victoria");
      expect(abbreviateRegion("Victoria", "")).toBe("Victoria");
    });
  });
});

describe("pagination", () => {
  describe("pagination helpers", () => {
    it("uses 50 items per page", () => {
      expect(PAGE_SIZE).toBe(50);
    });

    it("clamps requested page into [1, pageCount]", () => {
      expect(clampPage(1, 10)).toBe(1);
      expect(clampPage(5, 10)).toBe(5);
      expect(clampPage(0, 10)).toBe(1);
      expect(clampPage(-3, 10)).toBe(1);
      expect(clampPage(15, 10)).toBe(10);
      expect(clampPage(3, 0)).toBe(1);
      expect(clampPage(Number.NaN, 4)).toBe(1);
    });

    it("computes pageCount, clamped page, and slice bounds", () => {
      expect(pageRange(1, 469)).toEqual({ page: 1, pageCount: 10, start: 0, end: 50 });
      expect(pageRange(10, 469)).toEqual({ page: 10, pageCount: 10, start: 450, end: 469 });
      expect(pageRange(20, 469)).toEqual({ page: 10, pageCount: 10, start: 450, end: 469 });
      expect(pageRange(0, 469)).toEqual({ page: 1, pageCount: 10, start: 0, end: 50 });
      expect(pageRange(3, 0)).toEqual({ page: 1, pageCount: 1, start: 0, end: 0 });
      expect(pageRange(1, 50)).toEqual({ page: 1, pageCount: 1, start: 0, end: 50 });
    });

    it("keeps edge pages and neighbors visible with ellipses across gaps", () => {
      expect(pageItems(1, 1)).toEqual([1]);
      expect(pageItems(2, 4)).toEqual([1, 2, 3, 4]);
      expect(pageItems(1, 10)).toEqual([1, 2, 3, "end-gap", 10]);
      expect(pageItems(5, 10)).toEqual([1, "start-gap", 4, 5, 6, "end-gap", 10]);
      expect(pageItems(10, 10)).toEqual([1, "start-gap", 8, 9, 10]);
      expect(pageItems(4, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    });
  });
});

describe("board-discovery", () => {
  function job(overrides: Record<string, string>): Job {
    return { job_id: "j", title: "t", company: "", ...overrides } as unknown as Job;
  }

  describe("extractBoard", () => {
    it("reads a Greenhouse board from either host", () => {
      expect(extractBoard("https://boards.greenhouse.io/acme/jobs/123")).toBe("greenhouse:acme");
      expect(extractBoard("https://job-boards.greenhouse.io/anthropic/jobs/9")).toBe("greenhouse:anthropic");
      expect(extractBoard("https://job-boards.eu.greenhouse.io/acme?gh_jid=1")).toBe("greenhouse:acme");
    });

    it("ignores the Greenhouse embed path", () => {
      expect(extractBoard("https://boards.greenhouse.io/embed/job_app?token=1")).toBeNull();
    });

    it("reads a Lever board", () => {
      expect(extractBoard("https://jobs.lever.co/q-ctrl/abc-123")).toBe("lever:q-ctrl");
      expect(extractBoard("https://jobs.eu.lever.co/acme/abc")).toBe("lever:acme");
    });

    it("reads an Ashby board", () => {
      expect(extractBoard("https://jobs.ashbyhq.com/xero/uuid")).toBe("ashby:xero");
    });

    it("reads a Workday board and skips the locale segment", () => {
      expect(
        extractBoard("https://dxc.wd1.myworkdayjobs.com/en-US/DXCJobs/job/Sydney/AI-Engineer_1")
      ).toBe("workday:dxc.wd1/DXCJobs");
      expect(extractBoard("https://acme.wd5.myworkdayjobs.com/External/job/x_1")).toBe(
        "workday:acme.wd5/External"
      );
    });

    it("returns null for other sites and bad input", () => {
      expect(extractBoard("https://www.linkedin.com/jobs/view/1")).toBeNull();
      expect(extractBoard("not a url")).toBeNull();
      expect(extractBoard("")).toBeNull();
      expect(extractBoard(undefined)).toBeNull();
    });

    it("returns null for a name the validator would reject", () => {
      expect(extractBoard("https://jobs.lever.co/a.b/1")).toBeNull();
    });
  });

  describe("discoverBoards", () => {
    const jobs = [
      job({ company: "Xero", job_url_direct: "https://jobs.ashbyhq.com/xero/1" }),
      job({ company: "Xero", job_url_direct: "https://jobs.ashbyhq.com/xero/2" }),
      job({ company: "Xero Ltd", job_url_direct: "https://jobs.ashbyhq.com/xero/3" }),
      job({ company: "Q-CTRL", job_url: "https://jobs.lever.co/q-ctrl/9" }),
      job({ company: "Other", job_url_direct: "https://example.com/careers/1" }),
    ];

    it("lists each board once with its job count and the most common company name", () => {
      expect(discoverBoards(jobs, { existing: [], dismissed: [] })).toEqual([
        { entry: "ashby:xero", name: "Xero", jobs: 3 },
        { entry: "lever:q-ctrl", name: "Q-CTRL", jobs: 1 },
      ]);
    });

    it("skips boards already in the company list, ignoring case and the name part", () => {
      const found = discoverBoards(jobs, { existing: ["Ashby:XERO:Xero Corp"], dismissed: [] });
      expect(found.map((b) => b.entry)).toEqual(["lever:q-ctrl"]);
    });

    it("skips dismissed boards", () => {
      const found = discoverBoards(jobs, { existing: [], dismissed: ["lever:q-ctrl"] });
      expect(found.map((b) => b.entry)).toEqual(["ashby:xero"]);
    });

    it("uses the same board once when two columns point at it", () => {
      const both = [
        job({
          company: "Acme",
          job_url: "https://jobs.lever.co/acme/1",
          job_url_direct: "https://jobs.lever.co/acme/1",
        }),
      ];
      expect(discoverBoards(both, { existing: [], dismissed: [] })).toEqual([
        { entry: "lever:acme", name: "Acme", jobs: 1 },
      ]);
    });

    it("returns an empty name when no job has a company", () => {
      const none = [job({ company: "", job_url_direct: "https://jobs.lever.co/acme/1" })];
      expect(discoverBoards(none, { existing: [], dismissed: [] })[0].name).toBe("");
    });
  });

  describe("dismissBoard", () => {
    it("preserves every board when dismissBoard runs concurrently", async () => {
      const { makeDataDir, removeDataDir, seedProfile } = await import("./helpers");
      const { dismissBoard, readDismissedBoards } = await import("@/server/dismissed-boards");
      const dir = await makeDataDir();
      try {
        await seedProfile(dir, "alice");
        await Promise.all([
          dismissBoard("alice", "greenhouse:acme"),
          dismissBoard("alice", "lever:beta"),
          dismissBoard("alice", "ashby:gamma"),
        ]);
        expect((await readDismissedBoards("alice")).sort()).toEqual([
          "ashby:gamma",
          "greenhouse:acme",
          "lever:beta",
        ]);
      } finally {
        await removeDataDir(dir);
      }
    });
  });
});

describe("analysis", () => {
  const resumeText = "Jane Doe\nPython and SQL engineer. Built ETL jobs.";
  const job = { title: "ML Engineer", company: "Acme Labs", description: "Build models with Python." };

  const good: Analysis = {
    score: 72,
    summary: "Good fit for the role.",
    strengths: ["Python", "PyTorch"],
    requirements: [
      { requirement: "Python", evidence: "Python and SQL engineer", verdict: "strong", reasoning: "Named directly." },
      { requirement: "Team leadership", evidence: "", verdict: "missing", reasoning: "No leadership shown." },
    ],
    gaps: [{ gap: "No Kubernetes", fix: "Add the deploy project to the Skills line." }],
    rewrites: [{ original: "Built ETL jobs.", suggested: "Built and ran ETL jobs for daily reports." }],
  };

  describe("resolveModel", () => {
    it("defaults to claude-haiku-5-5", () => {
      expect(resolveModel({})).toBe("claude-haiku-5-5");
      expect(resolveModel({ ANTHROPIC_MODEL: "  " })).toBe("claude-haiku-5-5");
    });
  });

  describe("analysisAvailable", () => {
    it("needs a non-empty ANTHROPIC_API_KEY", () => {
      expect(analysisAvailable({ ANTHROPIC_API_KEY: "sk-test" })).toBe(true);
      expect(analysisAvailable({ ANTHROPIC_API_KEY: "" })).toBe(false);
      expect(analysisAvailable({ ANTHROPIC_API_KEY: "   " })).toBe(false);
      expect(analysisAvailable({})).toBe(false);
    });
  });

  describe("buildMessages", () => {
    it("puts the job and the resume text in the user message", () => {
      const { system, user } = buildMessages(job, resumeText);
      expect(system.length).toBeGreaterThan(20);
      expect(user).toContain("ML Engineer");
      expect(user).toContain("Acme Labs");
      expect(user).toContain("Build models with Python.");
      expect(user).toContain(resumeText);
    });

    it("asks for the JSON shape that parseAnalysis reads", () => {
      const { system } = buildMessages(job, resumeText);
      for (const word of ["JSON", "score", "summary", "strengths", "requirements", "verdict", "evidence", "gaps", "fix", "rewrites"]) {
        expect(system).toContain(word);
      }
    });

    it("cuts a long description at 20000 characters and says so", () => {
      const long = { ...job, description: "x".repeat(25000) };
      const { user } = buildMessages(long, resumeText);
      expect(user).toContain("[truncated]");
      expect(user).not.toContain("x".repeat(20001));
      expect(user).toContain("x".repeat(20000));
    });
  });

  describe("parseAnalysis", () => {
    it("reads plain JSON", () => {
      expect(parseAnalysis(JSON.stringify(good))).toEqual(good);
    });

    it("reads JSON inside a code fence", () => {
      expect(parseAnalysis("```json\n" + JSON.stringify(good) + "\n```")).toEqual(good);
    });

    it("reads JSON with text around it", () => {
      expect(parseAnalysis("Here is the result: " + JSON.stringify(good) + " Hope it helps.")).toEqual(good);
    });

    it("rounds and limits the score to 0-100", () => {
      expect(parseAnalysis(JSON.stringify({ ...good, score: 140 }))?.score).toBe(100);
      expect(parseAnalysis(JSON.stringify({ ...good, score: -5 }))?.score).toBe(0);
      expect(parseAnalysis(JSON.stringify({ ...good, score: 71.6 }))?.score).toBe(72);
    });

    it("reads a reply without requirements or rewrites as empty lists", () => {
      const rest: Partial<Analysis> = { ...good };
      delete rest.requirements;
      delete rest.rewrites;
      expect(parseAnalysis(JSON.stringify(rest))).toEqual({ ...rest, requirements: [], rewrites: [] });
    });

    it("returns null for a requirement with a verdict that is not allowed or a missing field", () => {
      const bad = (requirements: unknown) => JSON.stringify({ ...good, requirements });
      expect(parseAnalysis(bad([{ requirement: "x", evidence: "", verdict: "great", reasoning: "" }]))).toBeNull();
      expect(parseAnalysis(bad([{ requirement: "x", verdict: "strong", reasoning: "" }]))).toBeNull();
      expect(parseAnalysis(JSON.stringify({ ...good, rewrites: [{ original: "a" }] }))).toBeNull();
    });

    it("returns null for text without JSON or with the wrong shape", () => {
      expect(parseAnalysis("no json here")).toBeNull();
      expect(parseAnalysis("{not json}")).toBeNull();
      expect(parseAnalysis(JSON.stringify({ ...good, summary: undefined }))).toBeNull();
      expect(parseAnalysis(JSON.stringify({ ...good, strengths: "Python" }))).toBeNull();
      expect(parseAnalysis(JSON.stringify({ ...good, gaps: [{ gap: "x" }] }))).toBeNull();
      expect(parseAnalysis(JSON.stringify({ ...good, score: "high" }))).toBeNull();
    });
  });

  describe("runAnalysis", () => {
    const fetchMock = vi.fn();
    const reply = (text: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: "text", text }] }),
    });

    beforeEach(() => {
      fetchMock.mockReset();
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const run = () => runAnalysis({ job, resumeText, apiKey: "sk-secret-123", model: "claude-haiku-5-5", fetchImpl: fetchMock });

    it("calls the Messages API with the key, version and model", async () => {
      fetchMock.mockResolvedValue(reply(JSON.stringify(good)));
      await run();
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.anthropic.com/v1/messages");
      expect(init.method).toBe("POST");
      expect(init.headers["x-api-key"]).toBe("sk-secret-123");
      expect(init.headers["anthropic-version"]).toBe("2023-06-01");
      expect(init.headers["content-type"]).toBe("application/json");
      const body = JSON.parse(init.body);
      expect(body.model).toBe("claude-haiku-5-5");
      expect(typeof body.max_tokens).toBe("number");
      expect(typeof body.system).toBe("string");
      expect(body.messages).toHaveLength(1);
      expect(body.messages[0].role).toBe("user");
      expect(body.messages[0].content).toContain("Acme Labs");
    });

    it("returns the parsed analysis", async () => {
      fetchMock.mockResolvedValue(reply(JSON.stringify(good)));
      expect(await run()).toEqual({ ok: true, analysis: good });
    });

    it("joins several text blocks before it reads the reply", async () => {
      const json = JSON.stringify(good);
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          content: [
            { type: "text", text: json.slice(0, 20) },
            { type: "text", text: json.slice(20) },
          ],
        }),
      });
      expect(await run()).toEqual({ ok: true, analysis: good });
    });

    it("returns the API error message and never the key", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: "invalid x-api-key" } }),
      });
      const result = await run();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("invalid x-api-key");
        expect(result.error).not.toContain("sk-secret-123");
      }
    });

    it("names the status when the error body is not JSON", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 529,
        json: async () => {
          throw new Error("not json");
        },
      });
      const result = await run();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("529");
    });

    it("reports a network failure", async () => {
      fetchMock.mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));
      const result = await run();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/could not reach/i);
    });

    it("reports a reply that cannot be read", async () => {
      fetchMock.mockResolvedValue(reply("I cannot help with that."));
      const result = await run();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/could not be read/i);
    });
  });

  describe("localModelConfig", () => {
    it("is null without LLM_BASE_URL", () => {
      expect(localModelConfig({})).toBeNull();
      expect(localModelConfig({ LLM_BASE_URL: "   " })).toBeNull();
    });

    it("reads the base url, the model and an optional key", () => {
      expect(localModelConfig({ LLM_BASE_URL: " http://127.0.0.1:8080/v1 " })).toEqual({
        baseUrl: "http://127.0.0.1:8080/v1",
        model: "local-model",
        apiKey: "",
      });
      expect(
        localModelConfig({ LLM_BASE_URL: "http://localhost:8080/v1", LLM_MODEL: "qwen3", LLM_API_KEY: "local" })
      ).toEqual({ baseUrl: "http://localhost:8080/v1", model: "qwen3", apiKey: "local" });
    });
  });

  describe("the local endpoint in resolveModel and analysisAvailable", () => {
    it("picks LLM_MODEL ahead of ANTHROPIC_MODEL", () => {
      expect(
        resolveModel({ LLM_BASE_URL: "http://127.0.0.1:8080/v1", LLM_MODEL: "qwen3", ANTHROPIC_MODEL: "claude-x" })
      ).toBe("qwen3");
    });

    it("counts as available without an Anthropic key", () => {
      expect(analysisAvailable({ LLM_BASE_URL: "http://127.0.0.1:8080/v1" })).toBe(true);
      expect(analysisAvailable({ ANTHROPIC_API_KEY: "", LLM_BASE_URL: "http://127.0.0.1:8080/v1" })).toBe(true);
      expect(analysisAvailable({ ANTHROPIC_API_KEY: "", LLM_BASE_URL: "" })).toBe(false);
    });
  });

  describe("runAnalysis with a local endpoint", () => {
    const fetchMock = vi.fn();
    const localReply = (text: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: text } }] }),
    });

    beforeEach(() => {
      fetchMock.mockReset();
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    const runLocal = (apiKey = "") =>
      runAnalysis({
        job,
        resumeText,
        apiKey,
        model: "qwen3-8b",
        baseUrl: "http://127.0.0.1:8080/v1/",
        fetchImpl: fetchMock,
      });

    it("posts to chat/completions with a system and a user message", async () => {
      fetchMock.mockResolvedValue(localReply(JSON.stringify(good)));
      await runLocal();

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("http://127.0.0.1:8080/v1/chat/completions");
      expect(init.method).toBe("POST");
      expect(init.headers["content-type"]).toBe("application/json");
      expect(init.headers.Authorization).toBeUndefined();
      const body = JSON.parse(init.body);
      expect(body.model).toBe("qwen3-8b");
      expect(body.temperature).toBe(0);
      expect(body.messages).toHaveLength(2);
      expect(body.messages[0].role).toBe("system");
      expect(body.messages[1].role).toBe("user");
      expect(body.messages[1].content).toContain("Acme Labs");
    });

    it("sends a bearer token when LLM_API_KEY is set", async () => {
      fetchMock.mockResolvedValue(localReply(JSON.stringify(good)));
      await runLocal("local-secret");
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer local-secret");
    });

    it("reads the reply from choices", async () => {
      fetchMock.mockResolvedValue(localReply(JSON.stringify(good)));
      expect(await runLocal()).toEqual({ ok: true, analysis: good });
    });

    it("returns the endpoint error message", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: "model not found" } }),
      });
      const result = await runLocal();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("model not found");
    });

    it("reports a network failure against the endpoint", async () => {
      fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
      const result = await runLocal();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/could not reach/i);
    });

    it("reports a reply that cannot be read", async () => {
      fetchMock.mockResolvedValue(localReply("I cannot help with that."));
      const result = await runLocal();
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/could not be read/i);
    });
  });
});

describe("analysis-store", () => {
  let dataDir: string;

  const saved: SavedAnalysis = {
    model: "claude-haiku-5-5",
    created_at: "2026-11-02T10:00:00.000Z",
    tag: "backend",
    resume_version: 2,
    resume_hash: "abc123",
    job_hash: "def456",
    analysis: {
      score: 70,
      summary: "Good fit.",
      strengths: ["Python"],
      requirements: [{ requirement: "Python", evidence: "Python", verdict: "strong", reasoning: "Named." }],
      gaps: [{ gap: "No Kubernetes", fix: "Add it." }],
      rewrites: [],
    },
  };

  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
  });

  afterEach(async () => {
    await removeDataDir(dataDir);
  });

  describe("analysis store", () => {
    it("returns null when nothing is saved", async () => {
      expect(await readAnalysis("alice", "acme-ml-1234abcd", "backend")).toBeNull();
    });

    it("saves to data/{profile}/analysis/{jobId}--{tag}.json and reads it back", async () => {
      await writeAnalysis("alice", "acme-ml-1234abcd", "backend", saved);
      await expect(
        fs.stat(path.join(dataDir, "alice", "analysis", "acme-ml-1234abcd--backend.json"))
      ).resolves.toBeTruthy();
      expect(await readAnalysis("alice", "acme-ml-1234abcd", "backend")).toEqual(saved);
    });

    it("keeps one result for each job and tag pair", async () => {
      await writeAnalysis("alice", "job-1", "backend", saved);
      await writeAnalysis("alice", "job-1", "frontend", { ...saved, tag: "frontend" });
      expect((await readAnalysis("alice", "job-1", "frontend"))?.tag).toBe("frontend");
      expect((await readAnalysis("alice", "job-1", "backend"))?.tag).toBe("backend");
    });

    it("replaces an older result", async () => {
      await writeAnalysis("alice", "job-1", "backend", saved);
      await writeAnalysis("alice", "job-1", "backend", { ...saved, analysis: { ...saved.analysis, score: 10 } });
      expect((await readAnalysis("alice", "job-1", "backend"))?.analysis.score).toBe(10);
    });

    it("returns null for a corrupt or wrongly shaped file", async () => {
      const dir = path.join(dataDir, "alice", "analysis");
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "job-1--bad.json"), "{not json");
      await fs.writeFile(path.join(dir, "job-1--shape.json"), '{"x":1}');
      expect(await readAnalysis("alice", "job-1", "bad")).toBeNull();
      expect(await readAnalysis("alice", "job-1", "shape")).toBeNull();
    });

    it("refuses ids and tags that could leave the folder", async () => {
      expect(await readAnalysis("alice", "../x", "backend")).toBeNull();
      expect(await readAnalysis("alice", "job-1", "../x")).toBeNull();
      await expect(writeAnalysis("alice", "../x", "backend", saved)).rejects.toThrow();
      await expect(writeAnalysis("alice", "job-1", "A/B", saved)).rejects.toThrow();
    });

    it("returns null for a saved file without version stamps", async () => {
      const dir = path.join(dataDir, "alice", "analysis");
      await fs.mkdir(dir, { recursive: true });
      const old: Partial<SavedAnalysis> = { ...saved };
      delete old.resume_version;
      delete old.resume_hash;
      delete old.job_hash;
      await fs.writeFile(path.join(dir, "job-1--old.json"), JSON.stringify(old));
      expect(await readAnalysis("alice", "job-1", "old")).toBeNull();
    });
  });

  describe("renameAnalyses", () => {
    it("moves every result of a tag to the new tag and updates the tag inside", async () => {
      await writeAnalysis("alice", "job-1", "old", { ...saved, tag: "old" });
      await writeAnalysis("alice", "job-2", "old", { ...saved, tag: "old" });
      await writeAnalysis("alice", "job-1", "other", { ...saved, tag: "other" });
      await renameAnalyses("alice", "old", "new");
      expect((await readAnalysis("alice", "job-1", "new"))?.tag).toBe("new");
      expect(await readAnalysis("alice", "job-2", "new")).not.toBeNull();
      expect(await readAnalysis("alice", "job-1", "old")).toBeNull();
      expect(await readAnalysis("alice", "job-1", "other")).not.toBeNull();
    });

    it("does nothing when the profile has no analysis folder", async () => {
      await expect(renameAnalyses("alice", "a", "b")).resolves.toBeUndefined();
    });
  });

  describe("deleteAnalyses", () => {
    it("removes every result of a tag and keeps the others", async () => {
      await writeAnalysis("alice", "job-1", "gone", { ...saved, tag: "gone" });
      await writeAnalysis("alice", "job-2", "gone", { ...saved, tag: "gone" });
      await writeAnalysis("alice", "job-1", "kept", { ...saved, tag: "kept" });
      await deleteAnalyses("alice", "gone");
      expect(await readAnalysis("alice", "job-1", "gone")).toBeNull();
      expect(await readAnalysis("alice", "job-2", "gone")).toBeNull();
      expect(await readAnalysis("alice", "job-1", "kept")).not.toBeNull();
    });

    it("does nothing when the profile has no analysis folder", async () => {
      await expect(deleteAnalyses("alice", "a")).resolves.toBeUndefined();
    });
  });
});
