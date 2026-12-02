import "server-only";
import type { Dirent } from "fs";
import fs from "fs/promises";
import path from "path";
import { atomicWriteFile } from "../file-ops";
import { isValidTag } from "@/shared/lib/tag";
import { resumeLibraryDir, resumeLibraryItemDir } from "../profile-paths";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";

export type { ResumeMeta } from "@/shared/types/resumes/meta-store";

export const META_FILE = "meta.json";
export const TEXT_FILE = "text.txt";

function isMeta(value: unknown, tag: string): value is ResumeMeta {
  if (typeof value !== "object" || value === null) return false;
  const meta = value as Record<string, unknown>;
  return (
    meta.tag === tag &&
    typeof meta.ext === "string" &&
    typeof meta.importedAt === "string" &&
    typeof meta.version === "number" &&
    typeof meta.textHash === "string"
  );
}

export async function readMeta(profile: string, tag: string): Promise<ResumeMeta | null> {
  try {
    const raw = await fs.readFile(path.join(resumeLibraryItemDir(profile, tag), META_FILE), "utf-8");
    const parsed: unknown = JSON.parse(raw);
    return isMeta(parsed, tag) ? parsed : null;
  } catch {
    return null;
  }
}

export async function listResumes(profile: string): Promise<ResumeMeta[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(resumeLibraryDir(profile), { withFileTypes: true });
  } catch {
    return [];
  }
  const tags = entries
    .filter((entry) => entry.isDirectory() && isValidTag(entry.name))
    .map((entry) => entry.name)
    .sort();
  const metas = await Promise.all(tags.map((tag) => readMeta(profile, tag)));
  return metas.filter((meta): meta is ResumeMeta => meta !== null);
}

export async function writeMeta(profile: string, meta: ResumeMeta): Promise<void> {
  await atomicWriteFile(
    path.join(resumeLibraryItemDir(profile, meta.tag), META_FILE),
    JSON.stringify(meta, null, 2)
  );
}

export async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}
