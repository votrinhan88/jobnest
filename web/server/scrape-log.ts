import "server-only";
import fs from "fs/promises";
import { scrapeLogPath } from "@/server/profile";

export function readScrapeLog(profile: string): Promise<string> {
  return fs.readFile(scrapeLogPath(profile), "utf-8");
}

export async function readNewJobs(profile: string): Promise<number> {
  const log = await readScrapeLog(profile).catch(() => "");
  const matches = Array.from(log.matchAll(/^Appended: (\d+) new jobs \(\d+ total\)$/gm));
  return Number(matches.at(-1)?.[1] ?? 0);
}
