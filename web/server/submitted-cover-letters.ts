import "server-only";
import fs from "fs/promises";
import { isValidTag } from "@/shared/lib/tag";
import type { SubmittedCoverLetterEntry } from "@/shared/types/submitted-cover-letters";
import { lockCoverLetterUnlocked } from "./cover-letters/library";
import { withCoverLetterMutation } from "./cover-letters/mutation-lock";
import { atomicWriteFile } from "./file-ops";
import { submittedCoverLettersPath } from "./profile-paths";

type Entries = Record<string, SubmittedCoverLetterEntry>;

export async function listSubmittedCoverLetters(profile: string): Promise<Entries> {
  const file = submittedCoverLettersPath(profile);
  const raw = await fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "{}";
    throw error;
  });
  const entries = JSON.parse(raw) as Entries | null;
  if (!entries || typeof entries !== "object" || Array.isArray(entries) ||
      Object.values(entries).some((entry) => !entry || typeof entry.tag !== "string" || !isValidTag(entry.tag) ||
        !Number.isSafeInteger(entry.version) || entry.version < 1 ||
        typeof entry.textHash !== "string" || typeof entry.at !== "string")) {
    throw new Error("Invalid submitted cover letter index");
  }
  return entries;
}

export async function readSubmittedCoverLetter(profile: string, jobId: string): Promise<SubmittedCoverLetterEntry | null> {
  const entries = await listSubmittedCoverLetters(profile);
  return Object.hasOwn(entries, jobId) ? entries[jobId] : null;
}

export async function setSubmittedCoverLetter(profile: string, jobId: string, tag: string | null) {
  return withCoverLetterMutation(profile, async () => {
    const result = await prepareSubmittedCoverLetterUnlocked(profile, jobId, tag);
    if (!result.ok) return result;
    if (result.entries) await writeSubmittedCoverLettersUnlocked(profile, result.entries);
    return { ok: true as const, submitted: result.submitted, changed: result.entries !== null };
  });
}

export async function prepareSubmittedCoverLetterUnlocked(profile: string, jobId: string, tag: string | null) {
  const entries = await listSubmittedCoverLetters(profile);
  const existing = Object.hasOwn(entries, jobId) ? entries[jobId] : undefined;
  if (tag === null) {
    delete entries[jobId];
    return { ok: true as const, entries: existing ? entries : null, submitted: null };
  }
  const locked = await lockCoverLetterUnlocked(profile, tag);
  if (!locked.ok) return locked;
  const { version, textHash } = locked.meta;
  if (existing?.tag === tag && existing.version === version && existing.textHash === textHash) {
    return { ok: true as const, entries: null, submitted: existing };
  }
  const submitted = { tag, version, textHash, at: new Date().toISOString() };
  return { ok: true as const, entries: { ...entries, [jobId]: submitted }, submitted };
}

export async function clearSubmittedCoverLetter(profile: string, jobId: string): Promise<void> {
  await setSubmittedCoverLetter(profile, jobId, null);
}

export async function isCoverLetterVersionPinned(profile: string, tag: string, version: number): Promise<boolean> {
  const entries = await listSubmittedCoverLetters(profile);
  return Object.values(entries).some((entry) => entry.tag === tag && entry.version === version);
}

export async function renameSubmittedCoverLetterTag(profile: string, from: string, to: string): Promise<void> {
  const entries = await listSubmittedCoverLetters(profile);
  const matching = Object.values(entries).filter((entry) => entry.tag === from);
  if (!matching.length) return;
  for (const entry of matching) entry.tag = to;
  await writeSubmittedCoverLettersUnlocked(profile, entries);
}

export async function writeSubmittedCoverLettersUnlocked(profile: string, entries: Entries): Promise<void> {
  await atomicWriteFile(submittedCoverLettersPath(profile), JSON.stringify(entries, null, 2));
}

