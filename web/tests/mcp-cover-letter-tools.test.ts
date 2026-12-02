import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeDataDir, removeDataDir, seedProfile } from "./helpers";
import { createCoverLetter, readCoverLetterText, readCoverLetterVersion } from "@/server/cover-letters/library";
import { readCoverLetterMeta } from "@/server/cover-letters/meta-store";
import { importText } from "@/server/resumes/library";
import {
  createCoverLetterTool,
  listCoverLettersTool,
  lockCoverLetterTool,
  readCoverLetterTool,
  saveCoverLetterTool,
} from "@/mcp/tools/cover-letters";
import type { CoverLetterMeta } from "@/shared/types/cover-letters/meta-store";

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
  await seedProfile(dir, "work");
});

afterEach(async () => {
  await removeDataDir(dir);
});

describe("list_cover_letters", () => {
  it("lists cover letters for a profile and filters by job_id when provided", async () => {
    await createCoverLetter("work", "beta-role", "Beta letter", { jobId: "j2" });
    await createCoverLetter("work", "alpha-role", "Alpha letter", { jobId: "j1" });

    const all = (await listCoverLettersTool.handler({}, { defaultProfile: "work" })) as {
      profile: string;
      coverLetters: CoverLetterMeta[];
    };
    expect(all.profile).toBe("work");
    expect(all.coverLetters.map((item) => item.tag)).toEqual(["alpha-role", "beta-role"]);

    const filtered = (await listCoverLettersTool.handler(
      { job_id: "j2" },
      { defaultProfile: "work" }
    )) as {
      coverLetters: CoverLetterMeta[];
    };
    expect(filtered.coverLetters.map((item) => item.tag)).toEqual(["beta-role"]);
  });

});

describe("read_cover_letter", () => {
  it("returns meta and live text when version is omitted, and frozen text when version is specified", async () => {
    await createCoverLetter("work", "acme-eng", "Draft v1");
    await lockCoverLetterTool.handler({ tag: "acme-eng" }, { defaultProfile: "work" });
    await saveCoverLetterTool.handler(
      { tag: "acme-eng", text: "Draft v2" },
      { defaultProfile: "work" }
    );

    const live = (await readCoverLetterTool.handler(
      { tag: "acme-eng" },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      meta: CoverLetterMeta;
      text: string;
    };
    expect(live.profile).toBe("work");
    expect(live.meta.version).toBe(2);
    expect(live.text).toBe("Draft v2");

    const frozen = (await readCoverLetterTool.handler(
      { tag: "acme-eng", version: 1 },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      meta: CoverLetterMeta;
      version: number;
      text: string;
    };
    expect(frozen.profile).toBe("work");
    expect(frozen.version).toBe(1);
    expect(frozen.text).toBe("Draft v1");
  });

  it("throws invalid_tag, invalid_version, and not_found appropriately", async () => {
    await createCoverLetter("work", "acme-eng", "Draft v1");

    await expect(
      readCoverLetterTool.handler({ tag: "../bad" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_tag" });

    await expect(
      readCoverLetterTool.handler({ tag: "missing" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(
      readCoverLetterTool.handler({ tag: "acme-eng", version: 0 }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_version" });

    await expect(
      readCoverLetterTool.handler({ tag: "acme-eng", version: 2 }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("create_cover_letter", () => {
  it("creates a cover letter with optional metadata and persists text", async () => {
    await seedProfile(dir, "work", { "jobs.csv": "job_id,title,company,location\nj9,Research AI Engineer,UTS,\n" });
    await importText("work", "ai-research", "Research experience");
    const result = (await createCoverLetterTool.handler(
      {
        tag: "uts-research",
        text: "# Candidate\n\nDear Selection Panel,",
        format: "selection-criteria",
        company: "UTS",
        role_title: "Research AI Engineer",
        ref_code: "IRC351187",
        job_id: "j9",
        resume_tag: "ai-research",
      },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      meta: CoverLetterMeta;
    };

    expect(result.profile).toBe("work");
    expect(result.meta).toMatchObject({
      tag: "uts-research",
      format: "selection-criteria",
      company: "UTS",
      roleTitle: "Research AI Engineer",
      refCode: "IRC351187",
      jobId: "j9",
      resumeTag: "ai-research",
      version: 1,
    });
    expect(await readCoverLetterText("work", "uts-research")).toBe(
      "# Candidate\n\nDear Selection Panel,"
    );
  });

  it("rejects duplicate tags, invalid tags, and invalid formats", async () => {
    await createCoverLetter("work", "existing", "Hello");

    await expect(
      createCoverLetterTool.handler(
        { tag: "existing", text: "Duplicate" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "exists" });

    await expect(
      createCoverLetterTool.handler(
        { tag: "../bad", text: "Bad tag" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "invalid_tag" });

    await expect(
      createCoverLetterTool.handler(
        { tag: "new-one", text: "Hello", format: "essay" },
        { defaultProfile: "work" }
      )
    ).rejects.toMatchObject({ code: "invalid_argument" });

  });
});

describe("save_cover_letter", () => {
  it("saves text, tracks changed, bumps version after lock, and updates optional metadata", async () => {
    await createCoverLetter("work", "tailored", "Initial draft", { company: "Acme" });

    const first = (await saveCoverLetterTool.handler(
      { tag: "tailored", text: "Second draft" },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      meta: CoverLetterMeta;
      changed: boolean;
    };
    expect(first.profile).toBe("work");
    expect(first.changed).toBe(true);
    expect(first.meta.version).toBe(1);

    const noop = (await saveCoverLetterTool.handler(
      { tag: "tailored", text: "Second draft" },
      { defaultProfile: "work" }
    )) as { meta: CoverLetterMeta; changed: boolean };
    expect(noop.changed).toBe(false);
    expect(noop.meta.version).toBe(1);

    await lockCoverLetterTool.handler({ tag: "tailored" }, { defaultProfile: "work" });

    const afterLock = (await saveCoverLetterTool.handler(
      {
        tag: "tailored",
        text: "Third draft",
        format: "selection-criteria",
        company: null,
        ref_code: "REF-1",
      },
      { defaultProfile: "work" }
    )) as { meta: CoverLetterMeta; changed: boolean };
    expect(afterLock.changed).toBe(true);
    expect(afterLock.meta.version).toBe(2);
    expect(afterLock.meta.format).toBe("selection-criteria");
    expect(afterLock.meta.company).toBeUndefined();
    expect(afterLock.meta.refCode).toBe("REF-1");
    expect(await readCoverLetterVersion("work", "tailored", 1)).toBe("Second draft");
  });

  it("rejects missing tag and invalid inputs", async () => {
    await expect(
      saveCoverLetterTool.handler({ tag: "missing", text: "Hello" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(
      saveCoverLetterTool.handler({ tag: "../bad", text: "Hello" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_tag" });

  });
});

describe("lock_cover_letter", () => {
  it("freezes the current version and is idempotent when unchanged", async () => {
    await createCoverLetter("work", "base", "Stable letter");

    const first = (await lockCoverLetterTool.handler(
      { tag: "base" },
      { defaultProfile: "work" }
    )) as { profile: string; meta: CoverLetterMeta; created: boolean };
    expect(first.profile).toBe("work");
    expect(first.created).toBe(true);
    expect(first.meta.lockedVersion).toBe(1);

    const second = (await lockCoverLetterTool.handler(
      { tag: "base" },
      { defaultProfile: "work" }
    )) as { meta: CoverLetterMeta; created: boolean };
    expect(second.created).toBe(false);
    expect((await readCoverLetterMeta("work", "base"))?.versions).toHaveLength(1);
  });

  it("rejects unknown or invalid tags", async () => {
    await expect(
      lockCoverLetterTool.handler({ tag: "missing" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });

    await expect(
      lockCoverLetterTool.handler({ tag: "../bad" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_tag" });
  });
});
