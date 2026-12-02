import "server-only";
import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { hashText } from "../hash";
import { atomicWriteFile, renameWithRetry } from "../file-ops";
import { resumeLibraryDir, resumeLibraryItemDir } from "../profile-paths";
import { isValidTag } from "@/shared/lib/tag";
import { extractText, fileExtension, isSupportedFile } from "./extract";
import { normalizeText } from "./text-normalize";
import {
  applyMergeTemplate,
  buildMergeTemplate,
  hasUnresolvedMarker,
  mergeThreeWay,
  type MergeConflict,
  type MergePick,
  type MergeTemplate,
} from "@/shared/lib/resumes/merge";
import { planResumeDelete, type DeleteOptions } from "@/shared/lib/resumes/delete-plan";
import { withResumeMutation } from "./mutation-lock";
import { snapshotTag } from "./snapshot-name";
import { renameAnalysesUnlocked } from "../analysis-store";
import { renameSubmittedTagUnlocked } from "../submitted";
import { isDirectory, listResumes, META_FILE, readMeta, TEXT_FILE, writeMeta } from "./meta-store";
import { isLockedText, isReservedTag, newestSnapshot, resumeTagOf, snapshotBelongsTo, snapshotsOf } from "@/shared/lib/resumes/snapshots";
import { moveToTrash } from "./trash";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";

export type { ResumeMeta } from "@/shared/types/resumes/meta-store";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const TEMP_PREFIX = ".tmp-";

export type ImportResult =
  | { ok: true; tag: string; version: number }
  | {
      ok: false;
      reason: "invalid_tag" | "reserved" | "exists" | "lock_failed" | "unsupported_type" | "too_large" | "unreadable" | "empty";
    };

export type RenameResult =
  | { ok: true; tag: string; moves: Record<string, string> }
  | { ok: false; reason: "not_found" | "exists" | "invalid_tag" | "reserved" | "locked" };

export type SaveTextResult =
  | { ok: true; version: number }
  | { ok: false; reason: "invalid_tag" | "not_found" | "empty" | "locked" | "too_large" };

export type LockResult =
  | { ok: true; tag: string; created: boolean }
  | { ok: false; reason: "invalid_tag" | "not_found" | "exists" };

export type UnlockResult =
  | { ok: true; tag: string }
  | { ok: false; reason: "invalid_tag" | "not_found" | "not_snapshot" | "in_use" };

export type UpdateResult =
  | { ok: true; changed: boolean; version: number; parent: string; moved: number }
  | { ok: false; reason: "invalid_tag" | "not_found" | "locked" | "no_parent" }
  | { ok: false; reason: "conflict"; conflicts: MergeConflict[] };

export type ForkMergeResult =
  | {
      ok: true;
      tag: string;
      forkFromVersion?: number;
      forkVersion: number;
      baseTag: string;
      parentTag: string;
      forkHash: string;
      template: MergeTemplate;
    }
  | { ok: false; reason: "invalid_tag" | "not_found" | "locked" | "no_parent" | "no_conflicts" };

export type ResolveForkRequest =
  | { forkHash: string; parentTag: string; picks: MergePick[]; document?: undefined }
  | { forkHash: string; parentTag: string; document: string; picks?: undefined };

export type ResolveForkResult =
  | { ok: true; changed: boolean; version: number; parent: string; moved: number }
  | { ok: false; reason: "invalid_tag" | "not_found" | "locked" | "no_parent" | "no_conflicts" | "stale" | "invalid_pick" };

export interface PropagateResult {
  ok: true;
  locked: string | null;
  updated: string[];
  unchanged: string[];
  blocked: { tag: string; conflicts: MergeConflict[] }[];
  failed: { tag: string; reason: string }[];
}

export type PropagateOutcome =
  | PropagateResult
  | { ok: false; reason: "invalid_tag" | "not_found" | "locked" };

export type RewriteResult =
  | { ok: true; text: string }
  | { ok: false; reason: "not_found" | "ambiguous" };

export type DeleteResult =
  | { ok: true; orphaned: string[]; entryId: string; removedTags: string[] }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "changed"; removedTags: string[]; resumes: ResumeMeta[] };

export type { DeleteOptions } from "@/shared/lib/resumes/delete-plan";

export interface OriginalFile {
  ext: string;
  bytes: Uint8Array;
}

interface StoredFile {
  ext: string;
  bytes: Uint8Array;
  text: string;
}

export { listResumes } from "./meta-store";

export async function importFile(
  profile: string,
  tag: string,
  fileName: string,
  bytes: Uint8Array
): Promise<ImportResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  if (isReservedTag(tag)) return { ok: false, reason: "reserved" };
  if (await isDirectory(resumeLibraryItemDir(profile, tag))) return { ok: false, reason: "exists" };
  if (!isSupportedFile(fileName)) return { ok: false, reason: "unsupported_type" };
  if (bytes.byteLength > MAX_FILE_BYTES) return { ok: false, reason: "too_large" };

  let text: string;
  try {
    text = await extractText(fileName, bytes);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (text.trim() === "") return { ok: false, reason: "empty" };

  return withResumeMutation(profile, async () => {
    if (await isDirectory(resumeLibraryItemDir(profile, tag))) return { ok: false, reason: "exists" };
    return store(profile, tag, { ext: fileExtension(fileName), bytes, text });
  });
}

export async function importText(
  profile: string,
  tag: string,
  text: string,
  parent?: string
): Promise<ImportResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  if (isReservedTag(tag)) return { ok: false, reason: "reserved" };
  if (await isDirectory(resumeLibraryItemDir(profile, tag))) return { ok: false, reason: "exists" };
  if (Buffer.byteLength(text, "utf-8") > MAX_FILE_BYTES) return { ok: false, reason: "too_large" };
  const cleaned = normalizeText(text);
  if (cleaned === "") return { ok: false, reason: "empty" };

  return withResumeMutation(profile, async () => {
    if (await isDirectory(resumeLibraryItemDir(profile, tag))) return { ok: false, reason: "exists" };
    const pinned = await pinParent(profile, tag, parent);
    if (pinned === null) return { ok: false, reason: "lock_failed" };
    const bytes = new TextEncoder().encode(cleaned);
    return store(profile, tag, { ext: "txt", bytes, text: cleaned }, pinned);
  });
}

// A fork pins to a snapshot, so the parent is locked first. An unknown parent gives a root. Null means the lock failed.
async function pinParent(profile: string, tag: string, parent: string | undefined): Promise<string | null | undefined> {
  if (parent === undefined || parent === tag || !isValidTag(parent)) return undefined;
  const meta = await readMeta(profile, parent);
  if (!meta) return undefined;
  if (meta.locked) return parent;
  const locked = await lockResumeUnlocked(profile, parent);
  return locked.ok ? locked.tag : null;
}

async function store(profile: string, tag: string, file: StoredFile, parentTag?: string): Promise<ImportResult> {
  const libraryDir = resumeLibraryDir(profile);
  const target = resumeLibraryItemDir(profile, tag);
  await fs.mkdir(libraryDir, { recursive: true });

  const meta: ResumeMeta = {
    tag,
    ext: file.ext,
    importedAt: new Date().toISOString(),
    resumeId: randomUUID(),
    version: 1,
    textHash: hashText(file.text),
    ...(parentTag ? { parent: parentTag } : {}),
  };

  // Build in a temp folder and rename into place so a failed write never leaves a partial resume.
  const staging = path.join(libraryDir, `${TEMP_PREFIX}${randomUUID()}`);
  try {
    await fs.mkdir(staging);
    await fs.writeFile(path.join(staging, `original.${file.ext}`), file.bytes);
    await fs.writeFile(path.join(staging, TEXT_FILE), file.text, "utf-8");
    await fs.writeFile(path.join(staging, META_FILE), JSON.stringify(meta, null, 2), "utf-8");
    await renameWithRetry(staging, target);
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true });
    throw err;
  }
  return { ok: true, tag, version: 1 };
}

export async function readResumeText(profile: string, tag: string): Promise<string | null> {
  if (!isValidTag(tag)) return null;
  try {
    return await fs.readFile(path.join(resumeLibraryItemDir(profile, tag), TEXT_FILE), "utf-8");
  } catch {
    return null;
  }
}

export async function readOriginal(profile: string, tag: string): Promise<OriginalFile | null> {
  if (!isValidTag(tag)) return null;
  const meta = await readMeta(profile, tag);
  if (!meta) return null;
  try {
    const buffer = await fs.readFile(
      path.join(resumeLibraryItemDir(profile, tag), `original.${meta.ext}`)
    );
    return { ext: meta.ext, bytes: new Uint8Array(buffer) };
  } catch {
    return null;
  }
}

export async function renameResume(profile: string, from: string, to: string): Promise<RenameResult> {
  if (!isValidTag(from) || !isValidTag(to)) return { ok: false, reason: "invalid_tag" };
  if (isReservedTag(to)) return { ok: false, reason: "reserved" };
  return withResumeMutation(profile, async () => {
    const result = await renameResumeUnlocked(profile, from, to);
    if (result.ok) {
      for (const [oldTag, newTag] of Object.entries(result.moves)) {
        await renameAnalysesUnlocked(profile, oldTag, newTag);
        await renameSubmittedTagUnlocked(profile, oldTag, newTag);
      }
    }
    return result;
  });
}

async function renameResumeUnlocked(profile: string, from: string, to: string): Promise<RenameResult> {
  if (!(await isDirectory(resumeLibraryItemDir(profile, from)))) return { ok: false, reason: "not_found" };
  const meta = await readMeta(profile, from);
  if (meta?.locked) return { ok: false, reason: "locked" };
  if (from === to) return { ok: true, tag: to, moves: {} };
  if (await isDirectory(resumeLibraryItemDir(profile, to))) return { ok: false, reason: "exists" };

  const all = await listResumes(profile);
  const moves = new Map<string, string>([[from, to]]);
  for (const snapshot of snapshotsOf(all, from)) {
    const next = snapshotTag(to, snapshot.version);
    if (await isDirectory(resumeLibraryItemDir(profile, next))) return { ok: false, reason: "exists" };
    moves.set(snapshot.tag, next);
  }

  const completedMoves: Array<[string, string]> = [];
  const updatedChildren: ResumeMeta[] = [];
  try {
    for (const [oldTag, newTag] of moves) {
      await renameWithRetry(resumeLibraryItemDir(profile, oldTag), resumeLibraryItemDir(profile, newTag));
      completedMoves.push([oldTag, newTag]);
      const moved = all.find((item) => item.tag === oldTag);
      if (moved) await writeMeta(profile, { ...moved, tag: newTag, ...(moved.snapshotOf ? { snapshotOf: to } : {}) });
    }
    // A child follows the new name. Resumes older than snapshots can still name the tag itself as parent.
    for (const child of all) {
      if (moves.has(child.tag) || child.parent === undefined) continue;
      const next = moves.get(child.parent);
      if (next !== undefined) {
        await writeMeta(profile, { ...child, parent: next });
        updatedChildren.push(child);
      }
    }
  } catch (err) {
    for (const child of [...updatedChildren].reverse()) {
      await writeMeta(profile, child).catch(() => {});
    }
    for (const [oldTag, newTag] of [...completedMoves].reverse()) {
      await renameWithRetry(resumeLibraryItemDir(profile, newTag), resumeLibraryItemDir(profile, oldTag)).catch(() => {});
      const original = all.find((item) => item.tag === oldTag);
      if (original) await writeMeta(profile, original).catch(() => {});
    }
    throw err;
  }
  return { ok: true, tag: to, moves: Object.fromEntries(moves) };
}

export function lockResume(profile: string, tag: string): Promise<LockResult> {
  if (!isValidTag(tag)) return Promise.resolve({ ok: false, reason: "invalid_tag" });
  return withResumeMutation(profile, () => lockResumeUnlocked(profile, tag));
}

export async function lockResumeUnlocked(profile: string, tag: string): Promise<LockResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  const meta = await readMeta(profile, tag);
  if (!meta) return { ok: false, reason: "not_found" };
  if (meta.locked) return { ok: true, tag, created: false };

  const newest = newestSnapshot(await listResumes(profile), tag);
  if (newest && newest.textHash === meta.textHash) return { ok: true, tag: newest.tag, created: false };

  let name = snapshotTag(tag, meta.version);
  for (let n = 1; await isDirectory(resumeLibraryItemDir(profile, name)); n++) {
    const occupant = await readMeta(profile, name);
    if (!occupant?.snapshotOf || snapshotBelongsTo(occupant, meta)) return { ok: false, reason: "exists" };
    name = snapshotTag(tag, meta.version, n);
  }
  const target = resumeLibraryItemDir(profile, name);

  const staging = path.join(resumeLibraryDir(profile), `${TEMP_PREFIX}${randomUUID()}`);
  try {
    await fs.cp(resumeLibraryItemDir(profile, tag), staging, { recursive: true });
    const snapshot: ResumeMeta = { ...meta, tag: name, snapshotOf: tag, snapshotId: randomUUID(), locked: true };
    delete snapshot.parent;
    delete snapshot.lockedVersion;
    await fs.writeFile(path.join(staging, META_FILE), JSON.stringify(snapshot, null, 2), "utf-8");
    await renameWithRetry(staging, target);
  } catch (err) {
    await fs.rm(staging, { recursive: true, force: true });
    throw err;
  }
  await writeMeta(profile, { ...meta, lockedVersion: meta.version });
  return { ok: true, tag: name, created: true };
}

export function unlockSnapshot(profile: string, snapshotTag: string): Promise<UnlockResult> {
  return withResumeMutation(profile, () => unlockSnapshotUnlocked(profile, snapshotTag));
}

export function unlockMatchingSnapshot(profile: string, tag: string): Promise<UnlockResult> {
  return withResumeMutation(profile, async () => {
    const all = await listResumes(profile);
    const item = all.find((entry) => entry.tag === tag);
    const target = item?.snapshotOf ? item : snapshotsOf(all, tag).reverse().find((entry) => entry.textHash === item?.textHash);
    return target ? unlockSnapshotUnlocked(profile, target.tag) : { ok: false, reason: "not_found" };
  });
}

async function unlockSnapshotUnlocked(profile: string, snapshotTag: string): Promise<UnlockResult> {
  if (!isValidTag(snapshotTag)) return { ok: false, reason: "invalid_tag" };
  const meta = await readMeta(profile, snapshotTag);
  if (!meta) return { ok: false, reason: "not_found" };
  const source = meta.snapshotOf;
  if (source === undefined) return { ok: false, reason: "not_snapshot" };

  const all = await listResumes(profile);
  if (all.some((item) => item.parent === snapshotTag)) return { ok: false, reason: "in_use" };

  await fs.rm(resumeLibraryItemDir(profile, snapshotTag), { recursive: true, force: true });

  const live = await readMeta(profile, source);
  if (live && snapshotBelongsTo(meta, live)) {
    const remaining = snapshotsOf(all, source).filter((item) => item.tag !== snapshotTag);
    const newest = Math.max(0, ...remaining.map((item) => item.version));
    // History after the removed snapshot is gone, so the version never points past the remaining snapshots.
    const version = remaining.length === 0 ? 1 : Math.min(live.version, newest + 1);
    const next: ResumeMeta = { ...live, version };
    if (remaining.some((item) => item.version === version)) next.lockedVersion = version;
    else delete next.lockedVersion;
    await writeMeta(profile, next);
  }
  return { ok: true, tag: snapshotTag };
}

interface ForkMergeContext {
  all: ResumeMeta[];
  meta: ResumeMeta;
  base: ResumeMeta;
  newest: ResumeMeta | undefined;
}

type ForkContextResult =
  | { ok: true; ctx: ForkMergeContext }
  | { ok: false; reason: "invalid_tag" | "not_found" | "locked" | "no_parent" };

async function loadForkContext(profile: string, tag: string): Promise<ForkContextResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  const meta = await readMeta(profile, tag);
  if (!meta) return { ok: false, reason: "not_found" };
  if (meta.locked) return { ok: false, reason: "locked" };

  const all = await listResumes(profile);
  const base = meta.parent ? all.find((item) => item.tag === meta.parent) : undefined;
  const source = resumeTagOf(all, base?.tag);
  if (!meta.parent || !base?.snapshotOf) return { ok: false, reason: "no_parent" };
  const newest = source && source !== base.tag ? newestSnapshot(all, source) : undefined;
  return { ok: true, ctx: { all, meta, base, newest } };
}

async function readForkTexts(
  profile: string,
  baseTag: string,
  tag: string,
  newestTag: string,
): Promise<{ baseText: string; ours: string; theirs: string } | null> {
  const [baseText, ours, theirs] = await Promise.all([
    readResumeText(profile, baseTag),
    readResumeText(profile, tag),
    readResumeText(profile, newestTag),
  ]);
  if (baseText === null || ours === null || theirs === null) return null;
  return { baseText, ours, theirs };
}

async function commitForkMerge(
  profile: string,
  tag: string,
  all: ResumeMeta[],
  meta: ResumeMeta,
  mergedText: string,
  newestTag: string,
  moved: number,
): Promise<
  | { ok: true; changed: boolean; version: number; parent: string; moved: number }
  | { ok: false; reason: "locked" | "not_found" }
> {
  const cleaned = normalizeText(mergedText);
  if (hashText(cleaned) === meta.textHash) {
    const next = await writeText(profile, meta, cleaned, newestTag);
    return { ok: true, changed: false, version: next.version, parent: newestTag, moved };
  }
  if (!isLockedText(all, meta)) {
    const locked = await lockResumeUnlocked(profile, tag);
    if (!locked.ok) return { ok: false, reason: "locked" };
  }
  const current = await readMeta(profile, tag);
  if (!current) return { ok: false, reason: "not_found" };
  const next = await writeText(profile, current, cleaned, newestTag);
  return { ok: true, changed: true, version: next.version, parent: newestTag, moved };
}

export function updateFork(profile: string, tag: string): Promise<UpdateResult> {
  return withResumeMutation(profile, () => updateForkUnlocked(profile, tag));
}

async function updateForkUnlocked(profile: string, tag: string): Promise<UpdateResult> {
  const loaded = await loadForkContext(profile, tag);
  if (!loaded.ok) return loaded;
  const { all, meta, base, newest } = loaded.ctx;
  if (!newest || newest.version <= base.version) {
    return { ok: true, changed: false, version: meta.version, parent: meta.parent as string, moved: 0 };
  }

  const texts = await readForkTexts(profile, base.tag, tag, newest.tag);
  if (!texts) return { ok: false, reason: "no_parent" };
  const merged = mergeThreeWay(texts.baseText, texts.ours, texts.theirs);
  if (!merged.ok) return { ok: false, reason: "conflict", conflicts: merged.conflicts };

  return commitForkMerge(profile, tag, all, meta, merged.text, newest.tag, merged.moved);
}

export async function getForkMerge(profile: string, tag: string): Promise<ForkMergeResult> {
  const loaded = await loadForkContext(profile, tag);
  if (!loaded.ok) return loaded;
  const { all, meta, base, newest } = loaded.ctx;
  if (!newest || newest.version <= base.version) return { ok: false, reason: "no_conflicts" };

  const texts = await readForkTexts(profile, base.tag, tag, newest.tag);
  if (!texts) return { ok: false, reason: "no_parent" };
  const template = buildMergeTemplate(texts.baseText, texts.ours, texts.theirs);
  if (template.conflicts.length === 0) return { ok: false, reason: "no_conflicts" };
  const forkFromVersion = snapshotsOf(all, tag).filter((snapshot) => snapshot.version < meta.version).at(-1)?.version;

  return {
    ok: true,
    tag,
    ...(forkFromVersion === undefined ? {} : { forkFromVersion }),
    forkVersion: meta.version,
    baseTag: base.tag,
    parentTag: newest.tag,
    forkHash: meta.textHash,
    template,
  };
}

export function resolveFork(
  profile: string,
  tag: string,
  request: ResolveForkRequest,
): Promise<ResolveForkResult> {
  return withResumeMutation(profile, () => resolveForkUnlocked(profile, tag, request));
}

async function resolveForkUnlocked(
  profile: string,
  tag: string,
  request: ResolveForkRequest,
): Promise<ResolveForkResult> {
  const loaded = await loadForkContext(profile, tag);
  if (!loaded.ok) return loaded;
  const { all, meta, base, newest } = loaded.ctx;

  if (meta.textHash !== request.forkHash || !newest || newest.tag !== request.parentTag) {
    return { ok: false, reason: "stale" };
  }
  if (newest.version <= base.version) return { ok: false, reason: "no_conflicts" };

  const texts = await readForkTexts(profile, base.tag, tag, newest.tag);
  if (!texts) return { ok: false, reason: "no_parent" };
  const template = buildMergeTemplate(texts.baseText, texts.ours, texts.theirs);
  if (template.conflicts.length === 0) return { ok: false, reason: "no_conflicts" };

  const hasDoc = typeof request.document === "string";
  const hasPicks = Array.isArray(request.picks);
  if (hasDoc === hasPicks) return { ok: false, reason: "invalid_pick" };

  let mergedText: string;
  if (hasDoc) {
    if (hasUnresolvedMarker(request.document) || normalizeText(request.document) === "") {
      return { ok: false, reason: "invalid_pick" };
    }
    mergedText = request.document;
  } else {
    const applied = applyMergeTemplate(template, request.picks as MergePick[]);
    if (!applied.ok || normalizeText(applied.text) === "") {
      return { ok: false, reason: "invalid_pick" };
    }
    mergedText = applied.text;
  }

  return commitForkMerge(profile, tag, all, meta, mergedText, newest.tag, template.moved);
}

// A fork that changed is locked so that its own forks can take the change. A blocked fork stops its branch.
export function propagateUpdates(profile: string, tag: string): Promise<PropagateOutcome> {
  return withResumeMutation(profile, () => propagateUpdatesUnlocked(profile, tag));
}

async function propagateUpdatesUnlocked(profile: string, tag: string): Promise<PropagateOutcome> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  const meta = await readMeta(profile, tag);
  if (!meta) return { ok: false, reason: "not_found" };
  if (meta.locked) return { ok: false, reason: "locked" };

  const locked = await lockResumeUnlocked(profile, tag);
  const result: PropagateResult = {
    ok: true,
    locked: locked.ok && locked.created ? locked.tag : null,
    updated: [],
    unchanged: [],
    blocked: [],
    failed: [],
  };
  if (!locked.ok) {
    result.failed.push({ tag, reason: locked.reason });
    return result;
  }
  await propagateFrom(profile, tag, result, new Set([tag]));
  return result;
}

async function propagateFrom(profile: string, tag: string, result: PropagateResult, seen: Set<string>): Promise<void> {
  const all = await listResumes(profile);
  const snapshots = new Set(snapshotsOf(all, tag).map((item) => item.tag));
  const forks = all.filter((item) => !item.locked && item.parent !== undefined && snapshots.has(item.parent));
  for (const fork of forks) {
    if (seen.has(fork.tag)) continue;
    seen.add(fork.tag);
    const update = await updateForkUnlocked(profile, fork.tag);
    if (!update.ok) {
      if (update.reason === "conflict") result.blocked.push({ tag: fork.tag, conflicts: update.conflicts });
      else result.failed.push({ tag: fork.tag, reason: update.reason });
      continue;
    }
    if (update.changed) {
      result.updated.push(fork.tag);
      const forkLock = await lockResumeUnlocked(profile, fork.tag);
      if (!forkLock.ok) {
        result.failed.push({ tag: fork.tag, reason: forkLock.reason });
        continue;
      }
    } else {
      result.unchanged.push(fork.tag);
    }
    await propagateFrom(profile, fork.tag, result, seen);
  }
}

export async function deleteResume(
  profile: string,
  tag: string,
  options: DeleteOptions = {},
  confirmedTags?: string[]
): Promise<DeleteResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "not_found" };
  return withResumeMutation(profile, async () => {
    if (!(await isDirectory(resumeLibraryItemDir(profile, tag)))) return { ok: false, reason: "not_found" };
    const all = await listResumes(profile);
    const plan = planResumeDelete(all, tag, options);
    if (confirmedTags) {
      const confirmed = new Set(confirmedTags);
      if (confirmed.size !== plan.removedTags.length || plan.removedTags.some((name) => !confirmed.has(name))) {
        return { ok: false, reason: "changed", removedTags: plan.removedTags, resumes: all };
      }
    }
    const { entryId, removedTags } = await moveToTrash(profile, plan, all);
    return { ok: true, orphaned: plan.cleared.map((fork) => fork.tag), entryId, removedTags };
  });
}

async function writeText(
  profile: string,
  meta: ResumeMeta,
  cleaned: string,
  parent?: string
): Promise<ResumeMeta> {
  const textHash = hashText(cleaned);
  const changed = textHash !== meta.textHash;
  const version = changed && meta.lockedVersion === meta.version ? meta.version + 1 : meta.version;
  const next: ResumeMeta = {
    ...meta,
    ...(parent !== undefined ? { parent } : {}),
    version,
    ...(changed ? { textHash, edited: true, editedAt: new Date().toISOString() } : {}),
  };
  if (changed) {
    const dir = resumeLibraryItemDir(profile, meta.tag);
    await atomicWriteFile(path.join(dir, TEXT_FILE), cleaned);
  }
  await writeMeta(profile, next);
  return next;
}

// The original file stays as imported. Only the text copy changes, so the user can always go back to the import.
export function saveResumeText(profile: string, tag: string, text: string): Promise<SaveTextResult> {
  return withResumeMutation(profile, () => saveResumeTextUnlocked(profile, tag, text));
}

export async function saveResumeTextUnlocked(profile: string, tag: string, text: string): Promise<SaveTextResult> {
  if (!isValidTag(tag)) return { ok: false, reason: "invalid_tag" };
  if (Buffer.byteLength(text, "utf-8") > MAX_FILE_BYTES) return { ok: false, reason: "too_large" };
  const meta = await readMeta(profile, tag);
  if (!meta) return { ok: false, reason: "not_found" };
  if (meta.locked) return { ok: false, reason: "locked" };
  const cleaned = normalizeText(text);
  if (cleaned === "") return { ok: false, reason: "empty" };
  if (hashText(cleaned) === meta.textHash) return { ok: true, version: meta.version };

  const next = await writeText(profile, meta, cleaned);
  return { ok: true, version: next.version };
}

// Exact match only: a changed or repeated line must never be replaced by guess.
export function applyRewrite(text: string, original: string, suggested: string): RewriteResult {
  const target = original.trim();
  if (target === "") return { ok: false, reason: "not_found" };
  const parts = text.split(/(\r?\n)/);
  const matches: number[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index];
    const prefix = line.match(/^(\s*)([-*+•]\s+)?(.*)$/);
    if (prefix?.[3].trim() === target) matches.push(index);
  }
  if (matches.length === 0) return { ok: false, reason: "not_found" };
  if (matches.length > 1) return { ok: false, reason: "ambiguous" };
  const lineIndex = matches[0];
  const line = parts[lineIndex];
  const prefix = line.match(/^(\s*)([-*+•]\s+)?(.*)$/)!;
  parts[lineIndex] = `${prefix[1]}${prefix[2] ?? ""}${suggested.trim()}`;
  return { ok: true, text: parts.join("") };
}
