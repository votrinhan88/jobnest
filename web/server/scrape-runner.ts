import "server-only";
import { repoRoot } from "@/server/repo-root";
import { execFile, spawn } from "child_process";
import { randomUUID } from "crypto";
import fs from "fs/promises";
import { openSync, closeSync, writeFileSync, readFileSync, existsSync, unlinkSync, statSync } from "fs";
import path from "path";
import { isProcessAlive } from "@/server/file-ops";
import { dataDir, jobsCsvPath, profileDir, scrapeLogPath } from "@/server/profile-paths";
import { readConfig } from "@/server/config";
import { addNotification } from "@/server/notifications";
import {
  activeProfiles,
  activeRuns,
  CORRUPT_LOCK_GRACE_MS,
  finishListeners,
  isLockHeld,
  isScrapeRunning,
  scrapeCommand,
  type ActiveRun,
  type CancelResult,
} from "@/server/scrape-process";
import { readScrapeRun } from "@/server/scrape-run";
import {
  writeScrapeStatus,
  readScrapeStatus,
  appendScrapeHistory,
  type ScrapeStatus,
} from "@/server/scrape-status";

export { isScrapeRunning } from "@/server/scrape-process";

const STOP_TIMEOUT_MS = 10_000;
const TERM_GRACE_MS = 500;

const processState = globalThis as typeof globalThis & {
  jobnestActiveRunLocks?: Map<string, string>;
};
const activeRunLocks = (processState.jobnestActiveRunLocks ??= new Map());

export type StartScrapeResult =
  | { started: true }
  | { started: false; reason: "already_running" }
  | { started: false; reason: "no_keywords" };

type ScrapeOverrides = Partial<Pick<Awaited<ReturnType<typeof readConfig>>, "job" | "location" | "results_wanted">>;

interface StartScrapeOptions {
  overrides?: ScrapeOverrides;
  keepAlive?: boolean;
}

type FinalStatus = Partial<ScrapeStatus>;

export async function startScrape(profile: string, options: StartScrapeOptions = {}): Promise<StartScrapeResult> {
  if (activeProfiles.has(profile) || activeRuns.has(profile)) return { started: false, reason: "already_running" };
  activeProfiles.add(profile);
  try {
    return await startScrapeClaimed(profile, options);
  } catch (error) {
    activeProfiles.delete(profile);
    throw error;
  }
}

async function startScrapeClaimed(profile: string, { overrides, keepAlive }: StartScrapeOptions): Promise<StartScrapeResult> {
  const savePath = jobsCsvPath(profile);
  if (isLockHeld(`${savePath}.lock`)) {
    activeProfiles.delete(profile);
    return { started: false, reason: "already_running" };
  }
  const current = await readScrapeStatus(profile);
  if (current.status === "running" && typeof current.pid === "number" && isProcessAlive(current.pid)) {
    activeProfiles.delete(profile);
    return { started: false, reason: "already_running" };
  }

  const config = { ...await readConfig(profile), ...overrides };
  if (config.job.length === 0) {
    activeProfiles.delete(profile);
    return { started: false, reason: "no_keywords" };
  }

  const boards = config.companies.filter((entry) => config.providers.includes(entry.split(":")[0]));
  const args = buildArgs(config, savePath, boards);

  const lockPath = `${savePath}.scrape.lock`;
  const token = randomUUID();
  let lockFd: number | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      lockFd = openSync(lockPath, "wx");
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (attempt < 2 && reclaimStaleLock(lockPath)) continue;
      activeProfiles.delete(profile);
      return { started: false, reason: "already_running" };
    }
  }
  if (lockFd === undefined) {
    activeProfiles.delete(profile);
    return { started: false, reason: "already_running" };
  }
  try {
    writeFileSync(lockFd, `${process.pid} ${token}`);
  } catch (error) {
    closeSync(lockFd);
    unlinkSync(lockPath);
    throw error;
  }
  closeSync(lockFd);
  activeRunLocks.set(profile, lockPath);

  const logPath = scrapeLogPath(profile);
  let logFd: number;
  try {
    const { stopBackfillForScrape } = await import("@/server/backfill");
    await stopBackfillForScrape(profile);
    const progressPath = path.join(path.dirname(savePath), "scrape_progress.json");
    try {
      unlinkSync(progressPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    writeFileSync(logPath, "");
    logFd = openSync(logPath, "a");
  } catch (error) {
    releaseRunLock(profile);
    throw error;
  }

  try {
    await writeScrapeStatus(profile, {
      status: "running",
      pid: null,
      started_at: new Date().toISOString(),
      finished_at: null,
      new_jobs: null,
      total_jobs: null,
      error: null,
      source_runs: [],
      sources: [...config.site_name, ...boards],
    });
  } catch (error) {
    closeSync(logFd);
    releaseRunLock(profile);
    throw error;
  }

  const { command, commandArgs } = scrapeCommand(args);

  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(command, commandArgs, {
      cwd: repoRoot(),
      detached: true,
      // A detached child gets its own console on Windows, which pops up a command window.
      windowsHide: true,
      stdio: ["ignore", logFd, logFd],
      env: { ...process.env, PYTHONUNBUFFERED: "1", JOBNEST_SCRAPE_TOKEN: token },
    });
  } catch (error) {
    closeSync(logFd);
    releaseRunLock(profile);
    throw error;
  }
  closeSync(logFd);

  const run: ActiveRun = { child, token, savePath };
  activeRuns.set(profile, run);

  // A failed spawn emits both "error" and "close".
  const finish = async (final: FinalStatus) => {
    try {
      await finishRun(profile, final);
    } catch (error) {
      console.error("Could not finish scrape run", error);
    } finally {
      releaseRunLock(profile);
    }
  };

  child.on("error", async (err) => {
    if (run.finishing || run.cancelRequested) return;
    run.finishing = true;
    await finish({
      status: "error",
      finished_at: new Date().toISOString(),
      error: `Process could not start: ${err.message}`,
    });
  });

  child.on("close", async (code) => {
    run.closed = true;
    if (run.finishing || run.cancelRequested) return;
    run.finishing = true;
    try {
      if (code === 0) {
        const report = await readScrapeRun(profile);
        const sourceRuns = report?.sources ?? [];
        const allFailed =
          sourceRuns.length > 0 &&
          sourceRuns.every((run) => run.attempts > 0 && run.failed === run.attempts);
        const final: FinalStatus = {
          status: allFailed ? "error" : "done",
          finished_at: new Date().toISOString(),
          new_jobs: report?.new_jobs ?? null,
          total_jobs: report?.total_jobs ?? null,
          source_runs: sourceRuns,
          error: allFailed ? "All sources failed. See the source table." : null,
        };
        await finish(final);
      } else {
        await finish({ status: "error", finished_at: new Date().toISOString(), error: `Process exited with code ${code}` });
      }
    } catch (error) {
      console.error("Scrape close handler failed", error);
      releaseRunLock(profile);
    }
  });

  try {
    if (!run.finishing) await writeScrapeStatus(profile, { pid: child.pid ?? null });
  } finally {
    activeProfiles.delete(profile);
  }

  if (!keepAlive) child.unref();

  return { started: true };
}

export async function cancelScrape(profile: string): Promise<CancelResult> {
  const run = activeRuns.get(profile);
  if (!run || run.finishing || !run.child.pid) {
    const external = !run && (isLockHeld(`${jobsCsvPath(profile)}.lock`) ||
      (!activeProfiles.has(profile) && (isLockHeld(`${jobsCsvPath(profile)}.scrape.lock`) || await isScrapeRunning(profile))));
    return { status: 409, error: external ? "Scrape started outside this server" : "No scrape is running" };
  }
  if (run.cancellation) return run.cancellation;
  run.cancelRequested = true;
  run.cancellation = cancelRun(profile, run, run.child.pid).finally(() => {
    run.cancellation = undefined;
  });
  return run.cancellation;
}

async function cancelRun(profile: string, run: ActiveRun, pid: number): Promise<CancelResult> {
  if (!(await stopProcessTree(run, pid))) {
    return { status: 500, error: "Could not stop scrape" };
  }
  try {
    await cleanCancelledRun(run);
    await finishRun(profile, {
      status: "cancelled",
      finished_at: new Date().toISOString(),
      pid: null,
      error: null,
    });
    releaseRunLock(profile);
    return { status: "cancelled" };
  } catch (error) {
    console.error("Could not finalize cancelled scrape", error);
    return { status: 500, error: "Could not finalize cancellation" };
  }
}

async function waitUntil(check: () => boolean, deadline: number): Promise<boolean> {
  while (!check()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await new Promise((resolve) => setTimeout(resolve, Math.min(50, remaining)));
  }
  return true;
}

function processGroupExists(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function stopProcessTree(run: ActiveRun, pid: number): Promise<boolean> {
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  try {
    if (process.platform === "win32") {
      if (!run.closed && run.child.exitCode === null && run.child.signalCode === null) {
        await new Promise<void>((resolve, reject) => {
          execFile("taskkill", ["/PID", String(pid), "/T", "/F"], {
            windowsHide: true, timeout: STOP_TIMEOUT_MS,
          }, (error) => error ? reject(error) : resolve());
        });
        run.windowsTreeTerminated = true;
      }
      if (!run.windowsTreeTerminated) return false;
      return await waitUntil(() => {
        if (!run.closed) return false;
        const writer = ownedLockPid(`${run.savePath}.lock`, run.token);
        return writer === null || !isProcessAlive(writer);
      }, deadline);
    }

    const stopped = () => run.closed === true && !processGroupExists(pid);
    if (processGroupExists(pid)) {
      try {
        process.kill(-pid, "SIGTERM");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
    if (await waitUntil(stopped, Date.now() + TERM_GRACE_MS)) return true;
    try {
      process.kill(-pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
    return await waitUntil(stopped, deadline);
  } catch {
    return false;
  }
}

function ownedLockPid(lockPath: string, token: string): number | null {
  try {
    const [pid, ownerToken] = readFileSync(lockPath, "utf-8").trim().split(" ");
    return ownerToken === token ? Number(pid) : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function cleanCancelledRun({ savePath, token }: ActiveRun): Promise<void> {
  const dir = path.dirname(savePath);
  const prefix = `.tmp-${token}-`;
  for (const folder of new Set([dir, dataDir()])) {
    const entries = await fs.readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      if (entry.startsWith(prefix)) await fs.rm(path.join(folder, entry), { force: true });
    }
  }

  const writeLock = `${savePath}.write.lock`;
  if (ownedLockPid(writeLock, token) !== null) await fs.rm(writeLock, { force: true });

  const scrapeLock = `${savePath}.lock`;
  if (ownedLockPid(scrapeLock, token) !== null) {
    await fs.rm(path.join(dir, "scrape_progress.json"), { force: true });
    await fs.rm(scrapeLock, { force: true });
  }
}

function reclaimStaleLock(lockPath: string): boolean {
  const recoverPath = `${lockPath}.recover`;
  let recoverFd: number;
  try {
    recoverFd = openSync(recoverPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      try {
        if (Date.now() - statSync(recoverPath).mtimeMs >= CORRUPT_LOCK_GRACE_MS) {
          unlinkSync(recoverPath);
        }
      } catch {}
    }
    return false;
  }
  try {
    let raw: string;
    try {
      raw = readFileSync(lockPath, "utf-8").trim();
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
    const pid = Number(raw.split(" ")[0]);
    if (Number.isInteger(pid) && pid > 0) {
      if (isProcessAlive(pid)) return false;
    } else {
      try {
        if (Date.now() - statSync(lockPath).mtimeMs < CORRUPT_LOCK_GRACE_MS) return false;
      } catch {
        return false;
      }
    }
    try {
      unlinkSync(lockPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
    }
    return true;
  } finally {
    closeSync(recoverFd);
    try {
      unlinkSync(recoverPath);
    } catch {}
  }
}

async function finishRun(profile: string, final: FinalStatus): Promise<void> {
  // A profile deleted or renamed mid-run must not have its folder recreated by a late write.
  if (!existsSync(profileDir(profile))) return;
  await writeScrapeStatus(profile, final);
  await appendScrapeHistory(profile, await readScrapeStatus(profile));
  try {
    if (final.status === "done") {
      await addNotification(profile, { kind: "scrape-finished", status: "done" });
    } else if (final.status === "error") {
      const reason = final.error?.split(/[:.]/, 1)[0] || "Scrape failed";
      await addNotification(profile, { kind: "scrape-finished", status: "error", reason });
    }
  } catch (error) {
    console.error("Could not save scrape notification", error);
  }
  for (const listener of finishListeners) listener(profile);
}

function releaseRunLock(profile: string): void {
  const lockPath = activeRunLocks.get(profile);
  if (!lockPath) return;
  activeRuns.delete(profile);
  activeRunLocks.delete(profile);
  try {
    unlinkSync(lockPath);
  } catch {
    return;
  }
}

function pushValues(args: string[], flag: string, values: string[]): void {
  for (const value of values) args.push(`--${flag}=${value}`);
}

function buildArgs(config: Awaited<ReturnType<typeof readConfig>>, savePath: string, boards: string[]): string[] {
  const args: string[] = [];

  pushValues(args, "job", config.job);
  pushValues(args, "location", config.location);
  args.push(`--results_wanted=${config.results_wanted}`);
  pushValues(args, "site_name", config.site_name);
  args.push(`--workers=${config.workers}`);
  pushValues(args, "title_exclude", config.title_exclude);
  pushValues(args, "exclude_companies", config.exclude_companies);
  pushValues(args, "company", boards);
  args.push("--fetch_description");
  args.push(`--save_path=${savePath}`);

  return args;
}
