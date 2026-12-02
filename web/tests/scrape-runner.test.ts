// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { spawn, readScrapeStatus, writeScrapeStatus, appendScrapeHistory, readConfig, readScrapeRun, existsSync, openSync, readFileSync, unlinkSync } =
  vi.hoisted(() => ({
    spawn: vi.fn(),
    readScrapeStatus: vi.fn(),
    writeScrapeStatus: vi.fn(),
    appendScrapeHistory: vi.fn(),
    readConfig: vi.fn(),
    readScrapeRun: vi.fn(),
    existsSync: vi.fn(),
    readFileSync: vi.fn(() => ""),
    unlinkSync: vi.fn(),
    openSync: vi.fn((file?: string, flags?: string) => {
      void file;
      void flags;
      return 3;
    }),
  }));

vi.mock("child_process", () => ({ spawn }));
vi.mock("fs", async () => {
  const actual = await vi.importActual<typeof import("fs")>("fs");
  return {
    ...actual,
    openSync,
    closeSync: vi.fn(),
    unlinkSync,
    writeFileSync: vi.fn(),
    readFileSync,
    existsSync,
  };
});
vi.mock("@/server/scrape-status", () => ({
  readScrapeStatus,
  writeScrapeStatus,
  appendScrapeHistory,
}));
vi.mock("@/server/config", () => ({ readConfig }));
vi.mock("@/server/scrape-run", () => ({ readScrapeRun }));
vi.mock("@/server/profile-paths", () => ({
  profileDir: (p: string) => `/data/${p}`,
  jobsCsvPath: (p: string) => `/custom-data/${p}/jobs.csv`,
  scrapeLogPath: (p: string) => `/data/${p}/scrape.log`,
}));

const { stopBackfillForScrape } = vi.hoisted(() => ({ stopBackfillForScrape: vi.fn() }));
vi.mock("@/server/backfill", () => ({ stopBackfillForScrape }));

import { startScrape } from "@/server/scrape-runner";

const { addNotification } = vi.hoisted(() => ({ addNotification: vi.fn() }));
vi.mock("@/server/notifications", () => ({ addNotification }));

const CONFIG = {
  job: ["dev"],
  location: ["Paris"],
  results_wanted: 20,
  site_name: ["linkedin"],
  workers: 4,
  title_exclude: [],
  exclude_companies: [],
  companies: [],
  providers: ["greenhouse", "lever", "ashby", "workday"],
  schedule: null,
};

let killSpy: ReturnType<typeof vi.spyOn>;

function fakeChild(pid: number | null = 4242) {
  const on = vi.fn();
  spawn.mockReturnValue({ on, unref: vi.fn(), pid: pid ?? undefined });
  return on;
}

function handler(on: ReturnType<typeof vi.fn>, event: string) {
  return on.mock.calls.find(([name]) => name === event)?.[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  openSync.mockImplementation(() => 3);
  readFileSync.mockImplementation(() => "");
  readConfig.mockResolvedValue({ ...CONFIG });
  readScrapeRun.mockResolvedValue(null);
  existsSync.mockReturnValue(true);
  killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
  fakeChild();
});

afterEach(async () => {
  const child = spawn.mock.results.at(-1)?.value;
  if (child) await handler(child.on, "close")(0);
  killSpy.mockRestore();
});

describe("startScrape", () => {
  it("uses per-run overrides and can keep the child referenced until it finishes", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const result = await startScrape("alice", {
      overrides: { job: ["engineer"], location: ["Sydney"], results_wanted: 12 },
      keepAlive: true,
    });
    expect(result).toEqual({ started: true });
    expect(spawn.mock.calls[0][1]).toEqual(expect.arrayContaining([
      "--job=engineer", "--location=Sydney", "--results_wanted=12", "--site_name=linkedin",
    ]));
    expect(spawn.mock.results[0].value.unref).not.toHaveBeenCalled();
  });

  it("refuses to start when a scrape is already running", async () => {
    readScrapeStatus.mockResolvedValue({ status: "running", pid: 4242 });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: false, reason: "already_running" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("spawns the scrape process and marks the status as running", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: true });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0][1]).toEqual(
      expect.arrayContaining(["main.py", "--job=dev"])
    );
    expect(writeScrapeStatus).toHaveBeenCalledWith(
      "alice",
      expect.objectContaining({ status: "running" })
    );
  });

  it("keeps option-like config values inside their option argument", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({ ...CONFIG, job: ["--overwrite"] });
    await startScrape("alice");
    expect(spawn.mock.calls[0][1]).toContain("--job=--overwrite");
  });

  it("sends every value as its own flag=value argument", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({ ...CONFIG, job: ["dev", "--overwrite", "ops"] });
    await startScrape("alice");
    const args = spawn.mock.calls[0][1] as string[];
    expect(args).toEqual(expect.arrayContaining(["--job=dev", "--job=--overwrite", "--job=ops"]));
    expect(args).not.toContain("ops");
  });

  it.skipIf(process.platform !== "win32")(
    "runs the venv pythonw on Windows so no console window opens",
    async () => {
      readScrapeStatus.mockResolvedValue({ status: "idle" });
      await startScrape("alice");
      const [command, args, options] = spawn.mock.calls[0];
      expect(command).toMatch(/pythonw\.exe$/);
      expect(args[0]).toBe("main.py");
      expect(options).toEqual(
        expect.objectContaining({ detached: true, windowsHide: true })
      );
    }
  );

  it.skipIf(process.platform !== "win32")(
    "falls back to uv when the venv pythonw is missing",
    async () => {
      readScrapeStatus.mockResolvedValue({ status: "idle" });
      existsSync.mockReturnValue(false);
      await startScrape("alice");
      const [command, args] = spawn.mock.calls[0];
      expect(command).toBe("uv");
      expect(args.slice(0, 3)).toEqual(["run", "python", "main.py"]);
    }
  );

  it("saves jobs to the profile jobs.csv path", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    await startScrape("alice");
    const args: string[] = spawn.mock.calls[0][1];
    expect(args).toContain("--save_path=/custom-data/alice/jobs.csv");
  });

  it("passes the company boards to the scraper", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({ ...CONFIG, companies: ["greenhouse:gitlab:GitLab"] });
    await startScrape("alice");
    const args: string[] = spawn.mock.calls[0][1];
    expect(args).toContain("--company=greenhouse:gitlab:GitLab");
  });

  it("omits the company flag when no board is set", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    await startScrape("alice");
    expect(spawn.mock.calls[0][1]).not.toContain("--company");
  });

  it("always asks for job descriptions", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    await startScrape("alice");
    expect(spawn.mock.calls[0][1]).toContain("--fetch_description");
  });

  it("marks the run as failed when the process cannot start", async () => {
    readScrapeStatus.mockResolvedValueOnce({ status: "idle" });
    const on = fakeChild();
    await startScrape("alice");

    readScrapeStatus.mockResolvedValue({ status: "error" });
    const onError = handler(on, "error");
    expect(onError).toBeTypeOf("function");
    await onError(new Error("spawn uv ENOENT"));

    expect(writeScrapeStatus).toHaveBeenLastCalledWith(
      "alice",
      expect.objectContaining({
        status: "error",
        error: expect.stringContaining("spawn uv ENOENT"),
      })
    );
    expect(appendScrapeHistory).toHaveBeenCalledTimes(1);
    expect(addNotification).toHaveBeenCalledExactlyOnceWith("alice", {
      kind: "scrape-finished", status: "error", reason: "Process could not start",
    });
  });

  it("handles a spawn error while the pid write is pending", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    let resolvePid!: () => void;
    writeScrapeStatus.mockImplementationOnce(async () => undefined).mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolvePid = resolve; })
    );
    const on = fakeChild();
    const pending = startScrape("alice");
    await vi.waitFor(() => expect(handler(on, "error")).toBeTypeOf("function"));
    await handler(on, "error")(new Error("spawn uv ENOENT"));
    resolvePid();
    await pending;
    expect(writeScrapeStatus).toHaveBeenCalledWith("alice", expect.objectContaining({ status: "error" }));
  });

  it("claims a profile before a second concurrent start can spawn", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    let resolvePid!: () => void;
    writeScrapeStatus.mockImplementationOnce(async () => undefined).mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolvePid = resolve; })
    );
    const first = startScrape("alice");
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
    const second = await startScrape("alice");
    resolvePid();
    await first;
    expect(second).toEqual({ started: false, reason: "already_running" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("refuses a start when another process holds the profile lock", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    openSync.mockImplementation((_file?: string, flags?: string) => {
      void _file;
      if (flags === "wx") throw Object.assign(new Error("exists"), { code: "EEXIST" });
      return 3;
    });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: false, reason: "already_running" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("reclaims a stale profile lock when its recorded process is gone", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readFileSync.mockReturnValue("99999");
    killSpy.mockImplementation((pid: number) => {
      if (pid === 99999) throw Object.assign(new Error("no such process"), { code: "ESRCH" });
      return true;
    });
    let lockExists = true;
    openSync.mockImplementation((file?: string, flags?: string) => {
      if (flags === "wx" && String(file).endsWith(".scrape.lock") && lockExists) {
        throw Object.assign(new Error("exists"), { code: "EEXIST" });
      }
      return 3;
    });
    unlinkSync.mockImplementation((target) => {
      if (String(target).endsWith(".scrape.lock")) lockExists = false;
    });

    const result = await startScrape("alice");
    expect(result).toEqual({ started: true });
    expect(unlinkSync).toHaveBeenCalledWith("/custom-data/alice/jobs.csv.scrape.lock");
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("refuses a start when the profile lock belongs to a live process", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readFileSync.mockReturnValue("88888");
    openSync.mockImplementation((_file?: string, flags?: string) => {
      if (flags === "wx") throw Object.assign(new Error("exists"), { code: "EEXIST" });
      return 3;
    });

    const result = await startScrape("alice");
    expect(result).toEqual({ started: false, reason: "already_running" });
    expect(unlinkSync).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("startScrape process id tracking", () => {
  it("stores the child process id in the status", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    fakeChild(777);
    await startScrape("alice");
    expect(writeScrapeStatus).toHaveBeenCalledWith("alice", { pid: 777 });
  });

  it("stores a null process id when the process has none", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    fakeChild(null);
    await startScrape("alice");
    expect(writeScrapeStatus).toHaveBeenCalledWith("alice", { pid: null });
  });

  it("checks the stored process id with signal 0", async () => {
    readScrapeStatus.mockResolvedValue({ status: "running", pid: 4242 });
    await startScrape("alice");
    expect(killSpy).toHaveBeenCalledWith(4242, 0);
  });

  it("starts a new run when the recorded process is gone", async () => {
    readScrapeStatus.mockResolvedValue({ status: "running", pid: 4242 });
    killSpy.mockImplementation(() => {
      throw Object.assign(new Error("no such process"), { code: "ESRCH" });
    });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: true });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("treats a process that denies the signal as still alive", async () => {
    readScrapeStatus.mockResolvedValue({ status: "running", pid: 4242 });
    killSpy.mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: false, reason: "already_running" });
  });

  it("starts a new run when a running status has no process id", async () => {
    readScrapeStatus.mockResolvedValue({ status: "running", pid: null });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: true });
    expect(killSpy).not.toHaveBeenCalled();
  });
});

describe("startScrape keyword check", () => {
  it("does not start when the keyword list is empty", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({ ...CONFIG, job: [] });
    const result = await startScrape("alice");
    expect(result).toEqual({ started: false, reason: "no_keywords" });
    expect(spawn).not.toHaveBeenCalled();
    expect(writeScrapeStatus).not.toHaveBeenCalled();
  });
});

describe("startScrape run report", () => {
  it("uses the structured report for counts and sources", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const sources = [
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
    ];
    readScrapeRun.mockResolvedValue({
      started_at: "2026-11-04T08:00:00Z",
      finished_at: "2026-11-04T08:01:00Z",
      new_jobs: 3,
      total_jobs: 10,
      sources,
    });
    const on = fakeChild();
    await startScrape("alice");

    await handler(on, "close")(0);

    expect(writeScrapeStatus).toHaveBeenLastCalledWith(
      "alice",
      expect.objectContaining({
        status: "done",
        new_jobs: 3,
        total_jobs: 10,
        source_runs: sources,
      })
    );
  });

  it("marks the run as failed when every source failed", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readScrapeRun.mockResolvedValue({
      started_at: "2026-11-04T08:00:00Z",
      finished_at: "2026-11-04T08:01:00Z",
      new_jobs: 0,
      total_jobs: 0,
      sources: [
        {
          site: "linkedin",
          attempts: 1,
          succeeded: 0,
          failed: 1,
          skipped: 0,
          jobs: 0,
          duration_ms: 800,
          error: "blocked",
        },
      ],
    });
    const on = fakeChild();
    await startScrape("alice");

    await handler(on, "close")(0);

    expect(writeScrapeStatus).toHaveBeenLastCalledWith(
      "alice",
      expect.objectContaining({
        status: "error",
        error: expect.stringMatching(/all sources failed/i),
        source_runs: expect.arrayContaining([
          expect.objectContaining({ site: "linkedin", failed: 1 }),
        ]),
      })
    );
  });
});

describe("startScrape when the profile folder is gone", () => {
  it("skips the final status write after the process closes", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const on = fakeChild();
    await startScrape("alice");
    writeScrapeStatus.mockClear();
    existsSync.mockReturnValue(false);

    await handler(on, "close")(0);

    expect(writeScrapeStatus).not.toHaveBeenCalled();
    expect(appendScrapeHistory).not.toHaveBeenCalled();
  });

  it("skips the final status write after a spawn error", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const on = fakeChild();
    await startScrape("alice");
    writeScrapeStatus.mockClear();
    existsSync.mockReturnValue(false);

    await handler(on, "error")(new Error("spawn uv ENOENT"));

    expect(writeScrapeStatus).not.toHaveBeenCalled();
    expect(appendScrapeHistory).not.toHaveBeenCalled();
  });

  it("still writes the final status when the folder exists", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    const on = fakeChild();
    await startScrape("alice");
    writeScrapeStatus.mockClear();

    await handler(on, "close")(0);

    expect(writeScrapeStatus).toHaveBeenCalledWith(
      "alice",
      expect.objectContaining({ status: "done" })
    );
    expect(addNotification).toHaveBeenCalledExactlyOnceWith("alice", {
      kind: "scrape-finished", status: "done",
    });
  });

  it("drops boards from an unticked provider", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({
      ...CONFIG,
      companies: ["greenhouse:acme:Acme", "lever:beta:Beta"],
      providers: ["greenhouse"],
    });
    await startScrape("alice");
    const args: string[] = spawn.mock.calls[0][1];
    expect(args).toContain("--company=greenhouse:acme:Acme");
  });

  it("omits the company flag when no provider is ticked", async () => {
    readScrapeStatus.mockResolvedValue({ status: "idle" });
    readConfig.mockResolvedValue({
      ...CONFIG,
      companies: ["greenhouse:acme:Acme"],
      providers: [],
    });
    await startScrape("alice");
    const args: string[] = spawn.mock.calls[0][1];
    expect(args).not.toContain("--company");
  });
});

it("waits for the backfill child before spawning a scrape", async () => {
  readScrapeStatus.mockResolvedValue({ status: "idle" });
  const { promise, resolve } = Promise.withResolvers<void>();
  stopBackfillForScrape.mockReturnValueOnce(promise);
  const started = startScrape("alice");
  await vi.waitFor(() => expect(stopBackfillForScrape).toHaveBeenCalledWith("alice"));
  expect(spawn).not.toHaveBeenCalled();
  resolve();
  await expect(started).resolves.toEqual({ started: true });
});
