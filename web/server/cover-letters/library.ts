import "server-only";
import fs from "fs/promises";
import path from "path";
import { isValidTag } from "@/shared/lib/tag";
import { normalizeMarkdown } from "@/shared/lib/normalize-markdown";
import { coverLetterOptionalFields, type CoverLetterMeta, type CoverLetterMetaPatch } from "@/shared/types/cover-letters/meta-store";
import { atomicWriteFile, renameWithRetry } from "../file-ops";
import { hashText } from "../hash";
import { coverLetterItemDir, coverLetterStoragePath, coverLetterVersionPath, coverLetterVersionsDir } from "../profile-paths";
import { isCoverLetterVersionPinned, listSubmittedCoverLetters, renameSubmittedCoverLetterTag, writeSubmittedCoverLettersUnlocked } from "../submitted-cover-letters";
import { readCoverLetterMeta, writeCoverLetterMeta } from "./meta-store";
import { withCoverLetterMutation } from "./mutation-lock";
import { prepareCoverLetterTrash } from "./trash";

type Failure = { ok: false; reason: "invalid_tag" | "invalid_version" | "not_found" | "exists" | "in_use" };
type Result<T = { meta: CoverLetterMeta }> = ({ ok: true } & T) | Failure;

function fail(reason: Failure["reason"]): Failure {
  return { ok: false, reason };
}

export function coverLetterTextPath(profile: string, tag: string): string {
  return coverLetterStoragePath(path.join(coverLetterItemDir(profile, tag), "text.md"));
}

async function readText(file: string): Promise<string | null> {
  return fs.readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

function applyPatch(meta: CoverLetterMeta, patch: CoverLetterMetaPatch): CoverLetterMeta {
  const updated = { ...meta, format: patch.format ?? meta.format, updatedAt: new Date().toISOString() };
  for (const field of coverLetterOptionalFields) {
    const value = patch[field];
    if (value === null) delete updated[field];
    else if (value !== undefined) updated[field] = value;
  }
  return updated;
}

export async function createCoverLetter(
  profile: string, tag: string, text: string, patch: CoverLetterMetaPatch = {},
): Promise<Result> {
  if (!isValidTag(tag)) return fail("invalid_tag");
  return withCoverLetterMutation(profile, async () => {
    const dir = coverLetterItemDir(profile, tag);
    try {
      await fs.mkdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return fail("exists");
      throw error;
    }
    const normalized = normalizeMarkdown(text);
    const now = new Date().toISOString();
    const meta = applyPatch({
      tag, format: "standard", version: 1, textHash: hashText(normalized),
      createdAt: now, updatedAt: now, versions: [],
    }, patch);
    try {
      await atomicWriteFile(coverLetterTextPath(profile, tag), normalized);
      await writeCoverLetterMeta(profile, meta);
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      throw error;
    }
    return { ok: true, meta };
  });
}

export async function readCoverLetterText(profile: string, tag: string): Promise<string | null> {
  return isValidTag(tag) ? readText(coverLetterTextPath(profile, tag)) : null;
}

export async function readCoverLetterVersion(profile: string, tag: string, version: number): Promise<string | null> {
  if (!isValidTag(tag) || !Number.isSafeInteger(version) || version < 1) return null;
  const meta = await readCoverLetterMeta(profile, tag);
  if (!meta?.versions.some((entry) => entry.version === version)) return null;
  return readText(coverLetterVersionPath(profile, tag, version));
}

export async function readCoverLetter(profile: string, tag: string, version?: number) {
  if (!isValidTag(tag)) return null;
  const meta = await readCoverLetterMeta(profile, tag);
  if (!meta) return null;
  let text: string | null = null;
  if (version === undefined) {
    text = await readCoverLetterText(profile, tag);
  } else if (meta.versions.some((entry) => entry.version === version)) {
    text = await readText(coverLetterVersionPath(profile, tag, version));
  } else if (version === meta.version) {
    text = await readCoverLetterText(profile, tag);
  }
  return text === null ? null : { meta, text, version: version ?? meta.version };
}

export async function saveCoverLetterText(profile: string, tag: string, text: string): Promise<Result> {
  if (!isValidTag(tag)) return fail("invalid_tag");
  return withCoverLetterMutation(profile, async () => {
    const meta = await readCoverLetterMeta(profile, tag);
    const previous = await readCoverLetterText(profile, tag);
    if (!meta || previous === null) return fail("not_found");
    const normalized = normalizeMarkdown(text);
    if (normalized === previous) return { ok: true, meta };
    const updated = {
      ...meta,
      version: meta.lockedVersion === meta.version ? meta.version + 1 : meta.version,
      textHash: hashText(normalized),
      updatedAt: new Date().toISOString(),
    };
    const file = coverLetterTextPath(profile, tag);
    await atomicWriteFile(file, normalized);
    try {
      await writeCoverLetterMeta(profile, updated);
    } catch (error) {
      await atomicWriteFile(file, previous);
      throw error;
    }
    return { ok: true, meta: updated };
  });
}

export async function updateCoverLetterMeta(profile: string, tag: string, patch: CoverLetterMetaPatch): Promise<Result> {
  return renameCoverLetter(profile, tag, tag, patch);
}

export async function lockCoverLetterUnlocked(profile: string, tag: string): Promise<Result<{ meta: CoverLetterMeta; created: boolean }>> {
  if (!isValidTag(tag)) return fail("invalid_tag");
  const meta = await readCoverLetterMeta(profile, tag);
  const text = await readCoverLetterText(profile, tag);
  if (!meta || text === null) return fail("not_found");
  if (meta.lockedVersion === meta.version) return { ok: true, meta, created: false };
  const lockedAt = new Date().toISOString();
  const updated = {
    ...meta,
    lockedVersion: meta.version,
    updatedAt: lockedAt,
    versions: [...meta.versions, { version: meta.version, textHash: meta.textHash, lockedAt }],
  };
  await fs.mkdir(coverLetterVersionsDir(profile, tag), { recursive: true });
  const file = coverLetterVersionPath(profile, tag, meta.version);
  await atomicWriteFile(file, text);
  try {
    await writeCoverLetterMeta(profile, updated);
  } catch (error) {
    await fs.rm(file, { force: true });
    throw error;
  }
  return { ok: true, meta: updated, created: true };
}

export function lockCoverLetter(profile: string, tag: string) {
  return withCoverLetterMutation(profile, () => lockCoverLetterUnlocked(profile, tag));
}

export async function unlockCoverLetter(profile: string, tag: string, version?: number): Promise<Result> {
  if (!isValidTag(tag)) return fail("invalid_tag");
  if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) return fail("invalid_version");
  return withCoverLetterMutation(profile, async () => {
    const meta = await readCoverLetterMeta(profile, tag);
    const target = version ?? meta?.lockedVersion;
    if (!meta || target === undefined || !meta.versions.some((entry) => entry.version === target)) {
      return fail("not_found");
    }
    if (await isCoverLetterVersionPinned(profile, tag, target)) return fail("in_use");
    const updated = {
      ...meta,
      updatedAt: new Date().toISOString(),
      versions: meta.versions.filter((entry) => entry.version !== target),
    };
    if (updated.lockedVersion === target) delete updated.lockedVersion;
    const file = coverLetterVersionPath(profile, tag, target);
    await writeCoverLetterMeta(profile, updated);
    try {
      await fs.rm(file, { force: true });
    } catch (error) {
      await writeCoverLetterMeta(profile, meta);
      throw error;
    }
    return { ok: true, meta: updated };
  });
}

export async function renameCoverLetter(
  profile: string, from: string, to: string, patch: CoverLetterMetaPatch = {},
): Promise<Result> {
  if (!isValidTag(from) || !isValidTag(to)) return fail("invalid_tag");
  return withCoverLetterMutation(profile, async () => {
    const meta = await readCoverLetterMeta(profile, from);
    if (!meta) return fail("not_found");
    const updated = applyPatch({ ...meta, tag: to }, patch);
    if (from === to) {
      await writeCoverLetterMeta(profile, updated);
      return { ok: true, meta: updated };
    }
    const source = coverLetterItemDir(profile, from);
    const target = coverLetterItemDir(profile, to);
    const exists = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (exists) return fail("exists");
    await renameWithRetry(source, target);
    try {
      await writeCoverLetterMeta(profile, updated);
      await renameSubmittedCoverLetterTag(profile, from, to);
    } catch (error) {
      await renameWithRetry(target, source);
      await writeCoverLetterMeta(profile, meta);
      throw error;
    }
    return { ok: true, meta: updated };
  });
}

export async function deleteCoverLetter(profile: string, tag: string, { force = false } = {}): Promise<Result<object>> {
  if (!isValidTag(tag)) return fail("invalid_tag");
  return withCoverLetterMutation(profile, async () => {
    if (!(await readCoverLetterMeta(profile, tag))) return fail("not_found");
    const entries = await listSubmittedCoverLetters(profile);
    const remaining = Object.fromEntries(Object.entries(entries).filter(([, entry]) => entry.tag !== tag));
    const pinned = Object.keys(entries).length !== Object.keys(remaining).length;
    if (pinned && !force) return fail("in_use");
    const destination = await prepareCoverLetterTrash(profile, tag);
    if (pinned) await writeSubmittedCoverLettersUnlocked(profile, remaining);
    try {
      await renameWithRetry(coverLetterItemDir(profile, tag), destination);
    } catch (error) {
      if (pinned) await writeSubmittedCoverLettersUnlocked(profile, entries);
      throw error;
    }
    return { ok: true };
  });
}

