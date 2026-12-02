import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyRewrite, deleteResume, getForkMerge, importFile, importText, listResumes, lockResume, readOriginal, readResumeText, renameResume, resolveFork, saveResumeText } from "@/server/resumes/library";
import { makeDataDir, pdfWithLines, removeDataDir, seedProfile, tinyPdf } from "@/tests/helpers";
import { extractText, isSupportedFile } from "@/server/resumes/extract";
import fs from "fs/promises";
import { structurePdf, type PdfItem } from "@/shared/lib/resumes/pdf-structure";

describe("resumes-edit", () => {
  let dataDir: string;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  const bytes = (text: string) => new TextEncoder().encode(text);


  describe("saveResumeText", () => {
    it("replaces the text, keeps the version and keeps the original file", async () => {
      await importFile("alice", "backend", "cv.md", bytes("# Jane\n\nPython"));
      const result = await saveResumeText("alice", "backend", "# Jane\n\nPython and Go");

      expect(result).toEqual({ ok: true, version: 1 });
      expect(await readResumeText("alice", "backend")).toBe("# Jane\n\nPython and Go");
      const original = await readOriginal("alice", "backend");
      expect(new TextDecoder().decode(original?.bytes)).toBe("# Jane\n\nPython");
      const [meta] = await listResumes("alice");
      expect(meta).toMatchObject({ version: 1, edited: true });
    });

    it("keeps the version when the text does not change", async () => {
      await importFile("alice", "backend", "cv.md", bytes("# Jane"));
      expect(await saveResumeText("alice", "backend", "# Jane")).toEqual({ ok: true, version: 1 });
    });

    it("rejects empty text, a bad tag and a missing resume", async () => {
      await importFile("alice", "backend", "cv.md", bytes("# Jane"));
      expect(await saveResumeText("alice", "backend", "  \n")).toEqual({ ok: false, reason: "empty" });
      expect(await saveResumeText("alice", "Bad Tag", "x")).toEqual({ ok: false, reason: "invalid_tag" });
      expect(await saveResumeText("alice", "other", "x")).toEqual({ ok: false, reason: "not_found" });
    });
  });


  describe("applyRewrite", () => {
    it("replaces one exact line", () => {
      const result = applyRewrite("A\nDeveloped ML systems.\nB", "Developed ML systems.", "Built ML systems.");
      expect(result).toEqual({ ok: true, text: "A\nBuilt ML systems.\nB" });
    });

    it("ignores surrounding space on the original", () => {
      const result = applyRewrite("- Developed ML systems.", "  Developed ML systems. ", "Built ML systems.");
      expect(result).toEqual({ ok: true, text: "- Built ML systems." });
    });

    it("fails when the original is not in the text", () => {
      expect(applyRewrite("A", "Z", "Y")).toEqual({ ok: false, reason: "not_found" });
    });

    it("does not replace an original that is only part of a longer line", () => {
      expect(applyRewrite("Managed projects across teams", "Managed projects", "Led projects")).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    it("preserves indentation and bullet prefixes on a matched line", () => {
      expect(applyRewrite("  - Managed projects", "Managed projects", "Led projects")).toEqual({
        ok: true,
        text: "  - Led projects",
      });
    });

    it("fails when the original appears more than once", () => {
      expect(applyRewrite("Z\nZ", "Z", "Y")).toEqual({ ok: false, reason: "ambiguous" });
    });

    it("fails on an empty original", () => {
      expect(applyRewrite("A", "  ", "Y")).toEqual({ ok: false, reason: "not_found" });
    });
  });
});

describe("resumes-extract", () => {
  const bytes = (text: string) => new TextEncoder().encode(text);


  describe("isSupportedFile", () => {
    it("accepts pdf, tex, md and txt in any letter case", () => {
      for (const name of ["a.pdf", "a.TEX", "a.Md", "a.txt"]) expect(isSupportedFile(name)).toBe(true);
    });

    it("rejects other types and names without an extension", () => {
      for (const name of ["a.docx", "a.exe", "resume"]) expect(isSupportedFile(name)).toBe(false);
    });
  });


  describe("extractText", () => {
    it("returns plain text and markdown as they are, with line breaks normalised", async () => {
      expect(await extractText("a.txt", bytes("one\r\ntwo\n"))).toBe("one\ntwo");
      expect(await extractText("a.md", bytes("# Jane\n\n- Python\n"))).toBe("# Jane\n\n- Python");
    });

    it("removes a byte-order mark", async () => {
      expect(await extractText("a.txt", bytes("\uFEFFhello"))).toBe("hello");
    });

    it("strips LaTeX commands and keeps the visible words", async () => {
      const tex = [
        "% a comment",
        "\\documentclass{article}",
        "\\usepackage{hyperref}",
        "\\begin{document}",
        "\\section{Experience}",
        "\\textbf{Research Assistant} at \\textit{Example Lab}",
        "\\href{https://example.com}{Portfolio}",
        "\\item Built ETL jobs \\& tests",
        "\\end{document}",
      ].join("\n");
      const text = await extractText("cv.tex", bytes(tex));
      expect(text).toContain("Experience");
      expect(text).toContain("Research Assistant at Example Lab");
      expect(text).toContain("Portfolio");
      expect(text).toContain("Built ETL jobs & tests");
      expect(text).not.toMatch(/\\|documentclass|usepackage|a comment|\{|\}/);
    });

    it("reads the text of a pdf", async () => {
      const text = await extractText("cv.pdf", tinyPdf("Python and SQL engineer"));
      expect(text).toContain("Python and SQL engineer");
    });

    it("reads headings from the font size of a pdf", async () => {
      const pdf = pdfWithLines([
        { text: "Jane Doe", size: 24, y: 740 },
        { text: "Experience", size: 16, y: 700 },
        { text: "Wrote code", size: 10, y: 680 },
        { text: "Wrote more code", size: 10, y: 668 },
      ]);
      const text = await extractText("cv.pdf", pdf);
      expect(text).toContain("# Jane Doe");
      expect(text).toContain("## Experience");
    });

    it("throws a clear error for a pdf that cannot be read", async () => {
      await expect(extractText("cv.pdf", bytes("not a pdf"))).rejects.toThrow(/pdf/i);
    });

    it("throws for an unsupported file type", async () => {
      await expect(extractText("cv.docx", bytes("x"))).rejects.toThrow(/unsupported/i);
    });
  });
});

describe("resumes-library", () => {
  let dataDir: string;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  const bytes = (text: string) => new TextEncoder().encode(text);


  describe("importFile", () => {
    it("stores the original, the text and the details under the tag", async () => {
      const result = await importFile("alice", "backend", "cv.md", bytes("# Jane\n\nPython"));
      expect(result).toMatchObject({ ok: true, tag: "backend", version: 1 });
      expect(await readResumeText("alice", "backend")).toBe("# Jane\n\nPython");
      const original = await readOriginal("alice", "backend");
      expect(original?.ext).toBe("md");
      expect(new TextDecoder().decode(original?.bytes)).toBe("# Jane\n\nPython");
    });

    it("lists the resumes with version, import time and text hash", async () => {
      await importFile("alice", "backend", "cv.txt", bytes("hello"));
      const [item] = await listResumes("alice");
      expect(item).toMatchObject({ tag: "backend", version: 1, ext: "txt" });
      expect(item.importedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(item.textHash).toMatch(/^[0-9a-f]{16,}$/);
    });

    it("refuses a second import under the same tag", async () => {
      await importFile("alice", "backend", "cv.txt", bytes("one"));
      const second = await importFile("alice", "backend", "cv2.txt", bytes("two"));
      expect(second).toEqual({ ok: false, reason: "exists" });
      expect(await readResumeText("alice", "backend")).toBe("one");
    });

    it("rejects an invalid tag", async () => {
      expect(await importFile("alice", "Not Valid", "cv.txt", bytes("x"))).toEqual({
        ok: false,
        reason: "invalid_tag",
      });
    });

    it("rejects an unsupported file type", async () => {
      expect(await importFile("alice", "backend", "cv.docx", bytes("x"))).toEqual({
        ok: false,
        reason: "unsupported_type",
      });
    });

    it("rejects a file with no text", async () => {
      expect(await importFile("alice", "backend", "cv.txt", bytes("  \n "))).toEqual({
        ok: false,
        reason: "empty",
      });
    });

    it("rejects a file that is too large", async () => {
      const big = new Uint8Array(6 * 1024 * 1024);
      expect(await importFile("alice", "backend", "cv.txt", big)).toEqual({ ok: false, reason: "too_large" });
    });

    it("reports a pdf that cannot be read", async () => {
      const result = await importFile("alice", "backend", "cv.pdf", bytes("not a pdf"));
      expect(result).toMatchObject({ ok: false, reason: "unreadable" });
    });

    it("does not leave a half-written resume after a failed import", async () => {
      await importFile("alice", "backend", "cv.pdf", bytes("not a pdf"));
      expect(await listResumes("alice")).toEqual([]);
    });
  });


  describe("importText", () => {
    it("saves pasted text as a text resume", async () => {
      const result = await importText("alice", "pasted", "Python and SQL");
      expect(result).toMatchObject({ ok: true, tag: "pasted", version: 1 });
      const [item] = await listResumes("alice");
      expect(item).toMatchObject({ tag: "pasted", ext: "txt" });
      expect(await readResumeText("alice", "pasted")).toBe("Python and SQL");
    });
  });


  describe("listResumes", () => {
    it("returns an empty list when the profile has no resumes", async () => {
      expect(await listResumes("alice")).toEqual([]);
    });

    it("sorts by tag", async () => {
      await importText("alice", "b", "x");
      await importText("alice", "a", "x");
      expect((await listResumes("alice")).map((r) => r.tag)).toEqual(["a", "b"]);
    });

    it("ignores the old builder files", async () => {
      await fs.mkdir(`${dataDir}/alice/resumes`, { recursive: true });
      await fs.writeFile(`${dataDir}/alice/resumes/old.json`, "{}");
      expect(await listResumes("alice")).toEqual([]);
    });
  });


  describe("read helpers", () => {
    it("return null for a missing tag or an invalid tag", async () => {
      expect(await readResumeText("alice", "missing")).toBeNull();
      expect(await readOriginal("alice", "missing")).toBeNull();
      expect(await readResumeText("alice", "../x")).toBeNull();
    });
  });


  describe("renameResume", () => {
    it("moves the resume to the new tag", async () => {
      await importText("alice", "old", "text");
      expect(await renameResume("alice", "old", "new")).toEqual({
        ok: true,
        tag: "new",
        moves: { old: "new" },
      });
      expect(await readResumeText("alice", "new")).toBe("text");
      expect(await readResumeText("alice", "old")).toBeNull();
    });

    it("reports a missing source, an existing target and an invalid tag", async () => {
      await importText("alice", "a", "x");
      await importText("alice", "b", "x");
      expect(await renameResume("alice", "nope", "c")).toEqual({ ok: false, reason: "not_found" });
      expect(await renameResume("alice", "a", "b")).toEqual({ ok: false, reason: "exists" });
      expect(await renameResume("alice", "a", "Bad Tag")).toEqual({ ok: false, reason: "invalid_tag" });
    });
  });


  describe("deleteResume", () => {
    it("removes the resume", async () => {
      await importText("alice", "a", "x");
      expect(await deleteResume("alice", "a")).toMatchObject({ ok: true, orphaned: [] });
      expect(await listResumes("alice")).toEqual([]);
    });

    it("reports a missing resume", async () => {
      expect(await deleteResume("alice", "a")).toEqual({ ok: false, reason: "not_found" });
    });
  });


  describe("deleting a fork", () => {
    it("keeps the root's original file, text and fork link of its other forks", async () => {
      await importFile("alice", "root", "cv.md", bytes("# Jane\n\nPython"));
      await importText("alice", "fork-a", "A text", "root");
      await importText("alice", "fork-b", "B text", "root");
      await deleteResume("alice", "fork-a");
      await deleteResume("alice", "fork-b");
      expect((await readOriginal("alice", "root"))?.ext).toBe("md");
      expect(await readResumeText("alice", "root")).toContain("Python");
      expect((await listResumes("alice")).map((m) => m.tag)).toEqual(["root", "root-v1"]);
    });
  });
});

describe("resumes-parent", () => {
  let dataDir: string;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  const parentOf = async (tag: string) => (await listResumes("alice")).find((r) => r.tag === tag)?.parent;


  describe("resume parent", () => {
    it("stores the snapshot tag of the parent in the details of a fork", async () => {
      await importText("alice", "base", "Jane");
      await importText("alice", "base-ml", "Jane ML", "base");
      expect(await parentOf("base-ml")).toBe("base-v1");
      expect(await parentOf("base")).toBeUndefined();
    });

    it("ignores a parent that does not exist, is invalid or is the tag itself", async () => {
      await importText("alice", "a", "one", "ghost");
      await importText("alice", "b", "two", "Bad Tag");
      await importText("alice", "c", "three", "c");
      for (const tag of ["a", "b", "c"]) expect(await parentOf(tag)).toBeUndefined();
    });

    it("follows a renamed parent", async () => {
      await importText("alice", "base", "Jane");
      await importText("alice", "fork", "Jane 2", "base");
      await renameResume("alice", "base", "root");
      expect(await parentOf("fork")).toBe("root-v1");
    });

    it("turns the children of a deleted snapshot into roots, so a reused tag does not adopt them", async () => {
      await importText("alice", "base", "Jane");
      await importText("alice", "fork", "Jane 2", "base");
      await deleteResume("alice", "base", { snapshots: true });
      expect(await parentOf("fork")).toBeUndefined();
      await importText("alice", "base", "New base");
      await importText("alice", "other", "Other", "base");
      expect(await parentOf("fork")).toBeUndefined();
    });

    it("keeps a renamed fork linked to its parent", async () => {
      await importText("alice", "base", "Jane");
      await importText("alice", "fork", "Jane 2", "base");
      await renameResume("alice", "fork", "fork-2");
      expect(await parentOf("fork-2")).toBe("base-v1");
    });
  });
});

describe("resumes-pdf-structure", () => {
  function item(str: string, x: number, y: number, size: number, width = str.length * size * 0.5): PdfItem {
    return { str, x, y, size, width };
  }


  function line(str: string, y: number, size = 10, x = 50): PdfItem[] {
    return [item(str, x, y, size)];
  }


  describe("structurePdf", () => {
    it("returns null when the page has one size and no bullets", () => {
      const pages = [[...line("Jane Doe", 700), ...line("Python engineer", 686), ...line("Built things", 672)]];
      expect(structurePdf(pages)).toBeNull();
    });

    it("marks the largest size as the title and the next size as a section heading", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("Experience", 720, 14),
          ...line("Wrote code for a living", 700),
          ...line("Wrote more code", 688),
          ...line("Education", 650, 14),
          ...line("A university", 630),
        ],
      ];
      const text = structurePdf(pages)!;
      expect(text).toContain("# Jane Doe");
      expect(text).toContain("## Experience");
      expect(text).toContain("## Education");
      expect(text).toContain("Wrote code for a living");
      expect(text).not.toContain("# Wrote");
    });

    it("turns bullet glyphs into list items and joins wrapped lines", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("Skills", 730, 14),
          ...[item("•", 50, 710, 10, 5), item("Built a pipeline that", 62, 710, 10)],
          ...line("moved data nightly", 698, 10, 62),
          ...[item("-", 50, 686, 10, 5), item("Wrote tests", 62, 686, 10)],
        ],
      ];
      const text = structurePdf(pages)!;
      expect(text).toContain("- Built a pipeline that moved data nightly");
      expect(text).toContain("- Wrote tests");
    });

    it("joins the contact items under the title with a pipe", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("Sydney, Australia  •  +61 400 000 000  •  jane@example.com", 740),
          ...line("Experience", 710, 14),
          ...line("Did work", 690),
        ],
      ];
      const text = structurePdf(pages)!;
      expect(text).toContain("Sydney, Australia | +61 400 000 000 | jane@example.com");
    });

    it("puts a date at the right edge after the row separator", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("Experience", 730, 14),
          item("Engineer, Example Co", 50, 710, 10),
          item("Jan 2023 – Present", 450, 710, 10),
          ...line("Did work", 696),
        ],
      ];
      expect(structurePdf(pages)!).toContain("Engineer, Example Co :: Jan 2023 – Present");
    });

    it("keeps items on one line in reading order and separates blocks by a blank line", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...[item("World", 100, 730, 10, 25), item("Hello", 50, 730, 10, 25)],
          ...line("Far below", 650),
        ],
      ];
      const text = structurePdf(pages)!;
      expect(text).toContain("Hello World");
      expect(text).toMatch(/Hello World\n\nFar below/);
    });

    it("reads pages in order", () => {
      const pages = [
        [...line("Jane Doe", 760, 22), ...line("One", 730)],
        [...line("Experience", 760, 14), ...line("Two", 730)],
      ];
      const text = structurePdf(pages)!;
      expect(text.indexOf("One")).toBeLessThan(text.indexOf("Two"));
    });

    it("drops icon glyphs that lead a contact item", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("+ Melbourne, VIC | Âƒ +61 400 000 000 | # jane@example.com | Ãï jane-doe", 740),
          ...line("Experience", 710, 14),
          ...line("Did work", 690),
        ],
      ];
      const text = structurePdf(pages)!;
      expect(text).toContain("Melbourne, VIC | +61 400 000 000 | jane@example.com | jane-doe");
    });

    it("joins a word that a line break split with a hyphen", () => {
      const pages = [
        [
          ...line("Jane Doe", 760, 22),
          ...line("About", 730, 14),
          ...line("Expert in the instal-", 710),
          ...line("lation of analyzers.", 698),
        ],
      ];
      expect(structurePdf(pages)!).toContain("Expert in the installation of analyzers.");
    });

    it("drops a page number at the foot of a page", () => {
      const pages = [
        [...line("Jane Doe", 760, 22), ...line("One", 730), ...line("1", 30)],
        [...line("Experience", 760, 14), ...line("Two", 730), ...line("2", 30)],
      ];
      const text = structurePdf(pages)!;
      expect(text).not.toMatch(/^\d$/m);
      expect(text).toContain("Two");
    });
  });
});

describe("resumes-resolve", () => {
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


  async function setupConflict(
    base = "a\nb\nc",
    fork = "a\nOURS\nc",
    next = "a\nTHEIRS\nc",
  ) {
    await importText("alice", "a", base);
    await importText("alice", "fork", fork, "a");
    await saveResumeText("alice", "a", next);
    await lockResume("alice", "a");
  }


  describe("getForkMerge", () => {
    it("returns template, forkHash, baseTag and parentTag when the fork conflicts", async () => {
      await setupConflict();
      const res = await getForkMerge("alice", "fork");
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.baseTag).toBe("a-v1");
      expect(res.parentTag).toBe("a-v2");
      expect(res.forkHash).toBe((await meta("fork"))?.textHash);
      expect(res.template.conflicts).toHaveLength(1);
      expect(res.template.conflicts[0]).toMatchObject({
        kind: "text",
        base: ["b"],
        ours: ["OURS"],
        theirs: ["THEIRS"],
      });
    });

    it("reports locked, no_parent, not_found, invalid_tag and no_conflicts", async () => {
      await importText("alice", "a", "a\nb\nc\nd");
      await importText("alice", "fork", "a\nB\nc\nd", "a");

      expect(await getForkMerge("alice", "../bad")).toEqual({ ok: false, reason: "invalid_tag" });
      expect(await getForkMerge("alice", "ghost")).toEqual({ ok: false, reason: "not_found" });
      expect(await getForkMerge("alice", "a")).toEqual({ ok: false, reason: "no_parent" });
      expect(await getForkMerge("alice", "a-v1")).toEqual({ ok: false, reason: "locked" });
      expect(await getForkMerge("alice", "fork")).toEqual({ ok: false, reason: "no_conflicts" });

      await saveResumeText("alice", "a", "a\nb\nc\nD");
      await lockResume("alice", "a");
      expect(await getForkMerge("alice", "fork")).toEqual({ ok: false, reason: "no_conflicts" });
    });
  });


  describe("resolveFork", () => {
    it("resolves with fork pick, creates no snapshot when text equals fork, and repins parent", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      const result = await resolveFork("alice", "fork", {
        forkHash: prep.forkHash,
        parentTag: prep.parentTag,
        picks: [{ id, pick: "fork" }],
      });
      expect(result).toEqual({ ok: true, changed: false, version: 1, parent: "a-v2", moved: 0 });
      expect(await readResumeText("alice", "fork")).toBe("a\nOURS\nc");
      expect((await meta("fork"))?.parent).toBe("a-v2");
      expect(await tags()).not.toContain("fork-v1");
    });

    it("resolves with parent pick, locks snapshot first, writes merged text and repins parent", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      const result = await resolveFork("alice", "fork", {
        forkHash: prep.forkHash,
        parentTag: prep.parentTag,
        picks: [{ id, pick: "parent" }],
      });
      expect(result).toEqual({ ok: true, changed: true, version: 2, parent: "a-v2", moved: 0 });
      expect(await readResumeText("alice", "fork-v1")).toBe("a\nOURS\nc");
      expect(await readResumeText("alice", "fork")).toBe("a\nTHEIRS\nc");
      expect((await meta("fork"))?.parent).toBe("a-v2");
    });

    it("resolves with both pick (fork lines first)", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      const result = await resolveFork("alice", "fork", {
        forkHash: prep.forkHash,
        parentTag: prep.parentTag,
        picks: [{ id, pick: "both" }],
      });
      expect(result).toMatchObject({ ok: true, changed: true, parent: "a-v2" });
      expect(await readResumeText("alice", "fork")).toBe("a\nOURS\nTHEIRS\nc");
    });

    it("resolves with custom text pick", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      const result = await resolveFork("alice", "fork", {
        forkHash: prep.forkHash,
        parentTag: prep.parentTag,
        picks: [{ id, pick: "custom", text: "CUSTOM" }],
      });
      expect(result).toMatchObject({ ok: true, changed: true, parent: "a-v2" });
      expect(await readResumeText("alice", "fork")).toBe("a\nCUSTOM\nc");
    });

    it("accepts a whole-document string as an alternative to picks when hashes match", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");

      const result = await resolveFork("alice", "fork", {
        forkHash: prep.forkHash,
        parentTag: prep.parentTag,
        document: "a\nWHOLE\nc",
      });
      expect(result).toMatchObject({ ok: true, changed: true, version: 2, parent: "a-v2" });
      expect(await readResumeText("alice", "fork")).toBe("a\nWHOLE\nc");
      expect(await readResumeText("alice", "fork-v1")).toBe("a\nOURS\nc");
    });

    it("rejects stale fork hash or stale parent tag without writing", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      await saveResumeText("alice", "fork", "a\nEDITED\nc");
      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [{ id, pick: "parent" }],
        })
      ).toEqual({ ok: false, reason: "stale" });

      const prep2 = await getForkMerge("alice", "fork");
      if (!prep2.ok) throw new Error("expected conflict");
      await saveResumeText("alice", "a", "a\nTHEIRS2\nc");
      await lockResume("alice", "a");
      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep2.forkHash,
          parentTag: prep2.parentTag,
          picks: [{ id: prep2.template.conflicts[0].id, pick: "parent" }],
        })
      ).toEqual({ ok: false, reason: "stale" });
      expect((await meta("fork"))?.parent).toBe("a-v1");
    });

    it("rejects missing, unknown, or invalid picks and unresolved markers in document", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");

      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [],
        })
      ).toEqual({ ok: false, reason: "invalid_pick" });

      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [{ id: "nope", pick: "fork" }],
        })
      ).toEqual({ ok: false, reason: "invalid_pick" });

      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          document: "a\n<<<<<<< UNRESOLVED: conflict-1 >>>>>>>\nc",
        })
      ).toEqual({ ok: false, reason: "invalid_pick" });

      expect(
        await resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          document: "   ",
        })
      ).toEqual({ ok: false, reason: "invalid_pick" });
    });

    it("rejects locked fork, missing fork and fork with no parent", async () => {
      await importText("alice", "a", "a\nb");
      await lockResume("alice", "a");
      expect(await resolveFork("alice", "a-v1", { forkHash: "x", parentTag: "y", picks: [] })).toEqual({
        ok: false,
        reason: "locked",
      });
      expect(await resolveFork("alice", "a", { forkHash: "x", parentTag: "y", picks: [] })).toEqual({
        ok: false,
        reason: "no_parent",
      });
      expect(await resolveFork("alice", "ghost", { forkHash: "x", parentTag: "y", picks: [] })).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    it("serializes concurrent resolveFork calls under the profile mutation lock", async () => {
      await setupConflict();
      const prep = await getForkMerge("alice", "fork");
      if (!prep.ok) throw new Error("expected conflict");
      const id = prep.template.conflicts[0].id;

      const [first, second] = await Promise.all([
        resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [{ id, pick: "parent" }],
        }),
        resolveFork("alice", "fork", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [{ id, pick: "both" }],
        }),
      ]);
      expect(first).toMatchObject({ ok: true, parent: "a-v2" });
      expect(second).toEqual({ ok: false, reason: "stale" });
      expect(await readResumeText("alice", "fork")).toBe("a\nTHEIRS\nc");
    });
  });
});
