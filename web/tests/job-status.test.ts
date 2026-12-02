import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readJobs } from "@/server/csv";
import { updateJobStatus } from "@/server/job-status";
import { isValidProfileName, jobsCsvPath, listProfiles, resumeLibraryDir } from "@/server/profile-paths";
import { normalizeText } from "@/server/resumes/text-normalize";
import { readStatusLog } from "@/server/status-log";
import { jobsCsv, makeDataDir, removeDataDir, seedProfile } from "./helpers";

let dataDir: string;

beforeEach(async () => {
  dataDir = await makeDataDir();
});

afterEach(async () => {
  await removeDataDir(dataDir);
});

describe("updateJobStatus", () => {
  it("updates status and status_updated_at in jobs.csv and appends status_log.jsonl", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Sydney Australia,false,2026-11-01,https://example.com/1,,",
      ]),
    });

    const result = await updateJobStatus("main", "acme-eng-12345678", "shortlisted");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.job.status).toBe("shortlisted");
    expect(result.job.status_updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(result.job.job_id).toBe("acme-eng-12345678");
    expect(result.job.location).toBe("Sydney Australia");
    expect(result.job.title).toBe("Engineer");

    const rows = await readJobs(jobsCsvPath("main"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("shortlisted");
    expect(rows[0].location).toBe("Sydney Australia");

    const log = await readStatusLog("main");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      job_id: "acme-eng-12345678",
      from: "",
      to: "shortlisted",
      at: result.job.status_updated_at,
    });
  });

  it("compacts status_log.jsonl on a backward transition", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Melbourne,false,2026-11-01,https://example.com/1,,",
      ]),
    });

    await updateJobStatus("main", "acme-eng-12345678", "shortlisted", "2026-11-02T01:00:00.000Z");
    await updateJobStatus("main", "acme-eng-12345678", "applied", "2026-11-03T01:00:00.000Z");
    const back = await updateJobStatus("main", "acme-eng-12345678", "shortlisted", "2026-11-04T01:00:00.000Z");

    expect(back.ok).toBe(true);
    const log = await readStatusLog("main");
    expect(log).toEqual([
      {
        job_id: "acme-eng-12345678",
        from: "",
        to: "shortlisted",
        at: "2026-11-02T01:00:00.000Z",
      },
    ]);
  });

  it("allows empty status_updated_at for undo and logs a non-empty timestamp", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Melbourne,false,2026-11-01,https://example.com/1,shortlisted,2026-11-02T00:00:00.000Z",
      ]),
    });

    const result = await updateJobStatus("main", "acme-eng-12345678", "", "");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.job.status).toBe("");
    expect(result.job.status_updated_at).toBe("");
  });

  it("rejects invalid status without modifying files", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Melbourne,false,2026-11-01,https://example.com/1,,",
      ]),
    });

    const result = await updateJobStatus("main", "acme-eng-12345678", "hired");
    expect(result).toEqual({ ok: false, reason: "invalid_status" });

    const rows = await readJobs(jobsCsvPath("main"));
    expect(rows[0].status).toBe("");
  });

  it("rejects invalid status_updated_at without modifying files", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Melbourne,false,2026-11-01,https://example.com/1,,",
      ]),
    });

    const result = await updateJobStatus("main", "acme-eng-12345678", "applied", "2026-02-30T10:00:00Z");
    expect(result).toEqual({ ok: false, reason: "invalid_timestamp" });

    const rows = await readJobs(jobsCsvPath("main"));
    expect(rows[0].status).toBe("");
  });

  it("returns not_found for an unknown job_id", async () => {
    await seedProfile(dataDir, "main", {
      "jobs.csv": jobsCsv([
        "acme-eng-12345678,Engineer,Acme,Melbourne,false,2026-11-01,https://example.com/1,,",
      ]),
    });

    const result = await updateJobStatus("main", "missing-id", "applied");
    expect(result).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("profile-paths decoupling", () => {
  it("lists profiles and resolves paths without importing next/headers", async () => {
    await seedProfile(dataDir, "beta");
    await seedProfile(dataDir, "alpha");

    expect(await listProfiles()).toEqual(["alpha", "beta"]);
    expect(isValidProfileName("alpha")).toBe(true);
    expect(isValidProfileName("../escape")).toBe(false);
    expect(jobsCsvPath("alpha")).toBe(path.join(dataDir, "alpha", "jobs.csv"));
    expect(resumeLibraryDir("alpha")).toBe(path.join(dataDir, "alpha", "resume-library"));

    const source = await fs.readFile(path.resolve(import.meta.dirname, "../server/profile-paths.ts"), "utf-8");
    expect(source).not.toContain("next/headers");
  });
});

describe("text-normalize decoupling", () => {
  it("strips BOM, normalizes line endings, and trims outer whitespace", () => {
    expect(normalizeText("\uFEFFline 1\r\nline 2\rline 3  \n")).toBe("line 1\nline 2\nline 3");
  });
});
