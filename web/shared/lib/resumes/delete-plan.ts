import { isSnapshot, snapshotsOf } from "@/shared/lib/resumes/snapshots";

type ResumeLink = Parameters<typeof snapshotsOf>[0][number];

export interface DeleteOptions {
  snapshots?: boolean;
  forks?: boolean;
}

export function planResumeDelete(items: ResumeLink[], tag: string, options: DeleteOptions) {
  const versions = snapshotsOf(items, tag).map((item) => item.tag);
  const removed = new Set([tag, ...(options.snapshots ? versions : [])]);
  const forkTags: string[] = [];

  if (options.forks) {
    const queue = [tag, ...versions];
    const visited = new Set(queue);
    const children = new Map<string, ResumeLink[]>();
    for (const item of items) {
      if (!item.parent || isSnapshot(item)) continue;
      const siblings = children.get(item.parent);
      if (siblings) siblings.push(item);
      else children.set(item.parent, [item]);
    }
    for (const parent of queue) {
      for (const fork of children.get(parent) ?? []) {
        if (visited.has(fork.tag)) continue;
        forkTags.push(fork.tag);
        for (const name of [fork.tag, ...snapshotsOf(items, fork.tag).map((item) => item.tag)]) {
          removed.add(name);
          if (visited.has(name)) continue;
          visited.add(name);
          queue.push(name);
        }
      }
    }
  }

  const cleared = items.flatMap(({ tag: child, parent }) =>
    parent !== undefined && removed.has(parent) && !removed.has(child) ? [{ tag: child, parent }] : []
  );
  return { removedTags: [...removed].sort(), forkTags: forkTags.sort(), cleared };
}
