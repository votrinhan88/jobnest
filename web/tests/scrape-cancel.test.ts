// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { makeDataDir, removeDataDir, seedProfile } from "./helpers";

const { spawn, schedule, taskkillResult } = vi.hoisted(() => ({
  spawn: vi.fn(), schedule: vi.fn(), taskkillResult: vi.fn<() => Error | null | undefined>(),
}));
vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  return {
    ...actual,
    spawn,
    execFile: (...args: Parameters<typeof import("child_process").execFile>) => {
      const result = taskkillResult();
      if (result !== undefined) {
        const callback = args.at(-1) as (error: Error | null) => void;
        queueMicrotask(() => callback(result));
        return;
      }
      return (actual.execFile as (...args: unknown[]) => ChildProcess)(...args);
    },
  };
});
vi.mock("node-cron", () => ({ default: { schedule } }));
vi.mock("@/server/backfill", () => ({ stopBackfillForScrape: vi.fn() }));
vi.mock("@/server/config", () => ({
  readConfig: async () => ({
    job: ["dev"], location: [], results_wanted: 10, workers: 1, site_name: [],
    title_exclude: [], exclude_companies: [], companies: [], providers: [],
  }),
}));

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

import { cancelScrape, isScrapeRunning, startScrape } from "@/server/scrape-runner";
import { readScrapeHistory, readScrapeStatus } from "@/server/scrape-status";
import { registerSchedule, unregisterSchedule } from "@/server/scheduler";
import { isProcessAlive, tryReclaimStaleLock } from "@/server/file-ops";
import { POST } from "@/app/api/scrape/cancel/route";
import { setCookies } from "./helpers";

vi.mock("next/headers", async () => (await import("./helpers")).headersMock);

let data: string;
let dir: string;
let child: ChildProcess | undefined;
let profile: string;
let profileNumber = 0;
let descendant: number | undefined;
const csv = "job_id,title\nold,Existing\n";
const files = () => fs.readdir(dir);

beforeEach(async () => {
  vi.clearAllMocks();
  taskkillResult.mockReset();
  profile = `test-profile-${++profileNumber}`;
  data = await makeDataDir();
  dir = await seedProfile(data, profile, { "jobs.csv": csv });
  setCookies({ active_profile: profile });
  child = undefined;
  descendant = undefined;
  const { spawn: realSpawn } = await vi.importActual<typeof import("child_process")>("child_process");
  spawn.mockImplementation((_command, _args, options) => {
    child = realSpawn(process.execPath, ["-e", `
      const { spawn } = require("child_process");
      const fs = require("fs");
      const token = process.env.JOBNEST_SCRAPE_TOKEN;
      const root = process.argv[1];
      const worker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
      worker.on("exit", () => process.exit(0));
      process.on("SIGTERM", () => {});
      for (const suffix of [".lock", ".write.lock"]) {
        fs.writeFileSync(root + "/jobs.csv" + suffix, process.pid + " " + token, { flag: "wx" });
      }
      fs.writeFileSync(root + "/.tmp-" + token + "-unfinished", "partial");
      fs.writeFileSync(root + "/scrape_progress.json", '{"pairs_done":1,"pairs_total":2}');
      fs.writeFileSync(root + "/ready", String(worker.pid));
      setInterval(() => {}, 1000);
    `, dir], { ...options, windowsHide: true });
    return child;
  });
});

afterEach(async () => {
  if (descendant && isProcessAlive(descendant)) process.kill(descendant, "SIGKILL");
  if (child?.pid && isProcessAlive(child.pid)) {
    await new Promise<void>((resolve) => {
      child!.once("exit", () => resolve());
      child!.kill("SIGKILL");
    });
  }
  unregisterSchedule(profile);
  await removeDataDir(data);
});

async function waitForChild() {
  await vi.waitFor(async () => {
    descendant = Number(await fs.readFile(path.join(dir, "ready"), "utf8"));
    expect(Number.isInteger(descendant) && descendant > 0).toBe(true);
    expect(isProcessAlive(descendant)).toBe(true);
  }, { timeout: 15_000, interval: 50 });
}

it("cancels a web process tree before releasing the profile and cleans only its artifacts", async () => {
  await fs.writeFile(path.join(dir, ".tmp-other-run"), "keep");
  await startScrape(profile);
  await waitForChild();
  const parent = child!.pid!;
  const pending = cancelScrape(profile);
  expect(await startScrape(profile)).toEqual({ started: false, reason: "already_running" });
  expect(await files()).toContain("jobs.csv.scrape.lock");
  await expect(pending).resolves.toEqual({ status: "cancelled" });
  expect(isProcessAlive(parent)).toBe(false);
  expect(isProcessAlive(descendant!)).toBe(false);
  expect(await isScrapeRunning(profile)).toBe(false);
  expect(await readScrapeStatus(profile)).toMatchObject({
    status: "cancelled", pid: null, finished_at: expect.any(String),
  });
  expect(await readScrapeHistory(profile)).toHaveLength(1);
  expect(await files()).toContain(".tmp-other-run");
  expect((await files()).filter((name) => name.endsWith(".lock") || name.endsWith("-unfinished") ||
    name === "scrape_progress.json")).toEqual([]);
  expect(await fs.readFile(path.join(dir, "jobs.csv"), "utf8")).toBe(csv);
  await fs.unlink(path.join(dir, "ready"));
  expect(await startScrape(profile)).toEqual({ started: true });
  await waitForChild();
  await cancelScrape(profile);
});

it("preserves a completed atomic replacement when cancellation follows the write", async () => {
  await startScrape(profile);
  await waitForChild();
  const target = path.join(dir, "jobs.csv");
  const replacement = path.join(dir, "completed");
  const merged = csv + "new,Added\n";
  await fs.writeFile(replacement, merged);
  await fs.rename(replacement, target);
  expect(await cancelScrape(profile)).toEqual({ status: "cancelled" });
  expect(await fs.readFile(target, "utf8")).toBe(merged);
});

it("answers 409 for idle profiles and gives a distinct 409 for CLI locks", async () => {
  const idle = await POST();
  expect(idle.status).toBe(409);
  expect(await idle.json()).toEqual({ error: "No scrape is running" });
  await fs.writeFile(path.join(dir, "jobs.csv.lock"), String(process.pid));
  const external = await POST();
  expect(external.status).toBe(409);
  expect(await external.json()).toEqual({ error: "Scrape started outside this server" });
  expect(await files()).toContain("jobs.csv.lock");
});

it("answers 400 without an active profile", async () => {
  await fs.unlink(path.join(dir, "jobs.csv"));
  await fs.rmdir(dir);
  setCookies({});
  expect((await POST()).status).toBe(400);
});

it("answers 500 and keeps the running status and locks if the tree cannot be stopped", async () => {
  await startScrape(profile);
  await waitForChild();
  const kill = process.kill.bind(process);
  taskkillResult.mockReturnValue(new Error("Access denied"));
  const signals = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid < 0 && signal !== 0) throw Object.assign(new Error("Denied"), { code: "EPERM" });
    return kill(pid, signal);
  });
  try {
    const response = await POST();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Could not stop scrape" });
    expect(await readScrapeStatus(profile)).toMatchObject({ status: "running" });
    expect(await files()).toContain("jobs.csv.scrape.lock");
    expect(await startScrape(profile)).toEqual({ started: false, reason: "already_running" });
  } finally {
    taskkillResult.mockReset();
    signals.mockRestore();
    await cancelScrape(profile);
  }
});

it("times out without releasing a live process even if termination was reported as successful", async () => {
  await startScrape(profile);
  await waitForChild();
  taskkillResult.mockReturnValue(null);
  const kill = process.kill.bind(process);
  const signals = vi.spyOn(process, "kill").mockImplementation((pid, signal) =>
    pid < 0 && signal !== 0 ? true : kill(pid, signal));
  vi.useFakeTimers();
  try {
    const pending = cancelScrape(profile);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toEqual({ status: 500, error: "Could not stop scrape" });
    expect(isProcessAlive(child!.pid!)).toBe(true);
    expect(await readScrapeStatus(profile)).toMatchObject({ status: "running" });
    expect(await files()).toContain("jobs.csv.scrape.lock");
  } finally {
    vi.useRealTimers();
    signals.mockRestore();
    taskkillResult.mockReset();
    await cancelScrape(profile);
  }
  expect(await readScrapeStatus(profile)).toMatchObject({ status: "cancelled" });
});

it("keeps a managed write lock while the cancelled writer is being reaped", async () => {
  const token = "test-run";
  const file = path.join(dir, "jobs.csv.write.lock");
  await fs.writeFile(file, `2147483647 ${token}`);
  await fs.writeFile(path.join(dir, "jobs.csv.scrape.lock"), `${process.pid} ${token}`);
  expect(await tryReclaimStaleLock(file, 0)).toBe(false);
  await fs.unlink(path.join(dir, "jobs.csv.scrape.lock"));
  expect(await tryReclaimStaleLock(file, 0)).toBe(true);
});

it("ends a cancelled scheduled run without retrying or recording a failure", async () => {
  schedule.mockReturnValue({ stop: vi.fn() });
  registerSchedule(profile, "0 8 * * *");
  const tick = schedule.mock.calls[0][1];
  await tick();
  await waitForChild();
  const response = await POST();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "cancelled" });
  expect(await readScrapeHistory(profile)).toEqual([expect.objectContaining({ status: "cancelled" })]);
  expect(await isScrapeRunning(profile)).toBe(false);
  expect(spawn).toHaveBeenCalledTimes(1);
});
