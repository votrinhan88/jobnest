import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteResume,
  importText,
  listResumes,
  lockResume,
  propagateUpdates,
  readResumeText,
  renameResume,
  saveResumeText,
  unlockSnapshot,
} from "@/server/resumes/library";
import { snapshotsOf } from "@/shared/lib/resumes/snapshots";
import { listTrash, restoreTrash } from "@/server/resumes/trash";
import { immediateTimers, makeDataDir, removeDataDir, seedProfile } from "./helpers";

vi.setConfig({ testTimeout: 30_000 });

let dataDir: string;

beforeEach(async () => {
  dataDir = await makeDataDir();
  await seedProfile(dataDir, "alice");
});

afterEach(async () => {
  await removeDataDir(dataDir);
});

const meta = async (tag: string) => (await listResumes("alice")).find((r) => r.tag === tag);
const tags = async () => (await listResumes("alice")).map((r) => r.tag);

describe("resume mutation rollback and serialization", () => {
  it("rolls back earlier renames when a snapshot rename fails mid-way", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    const realRename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(from).endsWith("a-v1")) {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      }
      return realRename(from, to);
    });
    const retryDelays = immediateTimers();
    try {
      await expect(renameResume("alice", "a", "base")).rejects.toThrow("busy");
    } finally {
      spy.mockRestore();
      retryDelays.mockRestore();
    }
    expect(await tags()).toEqual(["a", "a-v1"]);
    expect(await meta("a")).toMatchObject({ tag: "a" });
  });

  it("serializes fork publication with deletion of its parent", async () => {
    await importText("alice", "base", "base");
    let publish!: () => void;
    const barrier = new Promise<void>((resolve) => { publish = resolve; });
    let reached!: () => void;
    const publishing = new Promise<void>((resolve) => { reached = resolve; });
    const rename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(path.sep + "fork")) {
        reached();
        await barrier;
      }
      return rename(from, to);
    });
    try {
      const fork = importText("alice", "fork", "fork", "base");
      await publishing;
      const deletion = deleteResume("alice", "base", { snapshots: true, forks: true });
      await Promise.race([deletion, new Promise((resolve) => setTimeout(resolve, 50))]);
      publish();
      await fork;
      expect(await deletion).toMatchObject({ removedTags: ["base", "base-v1", "fork"] });
    } finally {
      publish();
      spy.mockRestore();
    }
  });
});

describe("recycle bin", () => {
  it("rolls back the moved folders if clearing a surviving fork fails", async () => {
    await importText("alice", "base", "base");
    await importText("alice", "fork", "fork", "base");
    const rename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(path.join("fork", "meta.json"))) throw new Error("write failed");
      return rename(from, to);
    });
    try {
      await expect(deleteResume("alice", "base", { snapshots: true })).rejects.toThrow("write failed");
    } finally {
      spy.mockRestore();
    }
    expect(await tags()).toEqual(["base", "base-v1", "fork"]);
    expect((await meta("fork"))?.parent).toBe("base-v1");
    expect(await listTrash("alice")).toEqual([]);
  });

  it("preserves the recovery journal and moved folders if rollback also fails", async () => {
    await importText("alice", "base", "base");
    await importText("alice", "fork", "fork", "base");
    const rename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(path.join("fork", "meta.json"))) throw new Error("write failed");
      if (String(from).includes(path.sep + ".trash" + path.sep) && String(to).endsWith(path.sep + "base")) {
        throw new Error("rollback failed");
      }
      return rename(from, to);
    });
    try {
      await expect(deleteResume("alice", "base", { snapshots: true })).rejects.toThrow("Trash recovery required");
    } finally {
      spy.mockRestore();
    }
    const trash = path.join(dataDir, "alice", "resume-library", ".trash");
    const [id] = await fs.readdir(trash);
    expect(await fs.readFile(path.join(trash, id, "base", "text.txt"), "utf-8")).toBe("base");
    const journal = JSON.parse(await fs.readFile(path.join(trash, id, "recovery.json"), "utf-8"));
    expect(journal).toMatchObject({ moves: expect.any(Array), edits: expect.any(Array) });
    expect(await listTrash("alice")).toEqual([]);
  });

  it("rolls back restored folders and keeps the entry when updating a fork fails", async () => {
    await importText("alice", "base", "base");
    await importText("alice", "fork", "fork", "base");
    await deleteResume("alice", "base", { snapshots: true });
    const [entry] = await listTrash("alice");
    const rename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to).endsWith(path.join("fork", "meta.json"))) throw new Error("write failed");
      return rename(from, to);
    });
    try {
      await expect(restoreTrash("alice", entry.id)).rejects.toThrow("write failed");
    } finally {
      spy.mockRestore();
    }
    expect(await tags()).toEqual(["fork"]);
    expect(await listTrash("alice")).toEqual([entry]);
    expect(await restoreTrash("alice", entry.id)).toMatchObject({ ok: true });
  });

  it("does not attach a replacement fork to a restored parent", async () => {
    await importText("alice", "base", "base");
    await importText("alice", "fork", "fork", "base");
    await deleteResume("alice", "base", { snapshots: true });
    const [entry] = await listTrash("alice");
    await deleteResume("alice", "fork");
    await importText("alice", "fork", "replacement");
    await restoreTrash("alice", entry.id);
    expect((await meta("fork"))?.parent).toBeUndefined();
  });

  it("keeps retained versions separate when their source tag is reused", async () => {
    await importText("alice", "base", "base");
    await lockResume("alice", "base");
    await deleteResume("alice", "base");
    const [entry] = await listTrash("alice");
    await importText("alice", "base", "replacement");
    expect(await lockResume("alice", "base")).toMatchObject({ ok: true, created: true });
    await restoreTrash("alice", entry.id);
    const all = await listResumes("alice");
    expect(snapshotsOf(all, "base-restored").map((item) => item.tag)).toEqual(["base-v1"]);
    expect(snapshotsOf(all, "base").map((item) => item.textHash)).toEqual([(await meta("base"))?.textHash]);
  });

  it("keeps generated snapshot and restored tags within the 64 character limit", async () => {
    const longTag = "a".repeat(64);
    await importText("alice", longTag, "base");
    const locked = await lockResume("alice", longTag);
    expect(locked.ok && locked.tag.length).toBeLessThanOrEqual(64);
    expect(await tags()).toContain(locked.ok && locked.tag);
    await deleteResume("alice", longTag, { snapshots: true });
    const [entry] = await listTrash("alice");
    await importText("alice", longTag, "replacement");
    const restored = await restoreTrash("alice", entry.id);
    if (!restored.ok) throw new Error("Restore failed");
    expect(restored.tags).toHaveLength(2);
    for (const tag of restored.tags) expect(tag.length).toBeLessThanOrEqual(64);
    expect(await tags()).toEqual(expect.arrayContaining(restored.tags));
  });

  it("keeps only the last 10 entries", async () => {
    for (let i = 0; i < 12; i++) {
      await importText("alice", `r${i}`, "x");
      await deleteResume("alice", `r${i}`, { snapshots: false });
    }
    const entries = await listTrash("alice");
    expect(entries).toHaveLength(10);
    const trash = path.join(dataDir, "alice", "resume-library", ".trash");
    expect((await fs.readdir(trash)).sort()).toEqual(entries.map(({ id }) => id).sort());
    expect(entries.flatMap((e) => e.tags).sort()).toEqual(
      ["r10", "r11", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"],
    );
  });

  it("restores under a free name when the tag is taken", async () => {
    await importText("alice", "a", "one");
    await deleteResume("alice", "a", { snapshots: false });
    await importText("alice", "a", "two");
    await deleteResume("alice", "a", { snapshots: false });
    await importText("alice", "a", "three");
    const [newer, older] = await listTrash("alice");
    expect(await restoreTrash("alice", older.id)).toEqual({ ok: true, tags: ["a-restored"] });
    expect(await restoreTrash("alice", newer.id)).toEqual({ ok: true, tags: ["a-restored-2"] });
    expect(await readResumeText("alice", "a")).toBe("three");
    expect(await readResumeText("alice", "a-restored-2")).toBe("two");
  });

  it("restores the pin of a fork that a delete cleared", async () => {
    await importText("alice", "a", "one");
    await importText("alice", "fork", "two", "a");
    await deleteResume("alice", "a", { snapshots: true });
    const [entry] = await listTrash("alice");
    await restoreTrash("alice", entry.id);
    expect((await meta("fork"))?.parent).toBe("a-v1");
  });

  it("derives snapshot names from the restored live tag and lets the restored resume rename cleanly", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    await deleteResume("alice", "a", { snapshots: true });
    await importText("alice", "a", "replacement");
    const [entry] = await listTrash("alice");
    const restored = await restoreTrash("alice", entry.id);
    expect(restored.ok).toBe(true);
    if (restored.ok) expect([...restored.tags].sort()).toEqual(["a-restored", "a-restored-v1"]);
    expect(await meta("a-restored-v1")).toMatchObject({ tag: "a-restored-v1", snapshotOf: "a-restored" });
    expect(await renameResume("alice", "a-restored", "b")).toMatchObject({ ok: true, tag: "b" });
    expect(await tags()).toEqual(["a", "b", "b-v1"]);
  });

  it("serializes concurrent restoreTrash calls for the same entry", async () => {
    await importText("alice", "a", "one");
    await deleteResume("alice", "a", { snapshots: false });
    const [entry] = await listTrash("alice");
    const results = await Promise.all([restoreTrash("alice", entry.id), restoreTrash("alice", entry.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: "not_found" }]);
  });

  it("serializes concurrent lockResume calls on the same tag", async () => {
    await importText("alice", "a", "one");
    const results = await Promise.all([lockResume("alice", "a"), lockResume("alice", "a")]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.filter((r) => r.ok && r.created)).toHaveLength(1);
  });
});

describe("unlockSnapshot", () => {
  it("removes the snapshot folder and leaves the live text", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    expect(await unlockSnapshot("alice", "a-v1")).toEqual({ ok: true, tag: "a-v1" });
    expect(await tags()).toEqual(["a"]);
    expect(await readResumeText("alice", "a")).toBe("one");
    expect(await listTrash("alice")).toEqual([]);
  });

  it("gives the same snapshot tag after Unlock and a second Lock", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    await unlockSnapshot("alice", "a-v1");
    expect(await lockResume("alice", "a")).toEqual({ ok: true, tag: "a-v1", created: true });
    expect(await tags()).toEqual(["a", "a-v1"]);
  });

  it("lets a save after Unlock stay in the same version", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    await unlockSnapshot("alice", "a-v1");
    await saveResumeText("alice", "a", "two");
    expect((await meta("a"))?.version).toBe(1);
  });

  it("still starts the next version after a save when an older snapshot remains", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    await saveResumeText("alice", "a", "two");
    await lockResume("alice", "a");
    await unlockSnapshot("alice", "a-v2");
    await saveResumeText("alice", "a", "three");
    expect((await meta("a"))?.version).toBe(2);
    await lockResume("alice", "a");
    await saveResumeText("alice", "a", "four");
    expect((await meta("a"))?.version).toBe(3);
  });

  it("removes an older snapshot and keeps the newer one", async () => {
    await importText("alice", "a", "one");
    await lockResume("alice", "a");
    await saveResumeText("alice", "a", "two");
    await lockResume("alice", "a");
    await unlockSnapshot("alice", "a-v1");
    expect(await tags()).toEqual(["a", "a-v2"]);
    await saveResumeText("alice", "a", "three");
    expect((await meta("a"))?.version).toBe(3);
  });

  it.each([["a", "not_snapshot"], ["ghost-v1", "not_found"], ["../x", "invalid_tag"]])(
    "rejects unlock of %s with %s",
    async (tag, reason) => {
      await importText("alice", "a", "one");
      expect(await unlockSnapshot("alice", tag)).toEqual({ ok: false, reason });
    },
  );
});

describe("unlockSnapshot version rule", () => {
  const history = async (versions: number) => {
    await importText("alice", "a", "text 1");
    for (let n = 1; n <= versions; n++) {
      if (n > 1) await saveResumeText("alice", "a", `text ${n}`);
      await lockResume("alice", "a");
    }
  };

  it("sets live v3 to v1 when the only snapshot v2 is removed", async () => {
    await history(2);
    await unlockSnapshot("alice", "a-v1");
    await saveResumeText("alice", "a", "text 3");
    expect(await tags()).toEqual(["a", "a-v2"]);
    expect((await meta("a"))?.version).toBe(3);
    await unlockSnapshot("alice", "a-v2");
    expect((await meta("a"))?.version).toBe(1);
  });

  it("sets live v3 to v2 when snapshots v1 and v2 remain and v2 is removed", async () => {
    await history(2);
    await saveResumeText("alice", "a", "text 3");
    expect((await meta("a"))?.version).toBe(3);
    await unlockSnapshot("alice", "a-v2");
    expect((await meta("a"))?.version).toBe(2);
    expect(await tags()).toEqual(["a", "a-v1"]);
  });

  it("sets live v2 to v1 when its own snapshot is the last one, and Lock gives -v1", async () => {
    await history(2);
    await unlockSnapshot("alice", "a-v1");
    await unlockSnapshot("alice", "a-v2");
    expect((await meta("a"))?.version).toBe(1);
    expect(await lockResume("alice", "a")).toEqual({ ok: true, tag: "a-v1", created: true });
    await saveResumeText("alice", "a", "next");
    expect((await meta("a"))?.version).toBe(2);
  });

  it("never raises the version", async () => {
    await importText("alice", "a", "text 1");
    await lockResume("alice", "a");
    await unlockSnapshot("alice", "a-v1");
    expect((await meta("a"))?.version).toBe(1);
    await history(2);
    await unlockSnapshot("alice", "a-v1");
    expect((await meta("a"))?.version).toBe(2);
  });

  it("keeps the version at newest remaining + 1 or above when an older snapshot goes", async () => {
    await history(3);
    expect((await meta("a"))?.version).toBe(3);
    await unlockSnapshot("alice", "a-v1");
    expect((await meta("a"))?.version).toBe(3);
    await saveResumeText("alice", "a", "after");
    expect((await meta("a"))?.version).toBe(4);
  });

  it("starts the next version from the new number after a save", async () => {
    await history(2);
    await saveResumeText("alice", "a", "text 3");
    await unlockSnapshot("alice", "a-v2");
    await saveResumeText("alice", "a", "text 4");
    expect((await meta("a"))?.version).toBe(2);
    await lockResume("alice", "a");
    expect(await tags()).toEqual(["a", "a-v1", "a-v2"]);
  });
});

describe("propagateUpdates", () => {
  const start = async () => {
    await importText("alice", "a", "a\nb\nc\nd\ne\nf");
    await importText("alice", "f1", "a\nB\nc\nd\ne\nf", "a");
    await importText("alice", "f2", "a\nb\nc\nd\ne\nF", "a");
  };

  it("locks the base and updates every fork that merges cleanly", async () => {
    await start();
    await saveResumeText("alice", "a", "a\nb\nc\nD\ne\nf");
    const result = await propagateUpdates("alice", "a");
    expect(result).toEqual({ ok: true, locked: "a-v2", updated: ["f1", "f2"], unchanged: [], blocked: [], failed: [] });
    expect(await readResumeText("alice", "f1")).toBe("a\nB\nc\nD\ne\nf");
    expect(await readResumeText("alice", "f2")).toBe("a\nb\nc\nD\ne\nF");
    expect(await readResumeText("alice", "f1-v1")).toBe("a\nB\nc\nd\ne\nf");
    expect(await readResumeText("alice", "f2-v1")).toBe("a\nb\nc\nd\ne\nF");
    expect((await meta("f1"))?.version).toBe(2);
    expect((await meta("f2"))?.version).toBe(2);
  });

  it("updates the clean forks and lists the blocked one with its lines", async () => {
    await start();
    await saveResumeText("alice", "a", "a\nOTHER\nc\nd\ne\nf");
    const result = await propagateUpdates("alice", "a");
    expect(result).toMatchObject({ ok: true, updated: ["f2"], blocked: [{ tag: "f1" }] });
    if (!result.ok) throw new Error("unreachable");
    expect(result.blocked[0].conflicts.length).toBeGreaterThan(0);
    expect(await readResumeText("alice", "f1")).toBe("a\nB\nc\nd\ne\nf");
    expect((await meta("f1"))?.parent).toBe("a-v1");
  });

  it("lists a fork that fails for a reason other than a conflict", async () => {
    await start();
    await saveResumeText("alice", "a", "a\nb\nc\nD\ne\nf");
    const text = path.join(dataDir, "alice", "resume-library", "a-v1", "text.txt");
    await fs.rename(text, `${text}.bak`);
    const result = await propagateUpdates("alice", "a");
    expect(result).toMatchObject({
      ok: true,
      updated: [],
      blocked: [],
      failed: [
        { tag: "f1", reason: "no_parent" },
        { tag: "f2", reason: "no_parent" },
      ],
    });
  });

  it("lists the resume and skips its forks when the lock fails", async () => {
    await start();
    await saveResumeText("alice", "a", "a\nb\nc\nD\ne\nf");
    await fs.mkdir(path.join(dataDir, "alice", "resume-library", "a-v2"));
    const result = await propagateUpdates("alice", "a");
    expect(result).toMatchObject({ ok: true, updated: [], unchanged: [], failed: [{ tag: "a", reason: "exists" }] });
  });

  it("tries a blocked fork again on the next run", async () => {
    await start();
    await saveResumeText("alice", "a", "a\nOTHER\nc\nd\ne\nf");
    await propagateUpdates("alice", "a");
    const again = await propagateUpdates("alice", "a");
    expect(again).toMatchObject({ ok: true, locked: null, updated: [], unchanged: ["f2"], blocked: [{ tag: "f1" }] });
  });

  it("carries the change on to the forks of a fork", async () => {
    await importText("alice", "a", "a\nb\nc\nd");
    await importText("alice", "f1", "a\nB\nc\nd", "a");
    await importText("alice", "child", "z\na\nB\nc\nd", "f1");
    await saveResumeText("alice", "a", "a\nb\nc\nD");
    const result = await propagateUpdates("alice", "a");
    expect(result).toMatchObject({ ok: true, updated: ["f1", "child"], blocked: [] });
    expect(await readResumeText("alice", "child")).toBe("z\na\nB\nc\nD");
  });

  it("leaves the forks of a blocked fork alone", async () => {
    await importText("alice", "a", "a\nb\nc");
    await importText("alice", "f1", "a\nOURS\nc", "a");
    await importText("alice", "child", "z\na\nOURS\nc", "f1");
    await saveResumeText("alice", "a", "a\nTHEIRS\nc");
    const result = await propagateUpdates("alice", "a");
    expect(result).toMatchObject({ ok: true, updated: [], blocked: [{ tag: "f1" }] });
    expect((await meta("child"))?.parent).toBe("f1-v1");
  });
});
