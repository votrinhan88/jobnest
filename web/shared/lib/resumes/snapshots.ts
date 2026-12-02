export interface ResumeIdentity {
  importedAt?: string;
  resumeId?: string;
  snapshotId?: string;
}

interface SnapshotFields extends ResumeIdentity {
  tag: string;
  version: number;
  snapshotOf?: string;
  parent?: string;
}

const RESERVED_TAG = /-v\d+$/;

export function isReservedTag(tag: string): boolean {
  return RESERVED_TAG.test(tag);
}

export function resumeIdentity(item: ResumeIdentity): string | undefined {
  return item.snapshotId ?? item.resumeId ?? item.importedAt;
}

export function snapshotBelongsTo(snapshot: SnapshotFields, live: SnapshotFields): boolean {
  return snapshot.snapshotOf === live.tag && !isSnapshot(live) &&
    (snapshot.resumeId || live.resumeId ? snapshot.resumeId === live.resumeId
      : snapshot.importedAt === undefined || live.importedAt === undefined || snapshot.importedAt === live.importedAt);
}

export function isLockedText<T extends SnapshotFields & { tag: string; textHash?: string }>(items: T[], meta: T): boolean {
  if (isSnapshot(meta)) return true;
  return snapshotsOf(items, meta.tag).at(-1)?.textHash === meta.textHash;
}

export function isSnapshot(item: { snapshotOf?: string }): boolean {
  return item.snapshotOf !== undefined;
}

export function snapshotsOf<T extends SnapshotFields>(items: T[], tag: string): T[] {
  const live = items.find((item) => item.tag === tag);
  return items.filter((item) => item.snapshotOf === tag && (!live || snapshotBelongsTo(item, live)))
    .sort((a, b) => a.version - b.version);
}

export function newestSnapshot<T extends SnapshotFields>(items: T[], tag: string): T | undefined {
  return snapshotsOf(items, tag).at(-1);
}

// A snapshot stays visible when the resume it came from is gone.
export function visibleResumes<T extends SnapshotFields>(items: T[]): T[] {
  const byTag = new Map(items.map((item) => [item.tag, item]));
  return items.filter((item) => {
    const live = item.snapshotOf ? byTag.get(item.snapshotOf) : undefined;
    return !live || !snapshotBelongsTo(item, live);
  });
}

export function newerParentSnapshot<T extends SnapshotFields>(items: T[], fork: T): T | undefined {
  const pinned = fork.parent ? items.find((item) => item.tag === fork.parent) : undefined;
  const source = resumeTagOf(items, pinned?.tag);
  if (!pinned || !source || source === pinned.tag) return undefined;
  const newest = newestSnapshot(items, source);
  return newest && newest.version > pinned.version ? newest : undefined;
}

// A snapshot stands for its source in the fork graph when the source exists.
export function resumeTagOf<T extends SnapshotFields>(items: T[], tag: string | undefined): string | undefined {
  if (tag === undefined) return undefined;
  const item = items.find((entry) => entry.tag === tag);
  if (item && items.some((entry) => snapshotBelongsTo(item, entry))) return item.snapshotOf;
  return tag;
}
