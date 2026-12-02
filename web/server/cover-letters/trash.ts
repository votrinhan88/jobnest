import "server-only";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isValidTag } from "@/shared/lib/tag";
import { renameWithRetry } from "../file-ops";
import { coverLetterItemDir, coverLettersDir, coverLetterStoragePath } from "../profile-paths";
import { withCoverLetterMutation } from "./mutation-lock";

const entryPattern = /^(\d{13})-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-(.+)$/;
const trashDir = (profile: string) => coverLetterStoragePath(path.join(coverLettersDir(profile), ".trash"));

function parseEntry(id: string) {
  const match = entryPattern.exec(id);
  if (!match || !isValidTag(match[3])) return null;
  return { id, tag: match[3], deletedAt: new Date(Number(match[1])).toISOString() };
}

export async function prepareCoverLetterTrash(profile: string, tag: string) {
  const dir = trashDir(profile);
  await fs.mkdir(dir, { recursive: true });
  return coverLetterStoragePath(path.join(dir, `${Date.now()}-${randomUUID()}-${tag}`));
}

export async function listCoverLetterTrash(profile: string) {
  const names = await fs.readdir(trashDir(profile), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return names.flatMap((entry) => {
    if (!entry.isDirectory()) return [];
    const parsed = parseEntry(entry.name);
    return parsed ? [{ id: parsed.id, tags: [parsed.tag], deletedAt: parsed.deletedAt }] : [];
  }).sort((a, b) => b.id.localeCompare(a.id));
}

export async function restoreCoverLetterTrash(profile: string, id: string) {
  const entry = parseEntry(id);
  if (!entry) return { ok: false, reason: "not_found" } as const;
  return withCoverLetterMutation(profile, async () => {
    const source = coverLetterStoragePath(path.join(trashDir(profile), entry.id));
    const target = coverLetterItemDir(profile, entry.tag);
    const stat = await fs.lstat(source).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!stat?.isDirectory()) return { ok: false, reason: "not_found" } as const;
    const exists = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (exists) return { ok: false, reason: "exists" } as const;
    await renameWithRetry(source, target);
    return { ok: true, tags: [entry.tag] } as const;
  });
}
