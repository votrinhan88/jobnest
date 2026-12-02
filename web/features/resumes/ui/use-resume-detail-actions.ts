import { createElement, type FormEvent, Fragment, type ReactNode, useState } from "react";
import Link from "next/link";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import type { MergeConflict } from "@/shared/lib/resumes/merge";
import { useToast } from "@/shared/ui/toast";

const JSON_HEADERS = { "Content-Type": "application/json" };

function resumePath(tag: string): string {
  return `/api/resumes/${encodeURIComponent(tag)}`;
}

function mergePagePath(tag: string): string {
  return `/resume/merge?tag=${encodeURIComponent(tag)}`;
}

function renameErrorMessage(status: number): string {
  if (status === 409) return "That tag already exists.";
  if (status === 400) return "Use letters, numbers and hyphens in the tag name.";
  return "The resume could not be renamed.";
}

export function useRenameResume(meta: ResumeMeta, onRenamed: (tag: string) => Promise<void> | void) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(meta.tag);
  const [renameError, setRenameError] = useState<string | null>(null);

  function startRename() {
    setRenaming(true);
    setRenameValue(meta.tag);
    setRenameError(null);
  }

  function cancelRename() {
    setRenaming(false);
    setRenameError(null);
  }

  async function saveRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRenameError(null);
    if (renameValue === meta.tag) {
      setRenaming(false);
      return;
    }
    const res = await fetch(resumePath(meta.tag), {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ tag: renameValue }),
    }).catch(() => null);
    if (!res?.ok) {
      setRenameError(renameErrorMessage(res?.status ?? 0));
      return;
    }
    const data = (await res.json()) as { tag: string };
    setRenaming(false);
    await onRenamed(data.tag);
  }

  return { renaming, setRenaming, renameValue, setRenameValue, renameError, startRename, cancelRename, saveRename };
}

export function useForkResume(
  meta: ResumeMeta,
  tags: string[],
  onForked: (tag: string) => Promise<void> | void
) {
  const [forking, setForking] = useState(false);
  const [forkValue, setForkValue] = useState("");
  const [forkError, setForkError] = useState<string | null>(null);

  function startFork() {
    setForking(true);
    setForkValue(`${meta.tag}-copy`);
    setForkError(null);
  }

  async function saveFork(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setForkError(null);
    if (tags.includes(forkValue)) {
      setForkError("That tag already exists.");
      return;
    }
    const source = await fetch(resumePath(meta.tag)).catch(() => null);
    const text = source?.ok ? ((await source.json()) as { text: string | null }).text : null;
    if (!text) {
      setForkError("The resume text could not be read.");
      return;
    }
    const body = new FormData();
    body.set("tag", forkValue);
    body.set("text", text);
    body.set("parent", meta.tag);
    const res = await fetch("/api/resumes", { method: "POST", body }).catch(() => null);
    if (!res?.ok) {
      const failure = (await res?.json().catch(() => null)) as { error?: unknown } | null;
      setForkError(typeof failure?.error === "string" ? failure.error : "The fork could not be saved.");
      return;
    }
    setForking(false);
    await onForked(forkValue);
  }

  return { forking, setForking, forkValue, setForkValue, forkError, setForkError, startFork, saveFork };
}

export function useDeleteResume(
  meta: ResumeMeta,
  onDeleted: () => Promise<void> | void
) {
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [withSnapshots, setWithSnapshots] = useState(false);
  const [withForks, setWithForks] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [freshResumes, setFreshResumes] = useState<ResumeMeta[] | null>(null);

  function startDelete() {
    setDeleting(true);
    setWithSnapshots(false);
    setWithForks(false);
    setFreshResumes(null);
    setDeleteError(null);
  }

  function cancelDelete() {
    setDeleting(false);
    setDeleteError(null);
  }

  async function confirmDelete(removedTags: string[]) {
    if (deletePending) return;
    setDeleteError(null);
    setDeletePending(true);
    const query = new URLSearchParams();
    if (withSnapshots) query.set("snapshots", "true");
    if (withForks) query.set("forks", "true");
    const suffix = query.size ? `?${query}` : "";
    const res = await fetch(`${resumePath(meta.tag)}${suffix}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ removedTags }),
    }).catch(() => null);
    if (res?.status === 409) {
      const body = await res.json().catch(() => null) as { reason?: string; resumes?: ResumeMeta[] } | null;
      if (body?.reason === "changed" && Array.isArray(body.resumes)) {
        setFreshResumes(body.resumes);
        setDeleteError("Review the updated deletion.");
        setDeletePending(false);
        return;
      }
    }
    setDeletePending(false);
    if (!res?.ok) {
      setDeleteError("The resume could not be deleted.");
      return;
    }
    setDeleting(false);
    await onDeleted();
  }

  return { deleting, setDeleting, deleteError, setDeleteError, withSnapshots, setWithSnapshots, withForks, setWithForks, deletePending, freshResumes, startDelete, cancelDelete, confirmDelete };
}

export function useMergeResume(meta: ResumeMeta, onUpdated: () => Promise<void> | void) {
  const toast = useToast();

  async function update() {
    const res = await fetch(`${resumePath(meta.tag)}/update`, { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      if (res?.status === 409) {
        const failure = (await res.json().catch(() => null)) as { reason?: string; conflicts?: MergeConflict[] } | null;
        if (failure?.reason === "locked") {
          toast({ kind: "error", message: "Locked. Cannot change." });
        } else {
          const count = Array.isArray(failure?.conflicts) ? failure.conflicts.length : 0;
          toast({
            kind: "error",
            message: `Conflict in ${count} ${count === 1 ? "place" : "places"}. Fork unchanged.`,
            action: { label: "Resolve", href: mergePagePath(meta.tag) },
          });
        }
        return;
      }
      toast({ kind: "error", message: "Update failed." });
      return;
    }
    const result = (await res.json().catch(() => null)) as { changed?: boolean; moved?: number } | null;
    const moved = typeof result?.moved === "number" ? result.moved : 0;
    if (result?.changed === true && moved > 0) toast({ message: `${moved} moved ${moved === 1 ? "bullet" : "bullets"} merged` });
    await onUpdated();
  }

  async function updateForks() {
    const res = await fetch(`${resumePath(meta.tag)}/propagate`, { method: "POST" }).catch(() => null);
    if (!res?.ok) {
      toast({ kind: "error", message: "Update failed." });
      return;
    }
    const result = (await res.json().catch(() => null)) as {
      blocked?: { tag: string }[];
      failed?: { tag: string }[];
    } | null;
    const blocked = result?.blocked ?? [];
    const failed = result?.failed ?? [];
    const lines: ReactNode[] = [];
    for (const item of blocked) {
      lines.push(
        createElement(
          Fragment,
          { key: `conflict-${item.tag}` },
          "Conflict: ",
          createElement(Link, { href: mergePagePath(item.tag), className: "app-toast-link" }, item.tag)
        )
      );
    }
    if (failed.length > 0) {
      lines.push(`Failed: ${failed.length}`);
    }
    if (lines.length > 0) toast({ kind: "error", lines });
    await onUpdated();
  }

  return { update, updateForks };
}
