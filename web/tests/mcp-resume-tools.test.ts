import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeDataDir, removeDataDir, seedProfile } from "./helpers";
import { importText, readResumeText } from "@/server/resumes/library";
import { readMeta } from "@/server/resumes/meta-store";
import { McpToolError } from "@/mcp/context";
import {
  forkResumeTool,
  listResumesTool,
  lockResumeTool,
  readResumeTool,
  saveResumeTextTool,
} from "@/mcp/tools/resumes";

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
  await seedProfile(dir, "work");
});

afterEach(async () => {
  await removeDataDir(dir);
});

describe("list_resumes", () => {
  it("hides locked snapshots by default and includes them when include_snapshots is true", async () => {
    await importText("work", "base", "Base resume text");
    await lockResumeTool.handler({ tag: "base" }, { defaultProfile: "work" });

    const defaultList = (await listResumesTool.handler({}, { defaultProfile: "work" })) as {
      profile: string;
      resumes: { tag: string; locked?: boolean }[];
    };
    expect(defaultList.profile).toBe("work");
    expect(defaultList.resumes.map((r) => r.tag)).toEqual(["base"]);

    const withSnapshots = (await listResumesTool.handler(
      { include_snapshots: true },
      { defaultProfile: "work" }
    )) as {
      resumes: { tag: string; locked?: boolean }[];
    };
    expect(withSnapshots.resumes.map((r) => r.tag).sort()).toEqual(["base", "base-v1"]);
  });
});

describe("read_resume", () => {
  it("returns meta and text for an existing resume", async () => {
    await importText("work", "backend", "Distributed systems engineer");

    const result = (await readResumeTool.handler(
      { tag: "backend" },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      meta: { tag: string; version: number; textHash: string };
      text: string;
    };

    expect(result.profile).toBe("work");
    expect(result.meta.tag).toBe("backend");
    expect(result.meta.version).toBe(1);
    expect(result.meta.textHash).toMatch(/^[a-f0-9]+$/);
    expect(result.text).toBe("Distributed systems engineer");
  });

  it("throws invalid_tag for malformed tags and not_found for missing tags", async () => {
    await expect(
      readResumeTool.handler({ tag: "../bad" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_tag" });

    await expect(
      readResumeTool.handler({ tag: "missing" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("fork_resume", () => {
  it("auto-locks the parent snapshot, pins parent to {parent}-v1, and copies text when omitted", async () => {
    await importText("work", "master", "Master resume content");

    const result = (await forkResumeTool.handler(
      { parent_tag: "master", new_tag: "acme-backend" },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      tag: string;
      version: number;
      parent: string | null;
      textHash: string | null;
    };

    expect(result.profile).toBe("work");
    expect(result.tag).toBe("acme-backend");
    expect(result.version).toBe(1);
    expect(result.parent).toBe("master-v1");
    expect(result.textHash).toBeTruthy();

    const snap = await readMeta("work", "master-v1");
    expect(snap?.locked).toBe(true);
    expect(snap?.snapshotOf).toBe("master");

    const forkedText = await readResumeText("work", "acme-backend");
    expect(forkedText).toBe("Master resume content");
  });

  it("accepts custom text when provided", async () => {
    await importText("work", "master", "Master resume content");

    const result = (await forkResumeTool.handler(
      {
        parent_tag: "master",
        new_tag: "beta-role",
        text: "Tailored resume for Beta",
      },
      { defaultProfile: "work" }
    )) as { tag: string; parent: string | null };

    expect(result.tag).toBe("beta-role");
    expect(result.parent).toBe("master-v1");
    expect(await readResumeText("work", "beta-role")).toBe("Tailored resume for Beta");
  });

  it("rejects unknown parent instead of creating an orphan root", async () => {
    await expect(
      forkResumeTool.handler(
        { parent_tag: "does-not-exist", new_tag: "orphan-try", text: "Some text" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "parent_not_found" });

    expect(await readMeta("work", "orphan-try")).toBeNull();
  });

  it("rejects existing tag and reserved -vN snapshot tag", async () => {
    await importText("work", "master", "Master resume content");

    await expect(
      forkResumeTool.handler(
        { parent_tag: "master", new_tag: "master" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "exists" });

    await expect(
      forkResumeTool.handler(
        { parent_tag: "master", new_tag: "foo-v2" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "reserved" });
  });
});

describe("save_resume_text", () => {
  it("updates text and textHash atomically, stays at v1 while unlocked, and bumps to v2 after lock", async () => {
    await importText("work", "tailored", "Initial version");
    const before = await readMeta("work", "tailored");

    const firstEdit = (await saveResumeTextTool.handler(
      { tag: "tailored", text: "Second draft while unlocked" },
      { defaultProfile: "work" }
    )) as { tag: string; version: number; textHash: string; changed: boolean };

    expect(firstEdit.version).toBe(1);
    expect(firstEdit.changed).toBe(true);
    expect(firstEdit.textHash).not.toBe(before?.textHash);

    const noOpEdit = (await saveResumeTextTool.handler(
      { tag: "tailored", text: "Second draft while unlocked" },
      { defaultProfile: "work" }
    )) as { version: number; changed: boolean };
    expect(noOpEdit.version).toBe(1);
    expect(noOpEdit.changed).toBe(false);

    await lockResumeTool.handler({ tag: "tailored" }, { defaultProfile: "work" });

    const afterLockEdit = (await saveResumeTextTool.handler(
      { tag: "tailored", text: "Third draft after locking v1" },
      { defaultProfile: "work" }
    )) as { version: number; changed: boolean };
    expect(afterLockEdit.version).toBe(2);
    expect(afterLockEdit.changed).toBe(true);
    expect(await readResumeText("work", "tailored")).toBe("Third draft after locking v1");
  });

  it("rejects editing a locked snapshot, empty text, or missing tag", async () => {
    await importText("work", "tailored", "Initial version");
    await lockResumeTool.handler({ tag: "tailored" }, { defaultProfile: "work" });

    await expect(
      saveResumeTextTool.handler(
        { tag: "tailored-v1", text: "Cannot mutate snapshot" },
        { defaultProfile: "work" }
      )
    ).rejects.toBeInstanceOf(McpToolError);

    await expect(
      saveResumeTextTool.handler(
        { tag: "tailored-v1", text: "Cannot mutate snapshot" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "locked" });

    await expect(
      saveResumeTextTool.handler({ tag: "tailored", text: "   " }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "empty" });

    await expect(
      saveResumeTextTool.handler({ tag: "ghost", text: "Hello" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("lock_resume", () => {
  it("creates {tag}-v{N} snapshot and is idempotent when text is unchanged", async () => {
    await importText("work", "base", "Stable text");

    const first = (await lockResumeTool.handler(
      { tag: "base" },
      { defaultProfile: "work" }
    )) as { profile: string; tag: string; created: boolean };

    expect(first).toEqual({
      profile: "work",
      tag: "base-v1",
      created: true,
    });

    const second = (await lockResumeTool.handler(
      { tag: "base" },
      { defaultProfile: "work" }
    )) as { profile: string; tag: string; created: boolean };

    expect(second).toEqual({
      profile: "work",
      tag: "base-v1",
      created: false,
    });
  });

  it("rejects unknown tag with not_found", async () => {
    await expect(
      lockResumeTool.handler({ tag: "missing" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
