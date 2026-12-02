import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { jsonRequest, makeDataDir, removeDataDir, seedProfile } from "@/tests/helpers";
import { SCHEDULE_PRESETS, presetLabelFor } from "@/features/scrape/lib/schedule-presets";
import { checkJobspy, compareVersions, readLockedVersion, resetJobspyCache } from "@/server/jobspy-version";
import os from "os";
import { GET, PUT } from "@/app/api/profile-settings/route";
import { readProfileSettings } from "@/server/profile-settings";
import * as route from "@/app/api/jobspy-version/route";
import { POST as createProfileRoute } from "@/app/api/profiles/route";
import { POST as switchProfile } from "@/app/api/profiles/switch/route";
import { applyTheme, nextTheme, parseTheme } from "@/shared/lib/theme";
import { readFileSync } from "fs";
import { allCss, rule } from "@/tests/css";
import { serializeFile, withPidLock } from "@/server/file-ops";
import { createProfile, jobsCsvPath } from "@/server/profile";
import { writeConfig } from "@/server/config";
import { isScrapeRunning, startScrape } from "@/server/scrape-runner";
import { recordStatusChange } from "@/server/status-log";
import { addNotification } from "@/server/notifications";

describe("profile-settings", () => {
  let dataDir: string;

  beforeEach(async () => { dataDir = await makeDataDir(); });
  afterEach(async () => { await removeDataDir(dataDir); });

  function request(method: string, profile: string, body?: unknown): NextRequest {
    return new NextRequest(`http://localhost/api/profile-settings?profile=${profile}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  describe("profile settings", () => {
    it("defaults autosave to On when the settings file is missing", async () => {
      await seedProfile(dataDir, "alice");
      expect(await readProfileSettings("alice")).toEqual({ autosave: true });
      expect((await GET(request("GET", "alice"))).status).toBe(200);
    });

    it("writes autosave atomically for the selected profile", async () => {
      await seedProfile(dataDir, "alice");
      const response = await PUT(request("PUT", "alice", { autosave: false }));
      expect(response.status).toBe(200);
      expect(JSON.parse(await fs.readFile(path.join(dataDir, "alice", "settings.json"), "utf-8"))).toEqual({ autosave: false });
    });

    it("rejects a bad body", async () => {
      await seedProfile(dataDir, "alice");
      expect((await PUT(request("PUT", "alice", { autosave: "yes" }))).status).toBe(400);
    });
  });
});

describe("schedule-presets", () => {
  describe("SCHEDULE_PRESETS", () => {
    it("lists Off first with a null value", () => {
      expect(SCHEDULE_PRESETS[0]).toEqual({ label: "Off", value: null });
    });
  
    it("includes the daily 8 AM, daily midnight and Monday presets", () => {
      const values = SCHEDULE_PRESETS.map((p) => p.value);
      expect(values).toContain("0 8 * * *");
      expect(values).toContain("0 0 * * *");
      expect(values).toContain("0 8 * * 1");
    });
  });
  
  describe("presetLabelFor", () => {
    it("returns Off for null", () => {
      expect(presetLabelFor(null)).toBe("Off");
    });
  
    it("returns the preset label for a preset expression", () => {
      expect(presetLabelFor("0 8 * * *")).toBe("Daily 8 AM (server time)");
    });
  
    it("returns Custom for any other expression", () => {
      expect(presetLabelFor("*/15 * * * *")).toBe("Custom");
    });
  });
});

describe("jobspy-version", () => {
  const LOCK = [
    "[[package]]",
    'name = "pandas"',
    'version = "2.3.0"',
    "",
    "[[package]]",
    'name = "python-jobspy"',
    'version = "1.4.1"',
    'source = { registry = "https://pypi.org/simple" }',
    "",
  ].join("\n");

  const pypi = (version: string) => ({ ok: true, status: 200, json: async () => ({ info: { version } }) });

  describe("readLockedVersion", () => {
    it("returns the version of python-jobspy", () => {
      expect(readLockedVersion(LOCK)).toBe("1.4.1");
    });

    it("reads a lock file with Windows line endings", () => {
      expect(readLockedVersion(LOCK.replace(/\n/g, "\r\n"))).toBe("1.4.1");
    });

    it("returns null when the package is missing", () => {
      expect(readLockedVersion('[[package]]\nname = "pandas"\nversion = "2.3.0"\n')).toBeNull();
      expect(readLockedVersion("")).toBeNull();
    });

    it("does not take the version of another package", () => {
      const lock = '[[package]]\nname = "python-jobspy-extra"\nversion = "9.9.9"\n';
      expect(readLockedVersion(lock)).toBeNull();
    });
  });

  describe("compareVersions", () => {
    it("compares numbers, not text", () => {
      expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
      expect(compareVersions("1.4.1", "1.4.10")).toBeLessThan(0);
      expect(compareVersions("1.4.1", "1.4.1")).toBe(0);
    });

    it("treats a missing part as zero", () => {
      expect(compareVersions("1.4", "1.4.0")).toBe(0);
      expect(compareVersions("2", "1.9.9")).toBeGreaterThan(0);
    });

    it("returns 0 for text that is not a version", () => {
      expect(compareVersions("abc", "1.0.0")).toBe(0);
    });
  });

  describe("checkJobspy", () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
      vi.clearAllMocks();
      resetJobspyCache();
    });

    it("reports outdated when PyPI has a newer version", async () => {
      fetchMock.mockResolvedValue(pypi("1.5.0"));
      expect(await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).toEqual({
        installed: "1.4.1",
        latest: "1.5.0",
        outdated: true,
      });
    });

    it("reports current when the versions match or the installed one is newer", async () => {
      fetchMock.mockResolvedValue(pypi("1.4.1"));
      expect((await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).outdated).toBe(false);
      resetJobspyCache();
      fetchMock.mockResolvedValue(pypi("1.3.0"));
      expect((await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).outdated).toBe(false);
    });

    it("is quiet when PyPI cannot be reached or answers badly", async () => {
      fetchMock.mockRejectedValue(new Error("offline"));
      expect(await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).toEqual({
        installed: "1.4.1",
        latest: null,
        outdated: false,
      });
      resetJobspyCache();
      fetchMock.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });
      expect((await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).latest).toBeNull();
      resetJobspyCache();
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ nope: 1 }) });
      expect((await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).latest).toBeNull();
    });

    it("is quiet when the installed version is unknown", async () => {
      fetchMock.mockResolvedValue(pypi("9.0.0"));
      const result = await checkJobspy({ lockText: null, fetchImpl: fetchMock });
      expect(result).toEqual({ installed: null, latest: "9.0.0", outdated: false });
    });

    it("asks PyPI once and reuses the answer for six hours", async () => {
      fetchMock.mockResolvedValue(pypi("1.5.0"));
      let now = 1_000_000;
      await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock, now: () => now });
      now += 5 * 60 * 60 * 1000;
      await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock, now: () => now });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      now += 2 * 60 * 60 * 1000;
      await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock, now: () => now });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not cache a failed lookup", async () => {
      fetchMock.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(pypi("1.5.0"));
      await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock });
      expect((await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock })).latest).toBe("1.5.0");
    });

    it("asks the PyPI JSON address for python-jobspy", async () => {
      fetchMock.mockResolvedValue(pypi("1.4.1"));
      await checkJobspy({ lockText: LOCK, fetchImpl: fetchMock });
      expect(fetchMock.mock.calls[0][0]).toBe("https://pypi.org/pypi/python-jobspy/json");
    });
  });
});

describe("api-jobspy-version", () => {

  let dir: string;
  const fetchMock = vi.fn();

  beforeEach(async () => {
    vi.clearAllMocks();
    resetJobspyCache();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "jobnest-lock-"));
    await fs.writeFile(path.join(dir, "uv.lock"), '[[package]]\nname = "python-jobspy"\nversion = "1.4.1"\n');
    vi.stubEnv("JOBNEST_LOCK_FILE", path.join(dir, "uv.lock"));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await fs.rm(dir, { recursive: true, force: true });
  });

  describe("GET /api/jobspy-version", () => {
    it("returns the locked version, the latest version and the outdated flag", async () => {
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ info: { version: "1.6.0" } }) });
      const res = await route.GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ installed: "1.4.1", latest: "1.6.0", outdated: true });
    });

    it("stays quiet with 200 when the lock file is missing", async () => {
      vi.stubEnv("JOBNEST_LOCK_FILE", path.join(dir, "missing.lock"));
      fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ info: { version: "1.6.0" } }) });
      expect(await (await route.GET()).json()).toEqual({ installed: null, latest: "1.6.0", outdated: false });
    });

    it("stays quiet with 200 when PyPI cannot be reached", async () => {
      fetchMock.mockRejectedValue(new Error("offline"));
      expect(await (await route.GET()).json()).toEqual({ installed: "1.4.1", latest: null, outdated: false });
    });
  });
});

describe("api-profiles-input", () => {
  let dataDir: string;

  beforeEach(async () => {
    dataDir = await makeDataDir();
  });

  afterEach(async () => {
    await removeDataDir(dataDir);
  });

  describe("profile request bodies", () => {
    it.each([null, [], "name", { name: 42 }, {}])("returns 400 for malformed profile input %j", async (body) => {
      expect((await createProfileRoute(jsonRequest("POST", body) as never)).status).toBe(400);
      expect((await switchProfile(jsonRequest("POST", body) as never)).status).toBe(400);
    });
  });
});

describe("theme", () => {
  function fakeRoot() {
    const attrs = new Map<string, string>();
    return {
      attrs,
      setAttribute: (name: string, value: string) => void attrs.set(name, value),
      removeAttribute: (name: string) => void attrs.delete(name),
    };
  }

  describe("nextTheme", () => {
    it("cycles light, dark, system", () => {
      expect(nextTheme("light")).toBe("dark");
      expect(nextTheme("dark")).toBe("system");
      expect(nextTheme("system")).toBe("light");
    });
  });

  describe("parseTheme", () => {
    it("accepts the three themes and falls back to system", () => {
      expect(parseTheme("light")).toBe("light");
      expect(parseTheme("dark")).toBe("dark");
      expect(parseTheme("system")).toBe("system");
      expect(parseTheme("sepia")).toBe("system");
      expect(parseTheme(null)).toBe("system");
      expect(parseTheme(undefined)).toBe("system");
    });
  });

  describe("applyTheme", () => {
    it("forces light or dark through data-theme", () => {
      const root = fakeRoot();
      applyTheme("dark", root);
      expect(root.attrs.get("data-theme")).toBe("dark");
      applyTheme("light", root);
      expect(root.attrs.get("data-theme")).toBe("light");
    });

    it("removes data-theme for system so the OS setting decides", () => {
      const root = fakeRoot();
      applyTheme("dark", root);
      applyTheme("system", root);
      expect(root.attrs.has("data-theme")).toBe(false);
    });
  });
});

describe("page-widths", () => {
  const app = path.resolve(__dirname, "../app");
  const source = (file: string) => readFileSync(path.join(app, file), "utf8");
  const tierNames = ["full", "large", "medium", "small", "statistics"] as const;
  
  describe("page width tiers", () => {
    it("sets the four width limits", () => {
      expect(rule(allCss, ".page-content--full")["max-width"]).toBe("none");
      expect(rule(allCss, ".page-content--large")["max-width"]).toBe("1280px");
      expect(rule(allCss, ".page-content--medium")["max-width"]).toBe("960px");
      expect(rule(allCss, ".page-content--small")["max-width"]).toBe("720px");
      expect(allCss).not.toContain("page-content--wide");
      expect(allCss).not.toContain("page-content:not(.page-content--wide) > *");
    });
  
    it.each(["resume/page.tsx", "cover-letters/page.tsx"])(
      "%s uses the shared document library shell",
      (file) => expect(source(file)).toContain("<DocumentLibraryPage")
    );

    it.each(["../shared/ui/document-library-page.tsx", "cover-letters/[tag]/page.tsx"])(
      "%s uses the shared document page widths",
      (file) => expect(source(file)).toContain("<DocumentPage ")
    );

    it("assigns every page wrapper to its required tier", () => {
      const pages: Record<string, string[]> = {
        "jobs/page.tsx": ["large"],
        "../shared/ui/document-workspace.tsx": ["large", "full"],
        "applications/page.tsx": ["large"],
        "archived/page.tsx": ["large"],
        "jobs/[jobId]/review/page.tsx": ["large"],
        "scrape/page.tsx": ["medium"],
        "statistics/page.tsx": ["statistics"],
        "profile/page.tsx": ["small"],
      };
  
      for (const [file, expected] of Object.entries(pages)) {
        const text = source(file);
        const classProps = [...text.matchAll(/className=(?:"([^"]*)"|\{([^}]*)\})/g)];
        const classes = classProps.flatMap((match) => {
          const value = match[1] ?? match[2];
          if (match[1] !== undefined) return value.includes("page-content") ? [value] : [];
          return [...value.matchAll(/["'`]([^"'`]*page-content[^"'`]*)["'`]/g)].map((part) => part[1]);
        });
        const tiers = classes.map((value) =>
          value.split(/\s+/).filter((name) => tierNames.some((tier) => name === `page-content--${tier}`))
        );
        expect(classes.length, file).toBeGreaterThan(0);
        expect(text, file).not.toContain("page-content--wide");
        for (const tier of tiers) expect(tier, file).toHaveLength(1);
        expect([...new Set(tiers.flat())].sort(), file).toEqual([...expected].map((name) => `page-content--${name}`).sort());
      }
    });
  });
});

describe("audit-layout", () => {
  it("lets schedule presets use their intrinsic width", () => {
    expect(rule(allCss, ".schedule-select")["flex-wrap"]).toBe("wrap");
  });

  it("compacts desktop navigation before the mobile breakpoint", () => {
    expect(allCss).toMatch(/@media \(769px <= width <= 900px\)[^]*?\.topbar \.sidebar-link\s*\{[^}]*padding-inline: 6px/);
  });

  it("uses the error text token for save failures", () => {
    expect(rule(allCss, ".save-state--error").color).toBe("var(--app-error-text)");
  });

  it.each([".breakdown-grid", ".kanban-board", ".form-grid", ".advanced-grid", ".suggested-list"])(
    "allows %s tracks to shrink below their contents",
    (selector) => expect(rule(allCss, selector)["grid-template-columns"]).toContain("minmax(0, 1fr)")
  );

  it("reserves width for the busy action labels", () => {
    expect(rule(allCss, ".scrape-run-btn")["inline-size"]).toBeTruthy();
    expect(rule(allCss, ".create-form .btn")["min-width"]).toBeTruthy();
    expect(rule(allCss, ".profile-actions")["min-width"]).toBeTruthy();
    expect(rule(allCss, '.toggle-pill--segment[aria-pressed="true"]')["font-weight"]).toBeUndefined();
  });

  it("labels archived dates and hides the empty card header on mobile", () => {
    expect(allCss).toContain('.jobs-table--cards td[data-label="Skipped"]::before');
    expect(allCss).toMatch(/\.archived-table thead\s*\{\s*display: none/);
  });

  it("keeps five statistic cards across and wraps them on mobile", () => {
    expect(rule(allCss, ".stat-grid")["grid-template-columns"]).toBe("repeat(5, minmax(0, 1fr))");
    expect(allCss).toMatch(/\.stat-grid \{\s*grid-template-columns: repeat\(auto-fit,/);
  });

  it("uses dynamic viewport heights for the shell and drawer", () => {
    expect(rule(allCss, ".app-shell").height).toBe("100dvh");
    expect(rule(allCss, ".drawer")["max-height"]).toContain("dvh");
  });

  it("layers the sticky Gantt axis above sticky row labels", () => {
    expect(Number(rule(allCss, ".gantt-axis")["z-index"])).toBeGreaterThan(Number(rule(allCss, ".gantt-label")["z-index"]));
  });

  it.each([".scrape-progress-bar", ".notification-progress-fill"])(
    "animates %s with a transform",
    (selector) => expect(rule(allCss, selector).transition?.startsWith("transform")).toBe(true)
  );

  it("reserves space for the application subtitle and page loading state", () => {
    expect(rule(allCss, ".page-subtitle")["min-height"]).toBe("1lh");
    expect(rule(allCss, ".page-loading")["min-height"]).toBeTruthy();
  });
});

describe("audit-g2", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await makeDataDir();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await removeDataDir(dir);
  });

  describe("G2 locks and atomic writes", () => {
    it("reclaims an old 0-byte or corrupt lock file after the grace window", async () => {
      for (const content of ["", "corrupt-pid"]) {
        const lockPath = path.join(dir, `test-${content || "empty"}.lock`);
        await fs.writeFile(lockPath, content, "utf-8");
        const old = new Date(Date.now() - 10_000);
        await fs.utimes(lockPath, old, old);

        const ran = await withPidLock(lockPath, async () => true, 500);
        expect(ran).toBe(true);
      }
    });

    it("does not reclaim a fresh 0-byte lock file immediately", async () => {
      const lockPath = path.join(dir, "fresh.lock");
      await fs.writeFile(lockPath, "", "utf-8");
      await expect(withPidLock(lockPath, async () => true, 80)).rejects.toThrow(/Timed out/);
    });

    it("stores fileQueues on globalThis so dev HMR shares serialization", async () => {
      const file = path.join(dir, "queued.txt");
      let sawGlobal = false;
      await serializeFile(file, async () => {
        const state = globalThis as typeof globalThis & { __jobnestFileQueues?: Map<string, Promise<unknown>> };
        sawGlobal = Boolean(state.__jobnestFileQueues && state.__jobnestFileQueues.size > 0);
      });
      expect(sawGlobal).toBe(true);
    });

    it("treats a live Python .lock as an active scrape in isScrapeRunning and startScrape", async () => {
      await createProfile("alpha");
      await writeConfig("alpha", {
        job: ["Engineer"],
        location: ["Sydney"],
        results_wanted: 10,
        site_name: ["linkedin"],
        workers: 2,
        title_exclude: [],
        exclude_companies: [],
        companies: [],
        providers: ["greenhouse"],
        schedule: null,
        backfill_descriptions: false,
      });
      const pyLock = `${jobsCsvPath("alpha")}.lock`;
      await fs.writeFile(pyLock, String(process.pid), "utf-8");
      try {
        expect(await isScrapeRunning("alpha")).toBe(true);
        expect(await startScrape("alpha")).toEqual({ started: false, reason: "already_running" });
      } finally {
        await fs.rm(pyLock, { force: true });
      }
    });

    it("retries transient EPERM renames in status-log and notifications", async () => {
      await createProfile("beta");
      const realRename = fs.rename.bind(fs);
      let failCount = 0;
      vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
        if (failCount++ < 1) {
          const err = Object.assign(new Error("busy"), { code: "EPERM" });
          throw err;
        }
        return realRename(from, to);
      });

      await recordStatusChange("beta", {
        job_id: "j1",
        from: "",
        to: "shortlisted",
        at: "2026-11-30T00:00:00.000Z",
      });

      failCount = 0;
      await addNotification("beta", { kind: "scrape-finished", status: "done" });
    });
  });
});
