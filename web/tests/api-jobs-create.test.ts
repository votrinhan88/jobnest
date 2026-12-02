import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { jsonRequest, makeDataDir, removeDataDir, seedProfile, setCookies } from "./helpers";

vi.mock("next/headers", async () => (await import("./helpers")).headersMock);

const normalize = vi.hoisted(() => vi.fn<(csv: string, id: string) => Promise<boolean>>(async () => true));
vi.mock("@/server/normalize-job", () => ({ normalizeJob: normalize }));

const { POST } = await import("@/app/api/jobs/route");
const { readJobs, writeJobs } = await import("@/server/csv");
const { readStatusLog } = await import("@/server/status-log");

let dataDir: string;
let csvFile: string;

beforeEach(async () => {
  normalize.mockReset();
  normalize.mockResolvedValue(true);
  dataDir = await makeDataDir();
  await seedProfile(dataDir, "demo");
  csvFile = path.join(dataDir, "demo", "jobs.csv");
  setCookies({ active_profile: "demo" });
});

afterEach(async () => {
  await removeDataDir(dataDir);
});

const post = (body: unknown) => POST(jsonRequest("POST", body) as NextRequest);

describe("POST /api/jobs", () => {
  it("adds a manual row and returns it", async () => {
    const res = await post({ title: "ML Engineer", company: "Acme", location: "Sydney, Australia", status: "applied" });
    expect(res.status).toBe(201);
    const job = await res.json();
    expect(job.job_id).toMatch(/^acme-ml-engineer-[0-9a-f]{8}$/);
    expect(job).toMatchObject({ title: "ML Engineer", company: "Acme", status: "applied", site: "manual" });
    expect(job.status_updated_at).not.toBe("");
    const rows = await readJobs(csvFile);
    expect(rows).toHaveLength(1);
    expect(rows[0].job_id).toBe(job.job_id);
  });

  it("keeps the existing rows and gives two identical entries two ids", async () => {
    await writeJobs(csvFile, [{ job_id: "a-1", title: "X", company: "Y", location: "Z" }] as never);
    const first = await (await post({ title: "Same", company: "Co" })).json();
    const second = await (await post({ title: "Same", company: "Co" })).json();
    expect(second.job_id).not.toBe(first.job_id);
    expect(await readJobs(csvFile)).toHaveLength(3);
  });

  it("leaves the lifecycle times empty so the crawl time does not move", async () => {
    const job = await (await post({ title: "T", company: "C" })).json();
    expect(job.first_seen_at ?? "").toBe("");
    expect(job.last_seen_at ?? "").toBe("");
  });

  it("stores the link, the description and a posted date", async () => {
    const job = await (
      await post({ title: "T", company: "C", job_url: "https://example.com/j", description: "Met at an event." })
    ).json();
    expect(job).toMatchObject({ job_url: "https://example.com/j", description: "Met at an event." });
    expect(job.date_posted).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("logs the status move when the status is not empty", async () => {
    const job = await (await post({ title: "T", company: "C", status: "applied" })).json();
    const log = await readStatusLog("demo");
    expect(JSON.stringify(log)).toContain(job.job_id);
  });

  it("runs the location normalizer on the new row and returns the normalized row", async () => {
    normalize.mockImplementation(async (csv: string, id: string) => {
      const rows = await readJobs(csv);
      await writeJobs(csv, rows.map((r) => (r.job_id === id ? { ...r, location: "Melbourne, Australia" } : r)));
      return true;
    });
    const job = await (await post({ title: "T", company: "C", location: "Melbourne" })).json();
    expect(normalize).toHaveBeenCalledWith(csvFile, job.job_id);
    expect(job.location).toBe("Melbourne, Australia");
  });

  it("keeps the typed location when the normalizer fails", async () => {
    normalize.mockResolvedValue(false);
    const res = await post({ title: "T", company: "C", location: "Melbourne" });
    expect(res.status).toBe(201);
    expect((await res.json()).location).toBe("Melbourne");
  });

  it("skips the normalizer when there is no location", async () => {
    await post({ title: "T", company: "C" });
    expect(normalize).not.toHaveBeenCalled();
  });

  it("refuses a missing title or company", async () => {
    expect((await post({ company: "C" })).status).toBe(422);
    expect((await post({ title: "T", company: "  " })).status).toBe(422);
  });

  it("refuses an invalid status or a link that is not http", async () => {
    expect((await post({ title: "T", company: "C", status: "nope" })).status).toBe(422);
    expect((await post({ title: "T", company: "C", job_url: "javascript:alert(1)" })).status).toBe(422);
  });

  it("answers 400 with no active profile", async () => {
    await removeDataDir(dataDir);
    dataDir = await makeDataDir();
    setCookies();
    expect((await post({ title: "T", company: "C" })).status).toBe(400);
  });
});
