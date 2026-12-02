"use client";

import { type ReactNode, useEffect, useState } from "react";
import { ArrowLeft, LockKeyhole, LockKeyholeOpen } from "lucide-react";
import { planResumeDelete } from "@/shared/lib/resumes/delete-plan";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { useToast } from "@/shared/ui/toast";
import { useDismiss } from "@/features/resumes/ui/use-dismiss";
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

function TitleLine({
  editing,
  version,
  status,
  children,
}: {
  editing: boolean;
  version: number;
  status: ReactNode;
  children: ReactNode;
}) {
  if (!editing) {
    return (
      <div className="resume-title-line resume-title-line--status">
        {children}
        {status}
      </div>
    );
  }
  return (
    <div className="resume-title-line">
      {children}
      <span className="resume-version">{`v${version}`}</span>
      {status}
    </div>
  );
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
  onSlot,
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
  onSlot?: (element: HTMLElement | null) => void;
  saveAction?: () => void;
  canSave?: boolean;
  saveStatus?: string;
}) {
  const toast = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false);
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
  }, [source]);

  useDismiss(menuOpen, "[data-resume-menu]", () => setMenuOpen(false));
  useDismiss(fork.forking || deletion.deleting || jobsOpen, ".resume-popover", () => {
    fork.setForking(false);
    deletion.setDeleting(false);
    deletion.setDeleteError(null);
    setJobsOpen(false);
  });

  function startRename() {
    rename.startRename();
    setMenuOpen(false);
    deletion.setDeleting(false);
    setJobsOpen(false);
  }

  function startFork() {
    fork.startFork();
    setMenuOpen(false);
    rename.setRenaming(false);
    deletion.setDeleting(false);
    setJobsOpen(false);
  }

  function startDelete() {
    deletion.startDelete();
    setMenuOpen(false);
    rename.setRenaming(false);
    setJobsOpen(false);
  }

  function openJobs() {
    setJobsOpen(true);
    setMenuOpen(false);
    rename.setRenaming(false);
    fork.setForking(false);
    deletion.setDeleting(false);
  }

  return (
    <div className={editing ? "resume-detail-head resume-detail-head--editing" : "resume-detail-head"}>
      {editing && (
        <button type="button" className="btn btn-secondary resume-back" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
      )}
      <div className="resume-item-info">
        <TitleLine
          editing={editing}
          version={shownVersion}
          status={
          <>
        {editing && !readOnly && <span role="status" aria-live="polite" className="resume-version resume-save-status" title={saveStatus}>{saveStatus}</span>}
        {!editing && (
        <button
          type="button"
          className="btn btn-secondary lock-button"
          data-state={locked ? "locked" : "unlocked"}
          aria-label={locked ? "Unlock" : "Lock"}
          onClick={lock}
        >
          {locked ? (
            <LockKeyhole key="locked" className="lock-button__icon" size={16} aria-hidden="true" />
          ) : (
            <LockKeyholeOpen key="unlocked" className="lock-button__icon" size={16} aria-hidden="true" />
          )}
        </button>
        )}
        {!editing && listedVersions.length > 0 && all.some((item) => item.tag === source) && (
          <select
            className="input input--sm resume-version-select"
            aria-label="Version"
            value={meta.tag}
            onChange={(e) => onOpenVersion(e.target.value)}
          >
            <option value={source}>{`v${all.find((item) => item.tag === source)?.version ?? meta.version}`}</option>
            {listedVersions.map((item) => (
              <option key={item.tag} value={item.tag}>{`v${item.version}`}</option>
            ))}
          </select>
        )}
          </>
        }
        >
        {readOnly ? (
          <h2 className="section-title">{meta.tag}</h2>
        ) : rename.renaming ? (
          <form className="resume-rename" onSubmit={rename.saveRename}>
            <span className="resume-rename-sizer" data-value={rename.renameValue}>
              <input
                autoFocus
                className="input input--sm"
                aria-label={`New tag for ${meta.tag}`}
                value={rename.renameValue}
                onChange={(e) => rename.setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") rename.cancelRename();
                }}
                onBlur={rename.cancelRename}
                onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              />
            </span>
          </form>
        ) : (
          <h2 className="section-title">
            <button
              type="button"
              className="resume-title-button"
              title="Rename"
              disabled={isSnapshot(meta)}
              onClick={startRename}
              onKeyDown={(e) => {
                if (e.key === "F2") startRename();
              }}
            >
              {meta.tag}
            </button>
          </h2>
        )}
        </TitleLine>
        {rename.renaming && rename.renameError && (
          <span role="alert" className="hint resume-rename-error">{rename.renameError}</span>
        )}
      </div>
      <div className="resume-actions">
        {editing && <div className="resume-bar-slot" ref={onSlot} />}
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
        <div className="resume-menu" data-resume-menu hidden={readOnly}>
          <button
            type="button"
            className="btn btn-secondary resume-menu-button"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-badge={editing && (newer || forksBehind > 0) ? "true" : undefined}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {"⋯"}
          </button>
          {menuOpen && (
            <div role="menu" aria-label={`Actions for ${meta.tag}`} className="resume-menu-list">
              {editing && !readOnly && (
                <button type="button" role="menuitem" className="resume-menu-item" disabled={!canSave} onClick={() => { setMenuOpen(false); saveAction?.(); }}>
                  Save (Ctrl+S)
                </button>
              )}
              {editing && (
                <button type="button" role="menuitem" className="resume-menu-item" onClick={() => { setMenuOpen(false); void lock(); }}>
                  {locked ? "Unlock" : "Lock"}
                </button>
              )}
              {editing && newer && (
                <button type="button" role="menuitem" className="resume-menu-item" onClick={() => { setMenuOpen(false); void merge.update(); }}>
                  Update
                </button>
              )}
              {editing && forksBehind > 0 && (
                <button type="button" role="menuitem" className="resume-menu-item" onClick={() => { setMenuOpen(false); void merge.updateForks(); }}>
                  {`Update forks (${forksBehind})`}
                </button>
              )}
              <a
                role="menuitem"
                className="resume-menu-item"
                href={`${resumePath(meta.tag)}/file?download=1`}
                onClick={() => setMenuOpen(false)}
              >
                Download
              </a>
              <button type="button" role="menuitem" className="resume-menu-item" onClick={openJobs}>
                {`Jobs (${jobs.length})`}
              </button>
              <button type="button" role="menuitem" className="resume-menu-item" onClick={startFork}>
                Fork
              </button>
              <button
                type="button"
                role="menuitem"
                className="resume-menu-item resume-menu-item--danger"
                onClick={startDelete}
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </div>
      {confirmEdit && (
        <>
          <div className="drawer-backdrop" onClick={() => setConfirmEdit(false)} aria-hidden="true" />
          <div
            className="drawer resume-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={`Start version ${meta.version + 1}`}
            onKeyDown={(e) => {
              if (e.key === "Escape") setConfirmEdit(false);
            }}
          >
            <h3 className="resume-confirm-title">{`Start version ${meta.version + 1}?`}</h3>
            <div className="resume-actions">
              <button
                autoFocus
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setConfirmEdit(false);
                  onEdit();
                }}
              >
                {`Start version ${meta.version + 1}`}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmEdit(false)}>
                Cancel
              </button>
            </div>
          </div>
        </>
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
        <div className="resume-popover">
          <div className="resume-actions">
            <span className="resume-item-tag">{`Delete ${meta.tag}?`}</span>
            <button type="button" className="btn btn-danger" disabled={deletion.deletePending} onClick={() => { if (deletePlan) void deletion.confirmDelete(deletePlan.removedTags); }}>
              Yes
            </button>
            <button type="button" className="btn btn-secondary" onClick={deletion.cancelDelete}>
              Cancel
            </button>
          </div>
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
        </div>
      )}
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
    </div>
  );
}
