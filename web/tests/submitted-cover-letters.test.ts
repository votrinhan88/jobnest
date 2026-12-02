import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, expect, it } from "vitest";
import * as library from "@/server/cover-letters/library";
import * as store from "@/server/submitted-cover-letters";
import { makeDataDir, removeDataDir } from "./helpers";

let dir: string;
const profile = "alice";
beforeEach(async () => { dir = await makeDataDir(); });
afterEach(async () => { await removeDataDir(dir); });

it("serializes concurrent attachments and pins the frozen text", async () => {
  expect(await store.readSubmittedCoverLetter(profile, "job-1")).toBeNull();
  await library.createCoverLetter(profile, "letter", "First");
  await Promise.all(["job-1", "job-2"].map((job) => store.setSubmittedCoverLetter(profile, job, "letter")));
  const entries = await store.listSubmittedCoverLetters(profile);
  expect(Object.keys(entries).sort()).toEqual(["job-1", "job-2"]);
  expect(JSON.parse(await fs.readFile(path.join(dir, profile, "submitted_cover_letters.json"), "utf8"))).toEqual(entries);
  expect(entries["job-1"]).toMatchObject({ tag: "letter", version: 1, textHash: expect.any(String), at: expect.any(String) });
  await library.saveCoverLetterText(profile, "letter", "Second");
  expect(await library.readCoverLetterVersion(profile, "letter", 1)).toBe("First");
  expect(await library.unlockCoverLetter(profile, "letter", 1)).toEqual({ ok: false, reason: "in_use" });
  await store.clearSubmittedCoverLetter(profile, "job-1");
  expect(await store.readSubmittedCoverLetter(profile, "job-1")).toBeNull();
  expect(await store.isCoverLetterVersionPinned(profile, "letter", 1)).toBe(true);
});

it("migrates pins on rename and clears them on forced deletion", async () => {
  expect(await store.listSubmittedCoverLetters(profile)).toEqual({});
  await library.createCoverLetter(profile, "letter", "First");
  await library.createCoverLetter(profile, "other", "Other");
  await store.setSubmittedCoverLetter(profile, "job-1", "letter");
  expect(await library.renameCoverLetter(profile, "letter", "other")).toEqual({ ok: false, reason: "exists" });
  expect(await library.renameCoverLetter(profile, "letter", "renamed")).toMatchObject({ ok: true, meta: { tag: "renamed" } });
  expect(await library.readCoverLetterVersion(profile, "renamed", 1)).toBe("First");
  expect(await store.readSubmittedCoverLetter(profile, "job-1")).toMatchObject({ tag: "renamed" });
  expect(await library.deleteCoverLetter(profile, "renamed")).toEqual({ ok: false, reason: "in_use" });
  expect(await library.deleteCoverLetter(profile, "renamed", { force: true })).toEqual({ ok: true });
  expect(await store.readSubmittedCoverLetter(profile, "job-1")).toBeNull();
});

