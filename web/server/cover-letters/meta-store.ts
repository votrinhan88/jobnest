import "server-only";
import fs from "fs/promises";
import path from "path";
import { isValidTag } from "@/shared/lib/tag";
import type { CoverLetterMeta, CoverLetterVersionEntry } from "@/shared/types/cover-letters/meta-store";
import { atomicWriteFile } from "../file-ops";
import { coverLetterItemDir, coverLettersDir, coverLetterStoragePath } from "../profile-paths";

function isVersionEntry(entry: CoverLetterVersionEntry | null): boolean {
  return !!entry && Number.isSafeInteger(entry.version) && entry.version > 0 &&
    typeof entry.textHash === "string" && typeof entry.lockedAt === "string";
}

export async function readCoverLetterMeta(profile: string, tag: string): Promise<CoverLetterMeta | null> {
  if (!isValidTag(tag)) return null;
  try {
    const file = coverLetterStoragePath(path.join(coverLetterItemDir(profile, tag), "meta.json"));
    const meta = JSON.parse(await fs.readFile(file, "utf8")) as CoverLetterMeta | null;
    if (meta?.tag === tag && (meta.format === "standard" || meta.format === "selection-criteria") &&
        Number.isSafeInteger(meta.version) && meta.version > 0 && typeof meta.textHash === "string" &&
        typeof meta.createdAt === "string" && typeof meta.updatedAt === "string" &&
        Array.isArray(meta.versions) && meta.versions.every(isVersionEntry)) return meta;
    return null;
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function writeCoverLetterMeta(profile: string, meta: CoverLetterMeta): Promise<void> {
  const file = coverLetterStoragePath(path.join(coverLetterItemDir(profile, meta.tag), "meta.json"));
  await atomicWriteFile(file, JSON.stringify(meta, null, 2));
}

export async function listCoverLetters(profile: string, jobId?: string): Promise<CoverLetterMeta[]> {
  const entries = await fs.readdir(coverLettersDir(profile), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const tags = entries.filter((entry) => entry.isDirectory() && isValidTag(entry.name)).map((entry) => entry.name).sort();
  const metas = await Promise.all(tags.map((tag) => readCoverLetterMeta(profile, tag)));
  return metas.filter((meta): meta is CoverLetterMeta => !!meta && (jobId === undefined || meta.jobId === jobId));
}

