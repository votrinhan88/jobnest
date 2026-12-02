import fs from "fs/promises";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headersMock, makeDataDir, params, removeDataDir, setCookies } from "./helpers";

vi.mock("next/headers", () => headersMock);

import { POST as createProfileRoute } from "@/app/api/profiles/route";
import { DELETE as deleteProfileRoute, PATCH as renameProfileRoute } from "@/app/api/profiles/[name]/route";
import { DELETE as deleteResumeRoute } from "@/app/api/resumes/[tag]/route";
import { callModel } from "@/server/analysis";
import { logBackfillEvent } from "@/server/backfill";
import { validateConfig } from "@/server/config";
import { addNotification, readNotifications } from "@/server/notifications";
import {
  backfillLogPath,
  createProfile,
  isValidProfileName,
  jobsCsvPath,
  notificationsPath,
  resumeLibraryDir,
  resumeLibraryItemDir,
  scrapeConfigPath,
  statusLogPath,
  submittedPath,
} from "@/server/profile";
import { importText, renameResume, saveResumeText } from "@/server/resumes/library";
import * as metaStore from "@/server/resumes/meta-store";
import { recoverPendingTrash } from "@/server/resumes/trash";
import { recordStatusChange } from "@/server/status-log";
import { writeSubmitted } from "@/server/submitted";
import { isValidTag } from "@/shared/lib/tag";

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
  setCookies({});
});

afterEach(async () => {
  vi.restoreAllMocks();
  await removeDataDir(dir);
});

describe("G3 web lib and API fixes", () => {
  it("H3: rejects profile rename and delete with 409 while a scrape is running", async () => {
    await createProfile("work");
    setCookies({ active_profile: "work" });
    await fs.writeFile(`${jobsCsvPath("work")}.lock`, String(process.pid), "utf-8");

    const renameRes = await renameProfileRoute(
      new NextRequest("http://localhost/api/profiles/work", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "work2" }),
      }),
      params({ name: "work" })
    );
    expect(renameRes.status).toBe(409);

    const deleteRes = await deleteProfileRoute(
      new NextRequest("http://localhost/api/profiles/work", { method: "DELETE" }),
      params({ name: "work" })
    );
    expect(deleteRes.status).toBe(409);
  });

  it("H5: rethrows non-ENOENT read errors in status-log and submitted instead of wiping data", async () => {
    await createProfile("work");
    await fs.writeFile(statusLogPath("work"), '{"job_id":"old","from":"","to":"applied","at":"2026-11-01T00:00:00Z"}\n');
    await fs.writeFile(submittedPath("work"), JSON.stringify({ old: { tag: "cv-v1", version: 1, textHash: "abc", at: "2026-11-01T00:00:00Z" } }));

    const realRead = fs.readFile.bind(fs);
    vi.spyOn(fs, "readFile").mockImplementation(async (p, enc) => {
      if (String(p).endsWith("status_log.jsonl") || String(p).endsWith("submitted.json")) {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      }
      return realRead(p, enc as BufferEncoding);
    });

    await expect(
      recordStatusChange("work", { job_id: "new", from: "", to: "shortlisted", at: "2026-11-30T00:00:00Z" })
    ).rejects.toThrow(/busy/);
    await expect(
      writeSubmitted("work", "new", { tag: "cv-v1", version: 1, textHash: "abc" })
    ).rejects.toThrow(/busy/);
  });

  it("H6: rolls back already-updated child fork metas when rename fails mid-way", async () => {
    await createProfile("work");
    await importText("work", "base", "Base resume");
    await importText("work", "fork-a", "Fork A", "base");
    await importText("work", "fork-b", "Fork B", "base");

    const realWriteMeta = metaStore.writeMeta;
    let childWrites = 0;
    vi.spyOn(metaStore, "writeMeta").mockImplementation(async (profile, meta) => {
      if (meta.tag === "fork-a" || meta.tag === "fork-b") {
        childWrites++;
        if (childWrites === 2) throw new Error("disk full");
      }
      return realWriteMeta(profile, meta);
    });

    await expect(renameResume("work", "base", "renamed")).rejects.toThrow("disk full");
    vi.restoreAllMocks();

    const metaA = await metaStore.readMeta("work", "fork-a");
    const metaB = await metaStore.readMeta("work", "fork-b");
    expect(metaA?.parent).toBe("base-v1");
    expect(metaB?.parent).toBe("base-v1");
  });

  it("M3: escapes Workday dot and allowlists site_name in config.ts", () => {
    const badWorkday = validateConfig({ companies: ["workday:nvidiaXwd5/Site"] });
    expect(badWorkday.errors.length).toBeGreaterThan(0);
    expect(badWorkday.config.companies).toEqual([]);

    const badSite = validateConfig({ site_name: ["linkedin", "bogus_site"] });
    expect(badSite.errors.length).toBeGreaterThan(0);
    expect(badSite.config.site_name).toEqual(["linkedin"]);
  });

  it("M4: rejects case-insensitive profile collisions and Windows reserved device names", async () => {
    await createProfile("default");
    const res = await createProfileRoute(
      new NextRequest("http://localhost/api/profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Default" }),
      })
    );
    expect(res.status).toBe(409);

    for (const reserved of ["CON", "con", "nul", "AUX", "PRN", "com1", "LPT9"]) {
      expect(isValidProfileName(reserved)).toBe(false);
      expect(isValidTag(reserved.toLowerCase())).toBe(false);
    }
  });

  it("M5: does not crash rename when scrape_config.json has an invalid cron expression", async () => {
    await createProfile("work");
    setCookies({ active_profile: "work" });
    await fs.writeFile(
      scrapeConfigPath("work"),
      JSON.stringify({ job: ["Dev"], location: ["Sydney"], schedule: "not a cron" }),
      "utf-8"
    );

    const res = await renameProfileRoute(
      new NextRequest("http://localhost/api/profiles/work", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "work2" }),
      }),
      params({ name: "work" })
    );
    expect(res.status).toBe(200);
  });

  it("M6: passes an AbortSignal timeout to outbound LLM fetch calls", async () => {
    let seenSignal: AbortSignal | null | undefined;
    await callModel({
      system: "sys",
      user: "usr",
      apiKey: "test-key",
      model: "claude-haiku-5-5",
      fetchImpl: async (_url, init) => {
        seenSignal = init.signal;
        return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 });
      },
    });
    expect(seenSignal).toBeInstanceOf(AbortSignal);
  });

  it("M7: replays a pending recovery.json journal and restores moved folders", async () => {
    await createProfile("work");
    await importText("work", "alpha", "Alpha text");
    const library = resumeLibraryDir("work");
    const trashEntry = path.join(library, ".trash", "2026-11-30T00-00-00-000Z");
    const movedTo = path.join(trashEntry, "alpha");
    await fs.mkdir(trashEntry, { recursive: true });
    await fs.rename(resumeLibraryItemDir("work", "alpha"), movedTo);
    await fs.writeFile(
      path.join(trashEntry, "recovery.json"),
      JSON.stringify({
        moves: [{ from: resumeLibraryItemDir("work", "alpha"), to: movedTo }],
        edits: [],
      }),
      "utf-8"
    );

    await recoverPendingTrash("work");
    expect(await metaStore.readMeta("work", "alpha")).not.toBeNull();
  });

  it("M8: caps pasted/saved resume text size, caps notifications, and tolerates corrupt notifications.json", async () => {
    await createProfile("work");
    const huge = "a".repeat(5 * 1024 * 1024 + 10);
    expect(await importText("work", "huge", huge)).toEqual({ ok: false, reason: "too_large" });

    await importText("work", "small", "Small text");
    expect(await saveResumeText("work", "small", huge)).toEqual({ ok: false, reason: "too_large" });

    await fs.writeFile(notificationsPath("work"), "{corrupt json", "utf-8");
    expect(await readNotifications("work")).toEqual([]);

    const seeded = Array.from({ length: 50 }, (_, i) => ({ id: `n-${i}`, kind: "scrape-finished", status: "done" }));
    await fs.writeFile(notificationsPath("work"), JSON.stringify(seeded), "utf-8");
    await addNotification("work", { kind: "scrape-finished", status: "done" });
    expect((await readNotifications("work")).length).toBe(50);
  });

  it("M9: does not duplicate the triggering log line when backfill.log rotates past 200 KB", async () => {
    await createProfile("work");
    const filler = `${JSON.stringify({ time: "2026-11-01T00:00:00Z", event: "fetch", pad: "x".repeat(200) })}\n`.repeat(950);
    await fs.writeFile(backfillLogPath("work"), filler, "utf-8");

    await logBackfillEvent("work", { event: "fetch", job_id: "unique-marker-123", status: "ok" });
    const lines = (await fs.readFile(backfillLogPath("work"), "utf-8")).trim().split("\n");
    const hits = lines.filter((line) => line.includes("unique-marker-123"));
    expect(hits.length).toBe(1);
  });

  it("L5: accepts DELETE /api/resumes/[tag] with a 0-byte body stream", async () => {
    await createProfile("work");
    setCookies({ active_profile: "work" });
    await importText("work", "cv", "Resume body");

    const emptyStream = new ReadableStream({ start(controller) { controller.close(); } });
    const req = new NextRequest("http://localhost/api/resumes/cv", {
      method: "DELETE",
      body: emptyStream,
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    const res = await deleteResumeRoute(req, params({ tag: "cv" }));
    expect(res.status).toBe(200);
  });
});
