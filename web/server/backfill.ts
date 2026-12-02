import "server-only";
import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import { atomicWriteFile, serializeFile } from "@/server/file-ops";
import { backfillLogPath, backfillStatePath, jobsCsvPath } from "@/server/profile-paths";
import { readConfig } from "@/server/config";
import { addNotification } from "@/server/notifications";
import { isScrapeRunning, onScrapeFinished, scrapeCommand } from "@/server/scrape-process";

const LADDER = [60, 120, 300, 600];
const FIRST_FETCH_WAIT_S = 60;
const LOG_LIMIT = 200 * 1024;
let randomSource = () => Math.random();
export type FetchStatus = "ok" | "blocked" | "missing" | "busy" | "skipped" | "closed" | "error";
export type BackfillState = {
  status: "off" | "idle" | "running" | "waiting" | "paused";
  left: number;
  total: number;
  done: number;
  wait_s: number;
  next_at: string | null;
  blocked: number;
};

export function jitterWait(seconds: number, random: () => number = randomSource): number {
  return Math.round(seconds * (0.7 + random() * 0.6));
}

export function setBackfillRandomSource(random: () => number): void {
  randomSource = random;
}

type BackfillLoop = {
  stopped: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  step: number;
  blocked: number;
  running: boolean;
  filled: number;
  total: number;
  pending: Set<string> | null;
  resolved: Set<string>;
  tries: Map<string, number>;
  left: number;
};

const processState = globalThis as typeof globalThis & {
  jobnestBackfill?: {
    loops: Map<string, BackfillLoop>;
    children: Map<string, { child: ReturnType<typeof spawn>; closed: Promise<void> }>;
    stateWrites: Map<string, Promise<void>>;
    fetches: Set<string>;
  };
};
const { loops, children, stateWrites, fetches } = (processState.jobnestBackfill ??= {
  loops: new Map(), children: new Map(), stateWrites: new Map(), fetches: new Set(),
});
const initial = (status: BackfillState["status"] = "off"): BackfillState => ({
  status, left: 0, total: 0, done: 0, wait_s: LADDER[0], next_at: null, blocked: 0,
});

export function nextBackfillStep(step: number, result: FetchStatus): number {
  if (result === "blocked") return Math.min(LADDER.length - 1, step + 1);
  if (result === "ok" || result === "missing" || result === "skipped" || result === "closed") return 0;
  return step;
}

async function writeState(profile: string, state: BackfillState): Promise<void> {
  const target = backfillStatePath(profile);
  const prior = stateWrites.get(profile) ?? Promise.resolve();
  const write = prior.catch(() => {}).then(async () => {
    try {
      await fs.access(path.dirname(target));
    } catch {
      return;
    }
    await atomicWriteFile(target, JSON.stringify({ ...state, pid: process.pid }));
  });
  stateWrites.set(profile, write);
  try {
    await write;
  } finally {
    if (stateWrites.get(profile) === write) stateWrites.delete(profile);
  }
}

export async function readBackfillState(profile: string): Promise<BackfillState> {
  try {
    const { pid, ...state } = JSON.parse(await fs.readFile(backfillStatePath(profile), "utf-8"));
    return pid === process.pid ? { ...initial(), ...state } : initial("idle");
  } catch {
    return initial();
  }
}

function runPython(profile: string, args: string[]): Promise<string> {
  const { command, commandArgs } = scrapeCommand(args);
  const child = spawn(command, commandArgs, {
    cwd: path.resolve(process.cwd(), ".."), windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let cleaned = false;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (children.get(profile)?.child === child) children.delete(profile);
    resolveClosed();
  };
  child.once("close", cleanup);
  child.once("error", cleanup);
  children.set(profile, { child, closed });
  return new Promise((resolve, reject) => {
    let output = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("error", (error) => reject(Object.assign(error, { stderr })));
    child.on("close", (code) => code === 0 ? resolve(output.trim()) : reject(Object.assign(new Error(`Process exited with code ${code}`), { stderr })));
  });
}

export async function logBackfillEvent(profile: string, entry: Record<string, unknown>): Promise<void> {
  try {
    const target = backfillLogPath(profile);
    await serializeFile(target, async () => {
      const line = `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`;
      let prior = "";
      try { prior = await fs.readFile(target, "utf-8"); } catch { /* The log can start empty. */ }
      let contents = prior + line;
      if (Buffer.byteLength(contents, "utf-8") > LOG_LIMIT) {
        const bytes = Buffer.from(contents, "utf-8");
        const tail = bytes.subarray(Math.floor(bytes.length / 2)).toString("utf-8");
        const boundary = tail.indexOf("\n");
        contents = boundary < 0 ? line : tail.slice(boundary + 1);
      }
      await atomicWriteFile(target, contents);
    });
  } catch { /* Log failures must not stop description filling. */ }
}

function lastLine(stderr: string): string {
  return stderr.trim().split(/\r?\n/).filter(Boolean).at(-1)?.slice(0, 240) ?? "";
}

export async function fetchDescription(profile: string, jobId: string): Promise<{ job_id: string; status: FetchStatus }> {
  if (fetches.has(profile) || children.has(profile) || loops.get(profile)?.running) {
    await logBackfillEvent(profile, { event: "fetch", job_id: jobId, status: "busy", http_status: null, wait_s: null, reason: "" });
    return { job_id: jobId, status: "busy" };
  }
  fetches.add(profile);
  try {
    if (await isScrapeRunning(profile) || children.has(profile) || loops.get(profile)?.running) {
      await logBackfillEvent(profile, { event: "fetch", job_id: jobId, status: "busy", http_status: null, wait_s: null, reason: "" });
      return { job_id: jobId, status: "busy" };
    }
    const result = await fetchOne(profile, jobId);
    const loop = loops.get(profile);
    if (loop && !loop.stopped && loop.timer) {
      clearTimeout(loop.timer);
      loop.timer = null;
      await waitForNextFetch(profile, loop, LADDER[0]);
    }
    return { job_id: result.job_id, status: result.status };
  } finally {
    fetches.delete(profile);
  }
}

type FetchResult = { job_id: string; status: FetchStatus; http_status?: number; detail?: string };

async function fetchOne(profile: string, jobId: string, deferLog = false): Promise<FetchResult> {
  try {
    const output = await runPython(profile, [`--fetch_description_for=${jobId}`, `--save_path=${jobsCsvPath(profile)}`]);
    const result = JSON.parse(output) as { job_id: string; status: FetchStatus; http_status?: number; detail?: string };
    const valid = result.job_id === jobId && ["ok", "blocked", "missing", "busy", "skipped", "closed", "error"].includes(result.status);
    if (!valid) {
      if (!deferLog) await logBackfillEvent(profile, { event: "error", job_id: jobId, status: "error", reason: "Invalid fetch result" });
      return { job_id: jobId, status: "error" };
    }
    if (!deferLog) await logBackfillEvent(profile, { event: "fetch", job_id: jobId, status: result.status, http_status: result.http_status ?? null, wait_s: null, reason: result.detail ?? "" });
    return result;
  } catch (error) {
    const stderr = lastLine((error as Error & { stderr?: string }).stderr ?? "");
    if (!deferLog) await logBackfillEvent(profile, { event: "error", job_id: jobId, status: "error", http_status: null, wait_s: null, reason: stderr || (error as Error).message });
    return { job_id: jobId, status: "error" };
  }
}

async function listMissing(profile: string): Promise<string[]> {
  const output = await runPython(profile, ["--list_missing_descriptions", `--save_path=${jobsCsvPath(profile)}`]);
  const result = JSON.parse(output) as { job_ids: string[] };
  if (!Array.isArray(result.job_ids) || result.job_ids.some((id) => typeof id !== "string")) {
    throw new Error("Invalid list of jobs");
  }
  const ids = [...new Set(result.job_ids)];
  return ids;
}

function startBackfill(profile: string): void {
  if (loops.has(profile)) return;
  const loop: BackfillLoop = {
    stopped: false, timer: null, step: 0, blocked: 0, running: false,
    filled: 0, total: 0, pending: null, resolved: new Set(), tries: new Map(), left: 0,
  };
  loops.set(profile, loop);
  void tick(profile, loop);
}

function stopBackfill(profile: string, status: "idle" | "off" = "off"): Promise<void> {
  const loop = loops.get(profile);
  if (loop) {
    loop.stopped = true;
    if (loop.timer) clearTimeout(loop.timer);
    loops.delete(profile);
  }
  return writeState(profile, initial(status));
}

function waitForClose(closed: Promise<void>, milliseconds: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), milliseconds);
    void closed.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

export async function stopBackfillForScrape(profile: string): Promise<void> {
  await stopBackfill(profile, "idle");
  const active = children.get(profile);
  if (!active || await waitForClose(active.closed, 20_000)) return;
  active.child.kill("SIGKILL");
  if (!(await waitForClose(active.closed, 2000))) {
    throw new Error("Description fill process did not exit.");
  }
}

export async function stopBackfillForProfile(profile: string): Promise<void> {
  if (!loops.has(profile) && !children.has(profile)) return;
  await stopBackfillForScrape(profile);
}

export async function syncBackfill(profile: string): Promise<void> {
  if (!(await readConfig(profile)).backfill_descriptions) await stopBackfill(profile);
}

function loopState(loop: BackfillLoop, status: BackfillState["status"]): BackfillState {
  return {
    status,
    left: loop.left,
    total: loop.total,
    done: loop.total - (loop.pending?.size ?? 0),
    blocked: loop.blocked,
    wait_s: LADDER[loop.step],
    next_at: null,
  };
}

async function waitForNextFetch(
  profile: string,
  loop: BackfillLoop,
  baseWait = LADDER[loop.step],
  logEntry: Record<string, unknown> = { event: "fetch", status: "waiting", http_status: null, reason: "" },
): Promise<void> {
  const seconds = jitterWait(baseWait);
  const state = loopState(loop, loop.step === LADDER.length - 1 ? "paused" : "waiting");
  state.wait_s = seconds;
  state.next_at = new Date(Date.now() + seconds * 1000).toISOString();
  await writeState(profile, state).catch((error) => console.error("Could not save description fill state", error));
  await logBackfillEvent(profile, { ...logEntry, wait_s: seconds });
  if (!loop.stopped) {
    loop.timer = setTimeout(() => {
      loop.timer = null;
      void tick(profile, loop);
    }, seconds * 1000);
  }
}

async function tick(profile: string, loop: BackfillLoop): Promise<void> {
  if (loop.stopped || loop.running) return;
  loop.running = true;
  try {
    const config = await readConfig(profile);
    if (loop.stopped) return;
    if (!config.backfill_descriptions) {
      await stopBackfill(profile);
      return;
    }
    const scraping = await isScrapeRunning(profile);
    if (loop.stopped) return;
    if (scraping || children.has(profile)) {
      await waitForNextFetch(profile, loop);
      return;
    }

    const ids = (await listMissing(profile)).filter((id) => !loop.resolved.has(id));
    if (loop.stopped) return;
    loop.left = ids.length;
    const missing = new Set(ids);
    const firstScan = loop.pending === null;
    const pending = loop.pending ?? missing;
    if (firstScan) {
      loop.pending = pending;
      loop.total = pending.size;
    } else {
      for (const id of pending) {
        if (!missing.has(id)) pending.delete(id);
      }
    }

    if (ids.length === 0) {
      await logBackfillEvent(profile, { event: "list", status: "ok", count: 0, wait_s: null, http_status: null, reason: "" });
      if (loop.filled > 0) {
        await addNotification(profile, { kind: "descriptions-filled", count: loop.filled });
        loop.filled = 0;
      }
      if (loop.stopped) return;
      await writeState(profile, loopState(loop, "idle"));
      if (!loop.stopped) loops.delete(profile);
      return;
    }
    if (firstScan) {
      await waitForNextFetch(profile, loop, FIRST_FETCH_WAIT_S, { event: "list", status: "ok", count: ids.length, http_status: null, reason: "" });
      return;
    }

    await logBackfillEvent(profile, { event: "list", status: "ok", count: ids.length, wait_s: 0, http_status: null, reason: "" });
    await writeState(profile, loopState(loop, "running"));
    if (loop.stopped) return;
    const result = await fetchOne(profile, ids[0], true);
    const { status } = result;
    if (loop.stopped) return;
    if (status === "ok") loop.filled += 1;
    if (status === "blocked") loop.blocked += 1;
    if (status === "ok" || status === "missing" || status === "skipped" || status === "closed") {
      pending.delete(ids[0]);
      loop.resolved.add(ids[0]);
      loop.left -= 1;
    }
    let tryCount: number | undefined;
    if (status === "error") {
      tryCount = (loop.tries.get(ids[0]) ?? 0) + 1;
      loop.tries.set(ids[0], tryCount);
      if (tryCount >= 3) {
        pending.delete(ids[0]);
        loop.resolved.add(ids[0]);
        loop.left -= 1;
      }
    }
    loop.step = nextBackfillStep(loop.step, status);
    await waitForNextFetch(profile, loop, LADDER[loop.step], {
      event: "fetch", job_id: ids[0], status, http_status: result.http_status ?? null, reason: result.detail ?? "", ...(tryCount ? { try: tryCount } : {}),
    });
  } catch (error) {
    const stderr = lastLine((error as Error & { stderr?: string }).stderr ?? "");
    await logBackfillEvent(profile, { event: "error", status: "error", http_status: null, wait_s: null, reason: stderr || (error as Error).message });
    if (!loop.stopped) await waitForNextFetch(profile, loop);
  } finally {
    loop.running = false;
  }
}

onScrapeFinished(startBackfill);
