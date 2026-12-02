import "server-only";
import type { ChildProcess } from "child_process";
import { existsSync, readFileSync, statSync } from "fs";
import path from "path";
import { isProcessAlive } from "@/server/file-ops";
import { jobsCsvPath } from "@/server/profile";
import { readScrapeStatus } from "@/server/scrape-status";

export const REPO_ROOT = path.resolve(process.cwd(), "..");
const PYTHONW = path.join(REPO_ROOT, ".venv", "Scripts", "pythonw.exe");
export const CORRUPT_LOCK_GRACE_MS = 5_000;

export type CancelResult = { status: "cancelled" } | { status: 409 | 500; error: string };

export type ActiveRun = {
  child: ChildProcess;
  token: string;
  savePath: string;
  closed?: boolean;
  finishing?: boolean;
  cancelRequested?: boolean;
  cancellation?: Promise<CancelResult>;
  windowsTreeTerminated?: boolean;
};
const processState = globalThis as typeof globalThis & {
  jobnestActiveScrapes?: Set<string>;
  jobnestScrapeChildren?: Map<string, ActiveRun>;
  jobnestFinishListeners?: Array<(profile: string) => void>;
};
export const activeProfiles = (processState.jobnestActiveScrapes ??= new Set());
export const activeRuns = (processState.jobnestScrapeChildren ??= new Map());
export const finishListeners = (processState.jobnestFinishListeners ??= []);

export function scrapeCommand(args: string[]) {
  // pythonw is a GUI subsystem binary, so Windows never allocates a console for it.
  if (process.platform === "win32" && existsSync(PYTHONW)) {
    return { command: PYTHONW, commandArgs: ["main.py", ...args] };
  }
  return { command: "uv", commandArgs: ["run", "python", "main.py", ...args] };
}

export function onScrapeFinished(listener: (profile: string) => void): void {
  if (!finishListeners.includes(listener)) finishListeners.push(listener);
}

export function isLockHeld(lockPath: string): boolean {
  let raw: string;
  try {
    raw = readFileSync(lockPath, "utf-8").trim();
  } catch {
    return false;
  }
  const pid = Number(raw.split(" ")[0]);
  if (Number.isInteger(pid) && pid > 0) return isProcessAlive(pid);
  try {
    return Date.now() - statSync(lockPath).mtimeMs < CORRUPT_LOCK_GRACE_MS;
  } catch {
    return false;
  }
}

export async function isScrapeRunning(profile: string): Promise<boolean> {
  if (activeProfiles.has(profile) || activeRuns.has(profile)) return true;
  if (isLockHeld(`${jobsCsvPath(profile)}.lock`)) return true;
  const current = await readScrapeStatus(profile);
  return activeProfiles.has(profile) || activeRuns.has(profile) || (current.status === "running" && typeof current.pid === "number" && isProcessAlive(current.pid));
}
