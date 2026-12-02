"use client";

import { Fragment, useEffect, useState } from "react";
import { Disclosure } from "@/shared/ui/disclosure";

type TrashEntry = { id: string; tags: string[]; deletedAt: string };

export function DocumentTrash({ endpoint, revision, onRestored, errorMessage, mutedTag }: {
  endpoint: string;
  revision: number;
  onRestored: () => Promise<void> | void;
  errorMessage: string;
  mutedTag?: (tag: string, tags: string[]) => boolean;
}) {
  const [entries, setEntries] = useState<TrashEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    async function load() {
      const res = await fetch(endpoint).catch(() => null);
      if (!current || !res?.ok) return;
      const data = (await res.json()) as { entries: TrashEntry[] };
      if (current) setEntries(data.entries);
    }
    load();
    return () => {
      current = false;
    };
  }, [endpoint, revision, reload]);

  async function restore(id: string) {
    if (restoring) return;
    setRestoring(true);
    setError(null);
    try {
      const res = await fetch(`${endpoint}/${encodeURIComponent(id)}/restore`, { method: "POST" }).catch(() => null);
      if (!res?.ok) {
        setError(res?.status === 409 ? "That tag is already in use." : errorMessage);
        return;
      }
      setReload((n) => n + 1);
      await onRestored();
    } finally {
      setRestoring(false);
    }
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
                    <span className={mutedTag?.(tag, entry.tags) ? "muted" : undefined}>{tag}</span>
                  </Fragment>
                ))}
              </span>
              <time className="muted mono resume-trash-time" dateTime={entry.deletedAt}>
                {entry.deletedAt?.slice(0, 10)}
              </time>
              <span className="resume-trash-action">
                <button type="button" className="resume-trash-restore" disabled={restoring} onClick={() => restore(entry.id)}>
                  Restore
                </button>
              </span>
            </li>
          ))}
        </ul>
      </Disclosure>
      {error && <div role="alert" className="alert alert-error">{error}</div>}
    </section>
  );
}
