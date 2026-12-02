import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeDataDir, removeDataDir, seedProfile } from "@/tests/helpers";
import { appendScrapeHistory, readScrapeHistory, readScrapeStatus, type ScrapeStatus, writeScrapeStatus } from "@/server/scrape-status";
import { readScrapeRun } from "@/server/scrape-run";

describe("scrape-history", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await makeDataDir();
    await seedProfile(dir, "alice");
  });

  afterEach(async () => {
    await removeDataDir(dir);
  });

  describe("scrape history", () => {
    it("keeps only the last 10 runs, newest first", async () => {
      for (let i = 1; i <= 12; i++) {
        await appendScrapeHistory("alice", { status: "done", started_at: `run-${i}` } as unknown as ScrapeStatus);
      }
      const history = await readScrapeHistory("alice");
      expect(history).toHaveLength(10);
      expect((history[0] as unknown as { started_at: string }).started_at).toBe("run-12");
      expect((history[9] as unknown as { started_at: string }).started_at).toBe("run-3");
    });

    it("serializes concurrent writeScrapeStatus updates without losing fields", async () => {
      await writeScrapeStatus("alice", { status: "running", pid: null });
      await Promise.all([
        writeScrapeStatus("alice", { pid: 1234 }),
        writeScrapeStatus("alice", { status: "error", error: "boom" }),
      ]);
      const final = await readScrapeStatus("alice");
      expect(final.status).toBe("error");
      expect(final.error).toBe("boom");
      expect(final.pid).toBe(1234);
    });
  });
});

describe("scrape-run", () => {
  let dataDir: string;
  
  beforeEach(async () => {
    dataDir = await makeDataDir();
  });
  
  afterEach(async () => {
    await removeDataDir(dataDir);
  });
  
  describe("readScrapeRun", () => {
    it("reads the report for a profile", async () => {
      const report = {
        started_at: "2026-11-04T08:00:00Z",
        finished_at: "2026-11-04T08:01:00Z",
        new_jobs: 3,
        total_jobs: 10,
        sources: [
          {
            site: "linkedin",
            attempts: 1,
            succeeded: 1,
            failed: 0,
            skipped: 0,
            jobs: 5,
            duration_ms: 1200,
            error: null,
          },
        ],
      };
      await seedProfile(dataDir, "alice", {
        "scrape_run.json": JSON.stringify(report),
      });
  
      await expect(readScrapeRun("alice")).resolves.toEqual(report);
    });
  
    it("returns null when the report is missing", async () => {
      await seedProfile(dataDir, "alice");
  
      await expect(readScrapeRun("alice")).resolves.toBeNull();
    });
  
    it("returns null when the report is not valid JSON", async () => {
      await seedProfile(dataDir, "alice", { "scrape_run.json": "not json" });
  
      await expect(readScrapeRun("alice")).resolves.toBeNull();
    });
  
    it("returns null when the source list is missing", async () => {
      await seedProfile(dataDir, "alice", {
        "scrape_run.json": JSON.stringify({ new_jobs: 1, total_jobs: 1 }),
      });
  
      await expect(readScrapeRun("alice")).resolves.toBeNull();
    });
  });
});
