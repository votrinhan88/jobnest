"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { ResumeViewer } from "@/shared/ui/resume-viewer";
import { ResumeEditor } from "@/features/resumes/ui/resume-editor";
import { ResumeDetailHead } from "@/features/resumes/ui/resume-detail-head";
import { ResumeGraph } from "@/features/resumes/ui/resume-graph";
import { ResumeTrash } from "@/features/resumes/ui/resume-trash";
import { isLockedText, newerParentSnapshot, resumeTagOf, visibleResumes } from "@/shared/lib/resumes/snapshots";
import { ResumeNew } from "@/features/resumes/ui/resume-new";
import { useDialogFocus } from "@/shared/ui/use-dialog-focus";

function NewResumeDialog({
  resumes,
  onCancel,
  onCreated,
}: {
  resumes: ResumeMeta[];
  onCancel: () => void;
  onCreated: (created: string, edit: boolean) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, onCancel);
  return (
    <>
      <div className="drawer-backdrop" onClick={onCancel} aria-hidden="true" />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="drawer resume-new-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="New resume"
      >
        <ResumeNew resumes={resumes} onCancel={onCancel} onCreated={onCreated} />
      </div>
    </>
  );
}

export default function ResumePage() {
  const [all, setAll] = useState<ResumeMeta[] | null>(null);
  const [trashRev, setTrashRev] = useState(0);
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  const [noProfile, setNoProfile] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [viewingTag, setViewingTag] = useState<string | null>(null);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const urlApplied = useRef(false);
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveAction, setSaveAction] = useState<() => void>(() => () => {});
  const [canSave, setCanSave] = useState(false);
  const [saveStatus, setSaveStatus] = useState("Saved");
  const registerSaveAction = useCallback((action: () => void, enabled: boolean) => {
    setSaveAction(() => action);
    setCanSave(enabled);
  }, []);

  const resumes = useMemo(() => (all ? visibleResumes(all) : null), [all]);
  const viewed = all?.find((item) => item.tag === viewingTag) ?? resumes?.[0] ?? null;
  const outdated = useMemo(
    () => new Set((all ?? []).filter((item) => newerParentSnapshot(all ?? [], item)).map((item) => item.tag)),
    [all]
  );
  const graphItems = useMemo(
    () => (resumes ?? []).map((item) => ({ ...item, parent: resumeTagOf(all ?? [], item.parent) })),
    [resumes, all]
  );

  const viewedTag = viewed?.tag ?? null;
  useEffect(() => {
    if (!urlApplied.current || viewedTag === null) return;
    const query = new URLSearchParams({ tag: viewedTag });
    if (editingTag === viewedTag) query.set("mode", readOnly ? "view" : "edit");
    window.history.replaceState(null, "", `/resume?${query.toString()}`);
  }, [viewedTag, editingTag, readOnly]);

  const loadResumes = useCallback(async () => {
    const res = await fetch("/api/resumes").catch(() => null);
    if (res?.status === 400) {
      setNoProfile(true);
      return;
    }
    if (!res?.ok) {
      setLoadFailed(true);
      return;
    }
    const data = (await res.json()) as { resumes: ResumeMeta[] };
    setLoadFailed(false);
    setAll(data.resumes);
    const query = new URLSearchParams(window.location.search);
    const queryTag = query.get("tag");
    if (queryTag) setViewingTag((current) => current ?? queryTag);
    if (!urlApplied.current) {
      urlApplied.current = true;
      const mode = query.get("mode");
      if (queryTag && (mode === "edit" || mode === "view") && data.resumes.some((item) => item.tag === queryTag)) {
        setReadOnly(mode === "view");
        setEditingTag(queryTag);
      }
    }
  }, []);

  const handleSaved = useCallback(() => {
    setRevision((n) => n + 1);
    void loadResumes();
  }, [loadResumes]);

  useEffect(() => {
    async function load() {
      await loadResumes();
    }
    load();
  }, [loadResumes]);

  async function handleCreated(created: string, edit: boolean) {
    setAdding(false);
    setViewingTag(created);
    setEditingTag(edit ? created : null);
    await loadResumes();
  }

  const header = (
    <header className="page-header">
      <h1 className="page-title">Resume</h1>
    </header>
  );

  if (noProfile) {
    return (
      <div className="page-content page-content--large">
        {header}
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  function select(next: string) {
    if (next === viewed?.tag && editingTag === null) return;
    if (editingTag !== null && dirty && !window.confirm("Discard unsaved changes?")) return;
    setViewingTag(next);
    setEditingTag(null);
    setReadOnly(false);
  }

  const editing = viewed !== null && editingTag === viewed.tag;


  return (
    <div className={editing ? "page-content page-content--full page-content--editing" : "page-content page-content--large"}>
      {!editing && header}

      <div className={editing ? "resume-workspace resume-workspace--editing" : "resume-workspace"}>
        {!editing && (
        <div className="resume-main resume-library">
          {resumes && resumes.length > 0 && (
            <div className="resume-actions">
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                Create
              </button>
            </div>
          )}

          {resumes?.length === 0 && (
            <ResumeNew resumes={resumes} onCancel={null} onCreated={handleCreated} />
          )}
          {adding && resumes && resumes.length > 0 && (
            <NewResumeDialog resumes={resumes} onCancel={() => setAdding(false)} onCreated={handleCreated} />
          )}

          {resumes === null && !loadFailed && <p className="loading-row">Loading…</p>}
          {loadFailed && <div role="alert" className="alert alert-error">The resumes could not be loaded.</div>}
          {resumes && resumes.length > 0 && (
            <div className="resume-graph-scroll">
              <ResumeGraph items={graphItems} outdated={outdated} selectedTag={viewed?.tag} onSelect={select} />
            </div>
          )}
          <ResumeTrash revision={trashRev} onRestored={loadResumes} />
        </div>
        )}
        <section className="resume-preview">
          {viewed ? (
            <>
              <ResumeDetailHead
                key={`head-${viewed.tag}`}
                meta={viewed}
                all={all ?? []}
                onOpenVersion={select}
                onUpdated={() => {
                  setRevision((n) => n + 1);
                  return loadResumes();
                }}
                tags={resumes?.map((item) => item.tag) ?? []}
                editing={editing}
                readOnly={editing && readOnly}
                onSlot={setBarSlot}
                saveAction={saveAction}
                canSave={canSave}
                saveStatus={saveStatus}
                onView={() => {
                  setReadOnly(true);
                  setEditingTag(viewed.tag);
                }}
                onEdit={() => {
                  setReadOnly(false);
                  setEditingTag(viewed.tag);
                }}
                onBack={() => select(viewed.tag)}
                onRenamed={(next) => {
                  if (viewingTag === viewed.tag) setViewingTag(next);
                  if (editingTag === viewed.tag) setEditingTag(next);
                  return loadResumes();
                }}
                onForked={(next) => {
                  setViewingTag(next);
                  setEditingTag(next);
                  return loadResumes();
                }}
                onDeleted={() => {
                  setViewingTag(null);
                  setEditingTag(null);
                  setTrashRev((n) => n + 1);
                  return loadResumes();
                }}
              />

              {editing ? (
                <ResumeEditor
                  key={viewed.tag}
                  tag={viewed.tag}
                  locked={isLockedText(all ?? [], viewed)}
                  readOnly={readOnly}
                  barSlot={barSlot}
                  onDirtyChange={setDirty}
                  onSaved={handleSaved}
                  onSaveAction={registerSaveAction}
                  onStatus={setSaveStatus}
                />
              ) : (
                <ResumeViewer tag={viewed.tag} ext={viewed.ext} edited={viewed.edited} revision={revision} />
              )}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
