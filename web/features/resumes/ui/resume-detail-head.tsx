"use client";

import { useEffect, useState } from "react";
import { planResumeDelete } from "@/shared/lib/resumes/delete-plan";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { useToast } from "@/shared/ui/toast";
import { DocumentLinkJob } from "@/shared/ui/document-link-job";
import { DocumentExport } from "@/shared/ui/document-editor";
import { documentErrorText } from "@/shared/ui/use-document-draft";
import { useDismiss } from "@/shared/ui/use-dismiss";
import {
  DocumentDeleteConfirm, DocumentHead, DocumentLinkedJob, DocumentLock, DocumentMenu, DocumentMenuItem,
  DocumentRenameError, DocumentStartVersion, DocumentTitle, DocumentVersions,
} from "@/shared/ui/document-head";
import { isSnapshot, newerParentSnapshot, newestSnapshot, resumeTagOf, snapshotBelongsTo, snapshotsOf } from "@/shared/lib/resumes/snapshots";
import { useDeleteResume, useForkResume, useMergeResume, useRenameResume } from "@/features/resumes/ui/use-resume-detail-actions";
import { OutdatedDot } from "@/features/resumes/ui/outdated-dot";

type ResumeJob = {
  jobId: string;
  title: string;
  company: string;
  tag: string;
  version: number;
};

const MAX_LISTED_FORKS = 5;
function resumePath(tag: string): string {
  return `/api/resumes/${encodeURIComponent(tag)}`;
}

export function ResumeDetailHead({
  meta,
  all,
  tags,
  editing,
  readOnly,
  onOpenVersion,
  onUpdated,
  onView,
  onEdit,
  onBack,
  onRenamed,
  onForked,
  onDeleted,
  exportReady,
  onPrint,
  saveAction,
  canSave,
  saveStatus,
}: {
  meta: ResumeMeta;
  all: ResumeMeta[];
  tags: string[];
  editing: boolean;
  readOnly: boolean;
  onOpenVersion: (tag: string) => void;
  onUpdated: () => Promise<void> | void;
  onView: () => void;
  onEdit: () => void;
  onBack: () => void;
  onRenamed: (tag: string) => Promise<void> | void;
  onForked: (tag: string) => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
  exportReady?: boolean;
  onPrint?: () => void;
  saveAction?: () => void;
  canSave?: boolean;
  saveStatus?: string;
}) {
  const toast = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [jobsRevision, setJobsRevision] = useState(0);
  const [jobs, setJobs] = useState<ResumeJob[]>([]);
  const [confirmEdit, setConfirmEdit] = useState(false);
  const rename = useRenameResume(meta, onRenamed);
  const fork = useForkResume(meta, tags, onForked);
  const deletion = useDeleteResume(meta, onDeleted);
  const merge = useMergeResume(meta, onUpdated);

  const source = resumeTagOf(all, meta.tag) ?? meta.tag;
  const versions = snapshotsOf(all, source);
  const liveHash = all.find((item) => item.tag === source)?.textHash;
  const listedVersions = isSnapshot(meta) ? versions : versions.filter((item) => item.textHash !== liveHash);
  const locked = isSnapshot(meta) || versions.at(-1)?.textHash === meta.textHash;
  const shownVersion = locked && !readOnly && !isSnapshot(meta) ? meta.version + 1 : meta.version;
  const newer = isSnapshot(meta) ? undefined : newerParentSnapshot(all, meta);
  const deleteItems = deletion.freshResumes ?? all;
  const hasSnapshots = snapshotsOf(deleteItems, meta.tag).length > 0;
  const deletePlan = deletion.deleting
    ? planResumeDelete(deleteItems, meta.tag, { snapshots: deletion.withSnapshots, forks: deletion.withForks })
    : null;
  const orphans = deletePlan?.cleared.map((item) => item.tag) ?? [];
  const forkTags = deletion.deleting && !deletion.withForks
    ? planResumeDelete(deleteItems, meta.tag, { forks: true }).forkTags
    : deletePlan?.forkTags ?? [];
  const removedVersions = deletePlan?.removedTags.filter((tag) => tag !== meta.tag && !forkTags.includes(tag)) ?? [];
  const forksBehindTags = isSnapshot(meta)
    ? []
    : all
        .filter((item) => {
          const pinned = item.parent === undefined ? undefined : all.find((entry) => entry.tag === item.parent);
          return pinned && snapshotBelongsTo(pinned, meta) && pinned.textHash !== meta.textHash;
        })
        .map((item) => item.tag);
  const forksBehind = forksBehindTags.length;
  const shownForks = forksBehindTags.slice(0, MAX_LISTED_FORKS).join(", ") + (forksBehind > MAX_LISTED_FORKS ? ", ..." : ".");
  const newestTag = newestSnapshot(all, meta.tag)?.tag;

  async function lock() {
    const res = await fetch(`${resumePath(meta.tag)}/lock`, { method: locked ? "DELETE" : "POST" }).catch(() => null);
    if (!res?.ok) {
      if (!locked) toast({ kind: "error", message: "The resume could not be locked." });
      else toast({ kind: "error", message: res?.status === 409 ? "A fork uses this snapshot." : "The resume could not be unlocked." });
      return;
    }
    if (isSnapshot(meta)) onOpenVersion(source);
    await onUpdated();
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${resumePath(source)}/jobs`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { jobs?: ResumeJob[] } | null) => {
        if (!controller.signal.aborted && Array.isArray(data?.jobs)) setJobs(data.jobs);
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, [source, jobsRevision]);

  useDismiss(fork.forking || deletion.deleting || jobsOpen, ".resume-popover", () => {
    fork.setForking(false);
    deletion.setDeleting(false);
    deletion.setDeleteError(null);
    setJobsOpen(false);
  });

  function startRename() {
    rename.startRename();
    setMenuOpen(false);
    setLinkOpen(false);
    deletion.setDeleting(false);
    setJobsOpen(false);
  }

  function startFork() {
    fork.startFork();
    setMenuOpen(false);
    setLinkOpen(false);
    rename.setRenaming(false);
    deletion.setDeleting(false);
    setJobsOpen(false);
  }

  function startDelete() {
    deletion.startDelete();
    setMenuOpen(false);
    setLinkOpen(false);
    rename.setRenaming(false);
    setJobsOpen(false);
  }

  function openJobs() {
    setJobsOpen(true);
    setMenuOpen(false);
    setLinkOpen(false);
    rename.setRenaming(false);
    fork.setForking(false);
    deletion.setDeleting(false);
  }

  function openLinkJob() {
    setLinkOpen(true);
    setJobsOpen(false);
    rename.cancelRename();
    fork.setForking(false);
    deletion.cancelDelete();
  }

  async function linkJob(jobId: string | null) {
    if (!jobId) return "Pick a job.";
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/submitted`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: meta.tag }),
    }).catch(() => null);
    if (!response?.ok) return documentErrorText(response, "The job link could not be saved.");
    setJobsRevision((revision) => revision + 1);
    await onUpdated();
    return null;
  }

  return (
    <DocumentHead
      editing={editing}
      onBack={onBack}
      title={<DocumentTitle tag={meta.tag} readOnly={readOnly} disabled={isSnapshot(meta)} rename={rename} onRename={startRename} />}
      titleError={<DocumentRenameError rename={rename} />}
      status={
        <>
          {editing && <span className="resume-version">{`v${shownVersion}`}</span>}
          {!editing && <DocumentLock locked={locked} onClick={lock} />}
          {!editing && listedVersions.length > 0 && all.some((item) => item.tag === source) && (
            <DocumentVersions value={meta.tag} onChange={onOpenVersion} options={[
              { value: source, version: all.find((item) => item.tag === source)?.version ?? meta.version },
              ...listedVersions.map((item) => ({ value: item.tag, version: item.version })),
            ]} />
          )}
        </>
      }
      saveStatus={editing && !readOnly ? (saveStatus ?? "Saved") : undefined}
      job={jobs.length > 0 ? <DocumentLinkedJob jobId={jobs[0].jobId} company={jobs[0].company} title={jobs[0].title} count={jobs.length} /> : null}
      actions={
        <>
        <DocumentExport disabled={!exportReady} onPrint={onPrint} />
        {!editing && newer && (
          <button
            type="button"
            className="btn btn-secondary"
            title={`Forked parent has a newer locked version: ${newer.tag}. Current parent version: ${meta.parent}.`}
            onClick={merge.update}
          >
            Update
            <OutdatedDot labelled={false} />
          </button>
        )}
        {!editing && forksBehind > 0 && (
          <button
            type="button"
            className="btn btn-secondary"
            title={`Parent has a newer locked version: ${newestTag}. Forks on an older version: ${shownForks}`}
            onClick={merge.updateForks}
          >
            {`Update forks (${forksBehind})`}
            <OutdatedDot labelled={false} />
          </button>
        )}
        {!editing && (
          <button type="button" className="btn btn-primary" onClick={locked ? onView : onEdit}>
            {locked ? "View" : "Edit"}
          </button>
        )}
        {readOnly && locked && !isSnapshot(meta) && (
          <button type="button" className="btn btn-primary" onClick={() => setConfirmEdit(true)}>
            Edit
          </button>
        )}
        <DocumentMenu tag={meta.tag} open={menuOpen} onOpenChange={setMenuOpen} hidden={readOnly}
          badge={editing && Boolean(newer || forksBehind > 0)}
          save={editing && !readOnly ? { enabled: canSave, action: () => saveAction?.() } : undefined}
          lock={editing ? { locked, action: () => void lock() } : undefined}
          link={editing && !readOnly ? { action: openLinkJob, disabled: saveStatus === "Unsaved" || saveStatus === "Save failed" } : undefined}
          deletion={{ action: startDelete }}>
              {editing && newer && (
                <DocumentMenuItem onClick={() => { setMenuOpen(false); void merge.update(); }}>
                  Update
                </DocumentMenuItem>
              )}
              {editing && forksBehind > 0 && (
                <DocumentMenuItem onClick={() => { setMenuOpen(false); void merge.updateForks(); }}>
                  {`Update forks (${forksBehind})`}
                </DocumentMenuItem>
              )}
              <a
                role="menuitem"
                className="resume-menu-item"
                href={`${resumePath(meta.tag)}/file?download=1`}
                onClick={() => setMenuOpen(false)}
              >
                Download
              </a>
              <DocumentMenuItem onClick={openJobs}>
                {`Jobs (${jobs.length})`}
              </DocumentMenuItem>
              <DocumentMenuItem onClick={startFork}>
                Fork
              </DocumentMenuItem>
        </DocumentMenu>
        </>
      }
    >
      {confirmEdit && (
        <DocumentStartVersion version={meta.version + 1} onCancel={() => setConfirmEdit(false)} onStart={() => {
          setConfirmEdit(false);
          onEdit();
        }} />
      )}
      {fork.forking && (
        <form className="resume-popover" onSubmit={fork.saveFork}>
          <input
            autoFocus
            className="input resume-popover-input"
            aria-label={`Fork name for ${meta.tag}`}
            value={fork.forkValue}
            onChange={(e) => fork.setForkValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") fork.setForking(false);
            }}
          />
          <button type="submit" className="btn btn-primary" disabled={fork.forkValue === ""}>
            Fork
          </button>
          {fork.forkError && <div role="alert" className="alert alert-error">{fork.forkError}</div>}
        </form>
      )}
      {deletion.deleting && (
        <DocumentDeleteConfirm
          tag={meta.tag} pending={deletion.deletePending} onCancel={deletion.cancelDelete}
          onConfirm={() => { if (deletePlan) void deletion.confirmDelete(deletePlan.removedTags); }}
        >
          {(hasSnapshots || forkTags.length > 0) && (
            <div className="resume-actions resume-delete-options">
              {hasSnapshots && (
                <label className="resume-actions">
                  <input type="checkbox" disabled={deletion.deletePending} checked={deletion.withSnapshots} onChange={(e) => deletion.setWithSnapshots(e.target.checked)} />
                  Snapshots
                </label>
              )}
              {forkTags.length > 0 && (
                <label className="resume-actions">
                  <input type="checkbox" disabled={deletion.deletePending} checked={deletion.withForks} onChange={(e) => deletion.setWithForks(e.target.checked)} />
                  Forks
                </label>
              )}
            </div>
          )}
          {deletion.withForks && forkTags.length > 0 && (
            <div role="status" className="resume-delete-summary">{`Forks to delete: ${forkTags.join(", ")}.`}</div>
          )}
          {removedVersions.length > 0 && (
            <div className="resume-delete-summary">{`Snapshots to delete: ${removedVersions.join(", ")}.`}</div>
          )}
          {orphans.length > 0 && (
            <div role="alert" className="alert alert-error">{`These forks become roots: ${orphans.join(", ")}.`}</div>
          )}
          {deletion.deleteError && <div role="alert" className="alert alert-error">{deletion.deleteError}</div>}
        </DocumentDeleteConfirm>
      )}
      {linkOpen && <DocumentLinkJob onLink={linkJob} onClose={() => setLinkOpen(false)} />}
      {jobsOpen && (
        <div className="resume-popover resume-jobs-popover" role="region" aria-label={`Jobs for ${source}`}>
          {jobs.length === 0 ? (
            <p className="resume-jobs-empty">No jobs.</p>
          ) : (
            <ul className="resume-jobs-list">
              {jobs.map((job) => (
                <li key={job.jobId}>
                  <a
                    className="resume-jobs-link"
                    href={`/jobs/${encodeURIComponent(job.jobId)}/review`}
                    onClick={() => setJobsOpen(false)}
                  >
                    <span className="resume-jobs-title">{job.title || "—"}</span>
                    <span className="resume-jobs-meta">
                      <span>{job.company || "—"}</span>
                      <span className="mono">{`v${job.version}`}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </DocumentHead>
  );
}
