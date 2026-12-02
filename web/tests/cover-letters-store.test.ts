import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as library from "@/server/cover-letters/library";
import { listCoverLetters } from "@/server/cover-letters/meta-store";
import { makeDataDir, removeDataDir } from "./helpers";

let dir: string;
const profile = "alice";
beforeEach(async () => { dir = await makeDataDir(); });
afterEach(async () => { await removeDataDir(dir); });

it("persists standalone Markdown and lists metadata", async () => {
  expect(await library.createCoverLetter(profile, "letter", "Hello\r\nWorld")).toMatchObject({ ok: true });
  expect(await fs.readFile(path.join(dir, profile, "cover-letters", "letter", "text.md"), "utf8")).toBe("Hello\nWorld");
  expect(await library.readCoverLetterText(profile, "letter")).toBe("Hello\nWorld");
  expect(await listCoverLetters(profile)).toMatchObject([{ tag: "letter", version: 1, format: "standard", versions: [] }]);
  expect(await library.createCoverLetter(profile, "letter", "Duplicate")).toEqual({ ok: false, reason: "exists" });
});

it.each(["../bad", "con", "two--parts"])("rejects unsafe tag %s", async (tag) => {
  expect(await library.createCoverLetter(profile, tag, "Hello")).toEqual({ ok: false, reason: "invalid_tag" });
  expect(await library.readCoverLetterText(profile, tag)).toBeNull();
});

it("bumps once when editing a frozen version and preserves its text", async () => {
  expect(await library.createCoverLetter(profile, "letter", "First")).toMatchObject({ ok: true });
  expect(await library.lockCoverLetter(profile, "letter")).toMatchObject({ ok: true, created: true });
  expect(await library.lockCoverLetter(profile, "letter")).toMatchObject({ ok: true, created: false });
  expect(await library.saveCoverLetterText(profile, "letter", "First")).toMatchObject({ meta: { version: 1, lockedVersion: 1 } });
  expect(await library.saveCoverLetterText(profile, "letter", "Second")).toMatchObject({ meta: { version: 2 } });
  expect(await library.saveCoverLetterText(profile, "letter", "Third")).toMatchObject({ meta: { version: 2 } });
  expect(await library.readCoverLetterVersion(profile, "letter", 1)).toBe("First");
  expect(await library.unlockCoverLetter(profile, "letter", 1)).toMatchObject({ ok: true, meta: { version: 2, versions: [] } });
  expect(await library.readCoverLetterVersion(profile, "letter", 1)).toBeNull();
  await library.lockCoverLetter(profile, "letter");
  const unlocked = await library.unlockCoverLetter(profile, "letter");
  expect(unlocked).toMatchObject({ ok: true, meta: { version: 2, versions: [] } });
  expect(unlocked.ok && unlocked.meta.lockedVersion).toBeUndefined();
});

it("updates metadata without changing text and deletes the letter", async () => {
  expect(await library.createCoverLetter(profile, "letter", "Hello", { jobId: "job-1" })).toMatchObject({ ok: true });
  const updated = await library.updateCoverLetterMeta(profile, "letter", { jobId: null, refCode: "ABC" });
  expect(updated).toMatchObject({ ok: true, meta: { refCode: "ABC", version: 1 } });
  expect(updated.ok && updated.meta.jobId).toBeUndefined();
  expect(await library.readCoverLetterText(profile, "letter")).toBe("Hello");
  expect(await library.deleteCoverLetter(profile, "letter")).toEqual({ ok: true });
  expect(await library.readCoverLetterText(profile, "letter")).toBeNull();
});

