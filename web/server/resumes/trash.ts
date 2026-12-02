import "server-only";
import fs from "fs/promises";
import path from "path";
import { analysisFilesForTags } from "../analysis-store";
import { atomicWriteFile, renameWithRetry } from "../file-ops";
import { resumeLibraryDir } from "../profile-paths";
import { isValidTag, MAX_TAG_LENGTH } from "@/shared/lib/tag";
import type { planResumeDelete } from "@/shared/lib/resumes/delete-plan";
import { isDirectory, listResumes, META_FILE, readMeta, type ResumeMeta } from "./meta-store";
import { withResumeMutation } from "./mutation-lock";
import { snapshotTag } from "./snapshot-name";
import { isReservedTag, resumeIdentity, snapshotBelongsTo } from "@/shared/lib/resumes/snapshots";
import type { TrashEntry } from "@/shared/types/resumes/trash";

export type { ClearedFork, TrashEntry } from "@/shared/types/resumes/trash";

export const TRASH_DIR = ".trash";
const ENTRY_FILE = "entry.json";
const RECOVERY_FILE = "recovery.json";
const MAX_ENTRIES = 10;

export type RestoreResult = { ok: true; tags: string[] } | { ok: false; reason: "not_found" };

type Move = { from: string; to: string };
type MetaEdit = { file: string; before: string; after: ResumeMeta };

const trashDir = (profile: string) => path.join(resumeLibraryDir(profile), TRASH_DIR);

async function readEntry(profile: string, id: string): Promise<TrashEntry | null> {
  if (!/^[0-9A-Za-z-]+$/.test(id)) return null;
  const dir = path.join(trashDir(profile), id);
  try {
    const names = await fs.readdir(dir);
    if (names.includes(RECOVERY_FILE)) return null;
    const raw = await fs.readFile(path.join(dir, ENTRY_FILE), "utf-8");
    const parsed = JSON.parse(raw) as Omit<TrashEntry, "id">;
    return { ...parsed, id };
  } catch {
    return null;
  }
}

export async function listTrash(profile: string): Promise<TrashEntry[]> {
  let names: string[];
  try {
    names = await fs.readdir(trashDir(profile));
  } catch {
    return [];
  }
  const entries = await Promise.all(names.map((name) => readEntry(profile, name)));
  return entries.filter((entry): entry is TrashEntry => entry !== null)
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id, undefined, { numeric: true }));
}

async function runTrashMutation(
  journal: string, moves: Move[], edits: MetaEdit[], commit: () => Promise<void>, abort: () => Promise<void>
) {
  const undo: Array<() => Promise<void>> = [];
  try {
    await atomicWriteFile(journal, JSON.stringify({ moves, edits }, null, 2));
    for (const { from, to } of moves) {
      await renameWithRetry(from, to);
      undo.push(() => renameWithRetry(to, from));
    }
    for (const { file, before, after } of edits) {
      await atomicWriteFile(file, JSON.stringify(after, null, 2));
      undo.push(() => atomicWriteFile(file, before));
    }
    await commit();
  } catch (error) {
    const failed: unknown[] = [];
    for (const rollback of undo.reverse()) {
      try {
        await rollback();
      } catch (err) {
        failed.push(err);
      }
    }
    if (!failed.length) await abort();
    else throw new AggregateError([error, ...failed], `Trash recovery required: ${journal}`);
    throw error;
  }
}

export async function moveToTrash(
  profile: string, plan: ReturnType<typeof planResumeDelete>, all: ResumeMeta[]
): Promise<{ entryId: string; removedTags: string[] }> {
  const root = trashDir(profile);
  const library = resumeLibraryDir(profile);
  const deletedAt = new Date().toISOString();
  const stamp = deletedAt.replace(/[:.]/g, "-");
  let id = stamp;
  for (let n = 2; await isDirectory(path.join(root, id)); n++) id = `${stamp}-${n}`;
  const entryDir = path.join(root, id);
  const byTag = new Map(all.map((meta) => [meta.tag, meta]));
  const removed = new Set(plan.removedTags);
  const external = new Map<string, string>();
  for (const tag of removed) {
    const meta = byTag.get(tag);
    for (const ref of [meta?.parent, meta?.snapshotOf]) {
      const target = ref && !removed.has(ref) ? byTag.get(ref) : undefined;
      const identity = target && resumeIdentity(target);
      if (target && identity) external.set(target.tag, identity);
    }
  }
  const edits = await Promise.all(plan.cleared.map(async (fork) => {
    const original = byTag.get(fork.tag)!;
    const after = { ...original };
    delete after.parent;
    const file = path.join(library, fork.tag, META_FILE);
    return { file, before: await fs.readFile(file, "utf-8"), after };
  }));
  const cleared = plan.cleared.map((fork) => ({ ...fork, identity: resumeIdentity(byTag.get(fork.tag)!) }));
  const entry: Omit<TrashEntry, "id"> = { tags: plan.removedTags, cleared, deletedAt, external: Object.fromEntries(external) };
  const moves = entry.tags.map((tag) => ({ from: path.join(library, tag), to: path.join(entryDir, tag) }));
  const analyses = await analysisFilesForTags(profile, entry.tags);
  const analysisStage = path.join(entryDir, ".analyses");
  moves.push(...analyses.map((from) => ({ from, to: path.join(analysisStage, path.basename(from)) })));
  await fs.mkdir(analyses.length ? analysisStage : entryDir, { recursive: true });
  const journal = path.join(entryDir, RECOVERY_FILE);
  await runTrashMutation(
    journal, moves, edits,
    async () => {
      await atomicWriteFile(path.join(entryDir, ENTRY_FILE), JSON.stringify(entry, null, 2));
      await fs.rm(journal);
    },
    () => fs.rm(entryDir, { recursive: true, force: true })
  );

  if (analyses.length) {
    await fs.rm(analysisStage, { recursive: true, force: true }).catch((error) => console.error(error));
  }
  const committed = await listTrash(profile);
  for (const old of committed.slice(MAX_ENTRIES)) {
    await fs.rm(path.join(root, old.id), { recursive: true, force: true }).catch((error) => console.error(error));
  }
  return { entryId: id, removedTags: entry.tags };
}

async function freeName(library: string, tag: string, versions: number[], used: Set<string>): Promise<string> {
  const available = async (candidate: string) => {
    for (const name of [candidate, ...versions.map((v) => snapshotTag(candidate, v))]) {
      if (used.has(name)) return false;
      try {
        await fs.lstat(path.join(library, name));
        return false;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return true;
  };
  if (isValidTag(tag) && await available(tag)) return tag;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "-restored" : `-restored-${n}`;
    const prefix = tag.slice(0, MAX_TAG_LENGTH - suffix.length).replace(/-+$/, "");
    const candidate = prefix + suffix;
    if (isValidTag(candidate) && !isReservedTag(candidate) && await available(candidate)) return candidate;
  }
}

export function restoreTrash(profile: string, id: string): Promise<RestoreResult> {
  return withResumeMutation(profile, () => restoreTrashUnlocked(profile, id));
}

async function restoreTrashUnlocked(profile: string, id: string): Promise<RestoreResult> {
  const entry = await readEntry(profile, id);
  if (!entry) return { ok: false, reason: "not_found" };
  const entryDir = path.join(trashDir(profile), id);
  const library = resumeLibraryDir(profile);
  const metas = new Map<string, { raw: string; meta: ResumeMeta }>();
  const groupedSnapshots = new Map<string, string>();
  const childVersions = new Map<string, number[]>();
  for (const tag of entry.tags) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(tag)) throw new Error("Invalid trash tag");
    const raw = await fs.readFile(path.join(entryDir, tag, META_FILE), "utf-8");
    const meta = JSON.parse(raw) as ResumeMeta;
    if (meta.tag !== tag) throw new Error("Invalid trash metadata");
    metas.set(tag, { raw, meta });
  }
  for (const [tag, { meta }] of metas) {
    const source = meta.snapshotOf ? metas.get(meta.snapshotOf)?.meta : undefined;
    if (!source || !snapshotBelongsTo(meta, source)) continue;
    const versions = childVersions.get(source.tag) ?? [];
    if (versions.includes(meta.version)) throw new Error("Duplicate snapshot version in trash");
    versions.push(meta.version);
    childVersions.set(source.tag, versions);
    groupedSnapshots.set(tag, source.tag);
  }

  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const tag of entry.tags) {
    if (groupedSnapshots.has(tag)) continue;
    const versions = childVersions.get(tag) ?? [];
    const target = await freeName(library, tag, versions, used);
    names.set(tag, target);
    used.add(target);
    for (const version of versions) used.add(snapshotTag(target, version));
  }
  for (const [tag, source] of groupedSnapshots) {
    names.set(tag, snapshotTag(names.get(source)!, metas.get(tag)!.meta.version));
  }

  const moves: Move[] = [];
  const edits: MetaEdit[] = [];
  for (const [tag, name] of names) {
    const { raw, meta } = metas.get(tag)!;
    const after = { ...meta, tag: name };
    const parent = meta.parent;
    if (parent) {
      const restored = names.get(parent);
      const externalIdentity = Object.hasOwn(entry.external ?? {}, parent) ? entry.external?.[parent] : undefined;
      const external = externalIdentity && isValidTag(parent) ? await readMeta(profile, parent) : null;
      if (restored) after.parent = restored;
      else if (!external || resumeIdentity(external) !== externalIdentity) delete after.parent;
    }
    const source = groupedSnapshots.get(tag);
    if (source) after.snapshotOf = names.get(source);
    const to = path.join(library, name);
    moves.push({ from: path.join(entryDir, tag), to });
    edits.push({ file: path.join(to, META_FILE), before: raw, after });
  }
  for (const fork of entry.cleared) {
    if (!fork.identity || !isValidTag(fork.tag)) continue;
    const target = names.get(fork.parent);
    const current = await readMeta(profile, fork.tag);
    if (target && current && current.parent === undefined && resumeIdentity(current) === fork.identity) {
      const file = path.join(library, fork.tag, META_FILE);
      edits.push({ file, before: await fs.readFile(file, "utf-8"), after: { ...current, parent: target } });
    }
  }

  for (const snapshot of await listResumes(profile)) {
    if (!snapshot.snapshotOf) continue;
    const source = metas.get(snapshot.snapshotOf)?.meta;
    const target = source && names.get(source.tag);
    if (!source || !target || target === source.tag || !snapshotBelongsTo(snapshot, source)) continue;
    const file = path.join(library, snapshot.tag, META_FILE);
    edits.push({ file, before: await fs.readFile(file, "utf-8"), after: { ...snapshot, snapshotOf: target } });
  }

  const journal = path.join(entryDir, RECOVERY_FILE);
  const done = path.join(trashDir(profile), `.restored-${id}`);
  await runTrashMutation(journal, moves, edits, () => renameWithRetry(entryDir, done), () => fs.rm(journal, { force: true }));
  await fs.rm(done, { recursive: true, force: true }).catch((error) => console.error(error));
  return { ok: true, tags: [...names.values()] };
}

export async function recoverPendingTrash(profile: string): Promise<number> {
  return withResumeMutation(profile, () => recoverPendingTrashUnlocked(profile));
}

async function recoverPendingTrashUnlocked(profile: string): Promise<number> {
  const root = trashDir(profile);
  let names: string[];
  try {
    names = await fs.readdir(root);
  } catch {
    return 0;
  }
  let recovered = 0;
  for (const name of names) {
    if (!/^[0-9A-Za-z-]+$/.test(name)) continue;
    const entryDir = path.join(root, name);
    const journalPath = path.join(entryDir, RECOVERY_FILE);
    let raw: string;
    try {
      raw = await fs.readFile(journalPath, "utf-8");
    } catch {
      continue;
    }
    const { moves = [], edits = [] } = JSON.parse(raw) as { moves?: Move[]; edits?: MetaEdit[] };
    for (const edit of [...edits].reverse()) {
      await atomicWriteFile(edit.file, edit.before).catch(() => {});
    }
    for (const move of [...moves].reverse()) {
      await renameWithRetry(move.to, move.from).catch(() => {});
    }
    await fs.rm(journalPath, { force: true });
    const hasEntry = await fs.access(path.join(entryDir, ENTRY_FILE)).then(() => true, () => false);
    if (!hasEntry) {
      await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    }
    recovered += 1;
  }
  return recovered;
}
