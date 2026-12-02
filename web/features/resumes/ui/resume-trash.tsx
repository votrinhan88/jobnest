"use client";

import { Fragment, useEffect, useState } from "react";
import { Disclosure } from "@/shared/ui/disclosure";
import type { TrashEntry } from "@/shared/types/resumes/trash";

const isSnapshot = (tag: string, tags: string[]) =>
  tags.some((base) => tag !== base && tag.startsWith(`${base}-v`) && /^\d+$/.test(tag.slice(base.length + 2)));

export function ResumeTrash({ revision, onRestored }: { revision: number; onRestored: () => Promise<void> | void }) {
  const [entries, setEntries] = useState<TrashEntry[]>([]);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      const res = await fetch("/api/resumes/trash").catch(() => null);
      if (!current || !res?.ok) return;
      const data = (await res.json()) as { entries: TrashEntry[] };
      if (current) setEntries(data.entries);
    }
    load();
    return () => {
      current = false;
    };
  }, [revision, reload]);

  async function restore(id: string) {
    setError(false);
    const res = await fetch(`/api/resumes/trash/${encodeURIComponent(id)}/restore`, { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      setError(true);
      return;
    }
    setReload((n) => n + 1);
    await onRestored();
  }

  if (entries.length === 0 && !error) return null;

  return (
    <section className="resume-trash" aria-label="Recently deleted">
      <Disclosure title="Recently deleted">
      <ul className="resume-trash-list">
        {entries.map((entry) => (
          <li key={entry.id} className="resume-trash-row">
            <span className="resume-trash-names">
              {entry.tags.map((tag, i) => (
                <Fragment key={tag}>
                  {i > 0 && ", "}
                  <span className={isSnapshot(tag, entry.tags) ? "muted" : undefined}>{tag}</span>
                </Fragment>
              ))}
            </span>
            <time className="muted mono resume-trash-time" dateTime={entry.deletedAt}>
              {entry.deletedAt?.slice(0, 10)}
            </time>
            <span className="resume-trash-action">
              <button type="button" className="resume-trash-restore" onClick={() => restore(entry.id)}>
                Restore
              </button>
            </span>
          </li>
        ))}
      </ul>
      </Disclosure>
      {error && <div role="alert" className="alert alert-error">The resume could not be restored.</div>}
    </section>
  );
}
