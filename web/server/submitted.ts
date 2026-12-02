import "server-only";
import fs from "fs/promises";
import { atomicWriteFile } from "./file-ops";
import { withResumeMutation } from "./resumes/mutation-lock";
import { snapshotBelongsTo } from "@/shared/lib/resumes/snapshots";
import type { ResumeMeta } from "./resumes/meta-store";
import { submittedPath } from "./profile-paths";
import type { SubmittedEntry } from "@/shared/types/submitted";

export type { SubmittedEntry, SubmittedState } from "@/shared/types/submitted";

export function matchesSubmittedCopy(entry: SubmittedEntry, meta: Pick<ResumeMeta, "tag" | "version" | "textHash" | "snapshotId">): boolean {
  return entry.tag === meta.tag && entry.version === meta.version &&
    entry.textHash === meta.textHash && entry.snapshotId === meta.snapshotId;
}

export function submittedLiveResume(resumes: ResumeMeta[], copy: ResumeMeta): ResumeMeta | undefined {
  if (!copy.snapshotOf) return copy;
  return resumes.find((meta) => snapshotBelongsTo(copy, meta));
}

type SubmittedMap = Record<string, SubmittedEntry>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isEntry(value: unknown): value is SubmittedEntry {
  return (
    isObject(value) &&
    typeof value.tag === "string" &&
    typeof value.version === "number" &&
    typeof value.textHash === "string" &&
    typeof value.at === "string"
  );
}

async function readAll(profile: string): Promise<SubmittedMap> {
  let raw: string;
  try {
    raw = await fs.readFile(submittedPath(profile), "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isObject(parsed) ? (parsed as SubmittedMap) : {};
  } catch {
    return {};
  }
}

export async function readAllSubmitted(profile: string): Promise<Record<string, SubmittedEntry>> {
  const all = await readAll(profile);
  const valid: Record<string, SubmittedEntry> = {};
  for (const [jobId, entry] of Object.entries(all)) {
    if (isEntry(entry)) valid[jobId] = entry;
  }
  return valid;
}

export async function readSubmitted(profile: string, jobId: string): Promise<SubmittedEntry | null> {
  const entry = (await readAll(profile))[jobId];
  return isEntry(entry) ? entry : null;
}

async function writeAll(profile: string, all: SubmittedMap): Promise<void> {
  await atomicWriteFile(submittedPath(profile), JSON.stringify(all, null, 2));
}

export function writeSubmitted(
  profile: string, jobId: string, entry: Omit<SubmittedEntry, "at"> | null
): Promise<SubmittedEntry | null> {
  return withResumeMutation(profile, () => writeSubmittedUnlocked(profile, jobId, entry));
}

export async function writeSubmittedUnlocked(
  profile: string, jobId: string, entry: (Omit<SubmittedEntry, "at"> & { at?: string }) | null
): Promise<SubmittedEntry | null> {
  const all = await readAll(profile);
  if (entry === null) {
    delete all[jobId];
  } else {
    const { tag, version, textHash, snapshotId } = entry;
    all[jobId] = { tag, version, textHash, snapshotId, at: entry.at ?? new Date().toISOString() };
  }
  await writeAll(profile, all);
  return entry === null ? null : all[jobId];
}

export async function renameSubmittedTagUnlocked(profile: string, from: string, to: string): Promise<void> {
  const all = await readAll(profile);
  const matches = Object.values(all).filter((entry) => isEntry(entry) && entry.tag === from);
  if (matches.length === 0) return;
  for (const entry of matches) entry.tag = to;
  await writeAll(profile, all);
}
