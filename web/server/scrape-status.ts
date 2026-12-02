import "server-only";
import fs from "fs/promises";
import path from "node:path";
import { atomicWriteFile, serializeFile } from "./file-ops";
import { profileDir, scrapeStatusPath, scrapeHistoryPath } from "./profile-paths";
import type { ScrapeStatus } from "@/shared/types/scrape-status";

export type { ScrapeStatus, ScrapeStatusValue, SourceRunStatus } from "@/shared/types/scrape-status";

const IDLE: ScrapeStatus = {
  status: "idle",
  started_at: null,
  finished_at: null,
  new_jobs: null,
  total_jobs: null,
  error: null,
  pid: null,
  source_runs: [],
};

export async function readScrapeStatus(profile: string): Promise<ScrapeStatus> {
  try {
    const raw = await fs.readFile(scrapeStatusPath(profile), "utf-8");
    const data = JSON.parse(raw);
    return {
      ...IDLE,
      ...data,
      source_runs: data && Array.isArray(data.source_runs) ? data.source_runs : [],
    };
  } catch {
    return { ...IDLE };
  }
}

export async function readScrapeProgress(profile: string): Promise<{ pairs_done: number; pairs_total: number }> {
  try {
    const { pairs_done, pairs_total } = JSON.parse(
      await fs.readFile(path.join(profileDir(profile), "scrape_progress.json"), "utf-8"),
    );
    if (Number.isSafeInteger(pairs_done) && Number.isSafeInteger(pairs_total) &&
      pairs_done >= 0 && pairs_total >= pairs_done) {
      return { pairs_done, pairs_total };
    }
  } catch {
    // The first progress record may still be pending.
  }
  return { pairs_done: 0, pairs_total: 0 };
}

export async function writeScrapeStatus(
  profile: string,
  status: Partial<ScrapeStatus>
): Promise<void> {
  const file = scrapeStatusPath(profile);
  await serializeFile(file, async () => {
    const current = await readScrapeStatus(profile);
    await atomicWriteFile(file, JSON.stringify({ ...current, ...status }, null, 2));
  });
}

const HISTORY_MAX = 10;

export async function readScrapeHistory(profile: string): Promise<ScrapeStatus[]> {
  try {
    const raw = await fs.readFile(scrapeHistoryPath(profile), "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function appendScrapeHistory(profile: string, entry: ScrapeStatus): Promise<void> {
  const file = scrapeHistoryPath(profile);
  await serializeFile(file, async () => {
    const history = await readScrapeHistory(profile);
    history.unshift(entry);
    await atomicWriteFile(file, JSON.stringify(history.slice(0, HISTORY_MAX), null, 2));
  });
}

export async function readScrapeStatusWithProgress(profile: string) {
  const status = await readScrapeStatus(profile);
  const progress = status.status === "cancelled"
    ? { pairs_done: 0, pairs_total: 0 }
    : await readScrapeProgress(profile);
  return { ...status, ...progress };
}
