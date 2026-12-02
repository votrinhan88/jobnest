// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";

const { spawn, isScrapeRunning, scrapeCommand, readConfig, finishListeners, fsMock } = vi.hoisted(() => ({
  finishListeners: [] as Array<(profile: string) => void>,
  fsMock: {
    access: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async (...args: [string, string, string]) => { void args; }),
    appendFile: vi.fn(async (...args: unknown[]) => { void args; }),
    rename: vi.fn(async () => undefined),
    rm: vi.fn(async () => undefined),
    readFile: vi.fn(async () => "{}"),
  },
  readConfig: vi.fn(),
  spawn: vi.fn(),
  isScrapeRunning: vi.fn(),
  scrapeCommand: vi.fn((args: string[]) => ({ command: "uv", commandArgs: ["run", "python", "main.py", ...args] })),
}));
vi.mock("child_process", () => ({ spawn }));
vi.mock("fs/promises", async () => {
  const actual = await vi.importActual<typeof import("fs/promises")>("fs/promises");
  const mocked = { ...actual, ...fsMock };
  return { ...mocked, default: mocked };
});
vi.mock("@/server/profile-paths", () => ({ jobsCsvPath: () => "/tmp/jobs.csv", backfillStatePath: () => "/tmp/backfill_state.json", backfillLogPath: () => "/tmp/backfill.log", listProfiles: vi.fn() }));
vi.mock("@/server/config", () => ({ readConfig }));
vi.mock("@/server/scrape-process", () => ({
  isScrapeRunning,
  scrapeCommand,
  onScrapeFinished: (listener: (profile: string) => void) => finishListeners.push(listener),
}));

import { EventEmitter } from "node:events";
import { fetchDescription, jitterWait, logBackfillEvent, nextBackfillStep, setBackfillRandomSource, stopBackfillForScrape, syncBackfill, type BackfillState } from "@/server/backfill";

const state: BackfillState = { status: "waiting", left: 3, total: 3, done: 0, wait_s: 60, next_at: null, blocked: 0 };
const { addNotification } = vi.hoisted(() => ({ addNotification: vi.fn() }));
vi.mock("@/server/notifications", () => ({ addNotification }));

function childPrinting(line: string) {
  const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter };
  child.stdout = new EventEmitter();
  queueMicrotask(() => {
    child.stdout.emit("data", line);
    child.emit("close", 0);
  });
  return child;
}

beforeEach(() => {
  vi.clearAllMocks();
  isScrapeRunning.mockResolvedValue(false);
  setBackfillRandomSource(() => 0.5);
});

it("logs the last stderr line when the child exits with an error", async () => {
  const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter };
  child.stderr = new EventEmitter();
  spawn.mockImplementationOnce(() => {
    queueMicrotask(() => {
      child.stderr.emit("data", "first\nrate limit response\n");
      child.emit("close", 1);
    });
    return child;
  });
  await expect(fetchDescription("stderr-case", "abc")).resolves.toEqual({ job_id: "abc", status: "error" });
  const content = fsMock.writeFile.mock.calls.find(([target]) => String(target).includes("backfill.log"))?.[1] as string;
  expect(content).toContain('"reason":"rate limit response"');
});

it("writes structured log lines and trims old content above the size cap", async () => {
  fsMock.readFile.mockResolvedValueOnce("old\n".repeat(25_000));
  await logBackfillEvent("alice", { event: "fetch", job_id: "abc", status: "blocked", http_status: 429, wait_s: 60, reason: "HTTP 429" });
  const content = fsMock.writeFile.mock.calls.at(-1)?.[1] as string;
  const last = JSON.parse(content.trim().split("\n").at(-1)!);
  expect(last).toMatchObject({ event: "fetch", job_id: "abc", status: "blocked", http_status: 429, wait_s: 60, reason: "HTTP 429" });
  expect(Buffer.byteLength(content)).toBeLessThanOrEqual(200 * 1024);
});

describe("backfill ladder", () => {
  it("moves up after blocked and down after a completed fetch", () => {
    expect(nextBackfillStep(0, "blocked")).toBe(1);
    expect(nextBackfillStep(3, "blocked")).toBe(3);
    expect(nextBackfillStep(2, "ok")).toBe(0);
    expect(nextBackfillStep(0, "missing")).toBe(0);
    expect(nextBackfillStep(2, "closed")).toBe(0);
    expect(state.wait_s).toBe(60);
  });

  it("caps at the last ladder step", () => {
    expect(nextBackfillStep(0, "ok")).toBe(0);
    expect(nextBackfillStep(3, "blocked")).toBe(3);
  });

  it("applies injectable jitter within thirty percent", () => {
    expect(jitterWait(60, () => 0)).toBe(42);
    expect(jitterWait(60, () => 1)).toBe(78);
    expect(jitterWait(60, () => 0.5)).toBe(60);
  });

  it("fetches one description with flag=value arguments", async () => {
    spawn.mockImplementation(() => childPrinting('{"job_id":"abc","status":"ok"}'));
    await expect(fetchDescription("alice", "abc")).resolves.toEqual({ job_id: "abc", status: "ok" });
    expect(spawn).toHaveBeenCalledWith("uv", ["run", "python", "main.py", "--fetch_description_for=abc", "--save_path=/tmp/jobs.csv"], expect.any(Object));
    expect(addNotification).not.toHaveBeenCalled();
  });

  it("returns closed from the Python fetch command", async () => {
    spawn.mockImplementation(() => childPrinting('{"job_id":"abc","status":"closed","http_status":404,"detail":"HTTP 404"}'));
    await expect(fetchDescription("alice", "abc")).resolves.toEqual({ job_id: "abc", status: "closed" });
  });
});

describe("backfill restart", () => {
  it("reports the number filled once the missing list is empty", async () => {
    vi.useFakeTimers();
    try {
      readConfig.mockResolvedValue({ backfill_descriptions: true });
      spawn
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one","two"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one","two"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"one","status":"ok"}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["two"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"two","status":"missing"}'))
        .mockImplementation(() => childPrinting('{"job_ids":["two"]}'));
      for (const listener of finishListeners) listener("fill-test");
      await vi.advanceTimersByTimeAsync(59_999);
      expect(spawn.mock.calls.some(([, args]) => args.includes("--fetch_description_for=one"))).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const states = fsMock.writeFile.mock.calls
        .filter(([target]) => String(target).includes("backfill_state.json"))
        .map(([, value]) => JSON.parse(value));
      expect(states).toContainEqual(expect.objectContaining({ status: "waiting", total: 2, done: 1, left: 1, wait_s: 60 }));
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(addNotification).toHaveBeenCalledExactlyOnceWith("fill-test", {
        kind: "descriptions-filled", count: 1,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an enabled profile idle until a scrape ends", async () => {
    readConfig.mockResolvedValue({ backfill_descriptions: true });
    spawn.mockImplementation(() => childPrinting('{"job_ids":[]}'));
    await syncBackfill("alice");
    expect(spawn).not.toHaveBeenCalled();

    for (const listener of finishListeners) listener("alice");
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
  });

  it("restarts the active fill wait after an on-demand fetch", async () => {
    vi.useFakeTimers();
    try {
      readConfig.mockResolvedValue({ backfill_descriptions: true });
      spawn
        .mockImplementationOnce(() => childPrinting('{"job_ids":["fill"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"opened","status":"closed"}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["fill"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"fill","status":"ok"}'));
      for (const listener of finishListeners) listener("on-demand");
      await vi.advanceTimersByTimeAsync(15_000);
      await fetchDescription("on-demand", "opened");
      await vi.advanceTimersByTimeAsync(59_999);
      expect(spawn.mock.calls.some(([, args]) => args.includes("--fetch_description_for=fill"))).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(spawn.mock.calls.some(([, args]) => args.includes("--fetch_description_for=fill"))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a job after three errors in one run", async () => {
    vi.useFakeTimers();
    try {
      readConfig.mockResolvedValue({ backfill_descriptions: true });
      spawn
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"one","status":"error","detail":"HTTP 500"}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"one","status":"error","detail":"HTTP 500"}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one"]}'))
        .mockImplementationOnce(() => childPrinting('{"job_id":"one","status":"error","detail":"HTTP 500"}'))
        .mockImplementationOnce(() => childPrinting('{"job_ids":["one"]}'));
      for (const listener of finishListeners) listener("error-limit");
      for (let attempt = 0; attempt < 4; attempt += 1) await vi.advanceTimersByTimeAsync(60_000);
      const fetches = spawn.mock.calls.filter(([, args]) => args.some((arg: string) => arg.startsWith("--fetch_description_for=")));
      expect(fetches).toHaveLength(3);
      const logs = fsMock.writeFile.mock.calls
        .filter(([target]) => String(target).includes("backfill.log"))
        .map(([, content]) => content as string);
      expect(logs.some((content) => content.includes('"try":3'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

it("waits for an active fill child to close", async () => {
  const child = new EventEmitter();
  spawn.mockReturnValueOnce(child);
  const fetch = fetchDescription("drain", "abc");
  await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
  const drained = vi.fn();
  const stopping = stopBackfillForScrape("drain").then(drained);
  await vi.waitFor(() => expect(fsMock.rename).toHaveBeenCalled());
  expect(drained).not.toHaveBeenCalled();
  child.emit("close", 1);
  await Promise.all([stopping, fetch]);
  expect(drained).toHaveBeenCalledOnce();
});

it("cancels the first fetch when filling is turned off", async () => {
  vi.useFakeTimers();
  try {
    readConfig.mockResolvedValue({ backfill_descriptions: true });
    spawn.mockImplementation(() => childPrinting('{"job_ids":["one"]}'));
    for (const listener of finishListeners) listener("disabled");
    await vi.advanceTimersByTimeAsync(1000);
    readConfig.mockResolvedValue({ backfill_descriptions: false });
    await syncBackfill("disabled");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(spawn.mock.calls.some(([, args]) => args.includes("--fetch_description_for=one"))).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("terminates a child that exceeds the wait limit", async () => {
  vi.useFakeTimers();
  try {
    const child = Object.assign(new EventEmitter(), { kill: vi.fn(() => true) });
    spawn.mockReturnValueOnce(child);
    const fetch = fetchDescription("timeout", "abc");
    await vi.advanceTimersByTimeAsync(0);
    const stopping = stopBackfillForScrape("timeout");
    const drained = vi.fn();
    void stopping.then(drained);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(drained).not.toHaveBeenCalled();
    child.emit("close", null);
    await Promise.all([stopping, fetch]);
    expect(drained).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("does not recreate a deleted profile directory when stopping backfill", async () => {
  fsMock.access.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "ENOENT" }));
  await stopBackfillForScrape("deleted-profile");
  expect(fsMock.mkdir).not.toHaveBeenCalled();
  expect(fsMock.writeFile).not.toHaveBeenCalled();
});

it("returns busy for a concurrent fetchDescription before child spawn completes", async () => {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  isScrapeRunning.mockReturnValueOnce(promise).mockResolvedValueOnce(false);
  spawn.mockImplementation(() => childPrinting('{"job_id":"job-1","status":"ok"}'));

  const first = fetchDescription("toctou-case", "job-1");
  const second = await fetchDescription("toctou-case", "job-2");
  expect(second).toEqual({ job_id: "job-2", status: "busy" });
  resolve(false);
  await expect(first).resolves.toEqual({ job_id: "job-1", status: "ok" });
  expect(spawn).toHaveBeenCalledTimes(1);
});

it("cleans up the child entry when spawn emits error without close", async () => {
  const broken = new EventEmitter();
  spawn.mockImplementationOnce(() => {
    queueMicrotask(() => broken.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" })));
    return broken;
  });
  await expect(fetchDescription("spawn-err", "job-1")).resolves.toEqual({ job_id: "job-1", status: "error" });

  spawn.mockImplementationOnce(() => childPrinting('{"job_id":"job-2","status":"ok"}'));
  await expect(fetchDescription("spawn-err", "job-2")).resolves.toEqual({ job_id: "job-2", status: "ok" });
});
