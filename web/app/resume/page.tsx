"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { ResumeViewer } from "@/shared/ui/resume-viewer";
import { ResumeEditor } from "@/features/resumes/ui/resume-editor";
import { ResumeDetailHead } from "@/features/resumes/ui/resume-detail-head";
import { useResumeTableConfig } from "@/features/resumes/ui/resume-graph";
import { isLockedText, newerParentSnapshot, resumeTagOf, visibleResumes } from "@/shared/lib/resumes/snapshots";
import { ResumeNew } from "@/features/resumes/ui/resume-new";
import { DocumentLibraryPage } from "@/shared/ui/document-library-page";
import { useDocumentCollection } from "@/shared/ui/use-document-collection";
import { useDocumentFilter } from "@/shared/ui/use-document-filter";

const decodeResumes = (body: unknown) => (body as { resumes: ResumeMeta[] }).resumes;
const resumeFields = (item: ResumeMeta) => [item.tag];
const mutedSnapshot = (tag: string, tags: string[]) =>
  tags.some((base) => tag !== base && tag.startsWith(`${base}-v`) && /^\d+$/.test(tag.slice(base.length + 2)));

export default function ResumePage() {
  const [trashRev, setTrashRev] = useState(0);
  const [exportState, setExportState] = useState<{ source: string; onPrint?: () => void } | null>(null);
  const [viewingTag, setViewingTag] = useState<string | null>(null);
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const urlApplied = useRef(false);
  const [adding, setAdding] = useState(false);
  const [prefill, setPrefill] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saveAction, setSaveAction] = useState<() => void>(() => () => {});
  const [canSave, setCanSave] = useState(false);
  const [saveStatus, setSaveStatus] = useState("Saved");
  const registerSaveAction = useCallback((action: () => void, enabled: boolean) => {
    setSaveAction(() => action);
    setCanSave(enabled);
  }, []);

  const applySelection = useCallback((items: ResumeMeta[]) => {
    if (urlApplied.current) return;
    urlApplied.current = true;
    const query = new URLSearchParams(window.location.search);
    if (query.get("create") === "1") {
      setAdding(true);
      setPrefill(query.get("prefill") ?? "");
      query.delete("create");
      query.delete("prefill");
      window.history.replaceState(null, "", `/resume${query.size ? `?${query.toString()}` : ""}`);
    }
    const tag = query.get("tag");
    if (tag) setViewingTag((current) => current ?? tag);
    const mode = query.get("mode");
    if (tag && (mode === "edit" || mode === "view") && items.some((item) => item.tag === tag)) {
      setReadOnly(mode === "view");
      setEditingTag(tag);
    }
  }, []);
  const { items: all, setItems: setResumes, load: loadResumes, noProfile, failed: loadFailed } = useDocumentCollection({
    endpoint: "/api/resumes", decode: decodeResumes, onLoaded: applySelection,
  });
  const handleRefreshed = useCallback((meta: ResumeMeta) => {
    setResumes((items) => items?.map((item) => item.tag === meta.tag ? meta : item) ?? null);
  }, [setResumes]);
  const resumes = useMemo(
    () => (all ? visibleResumes(all).map((item) => ({ ...item, parent: resumeTagOf(all, item.parent) })) : null),
    [all]
  );
  const filter = useDocumentFilter(resumes, resumeFields);
  const selected = all?.find((item) => item.tag === viewingTag);
  const selectedVisible = selected && (
    selected.tag === editingTag || !filter.query.trim() ||
    filter.filtered.some((item) => item.tag === selected.tag || item.tag === resumeTagOf(all ?? [], selected.tag))
  );
  const viewed = selectedVisible ? selected : filter.filtered[0] ?? null;
  const outdated = useMemo(
    () => new Set((all ?? []).filter((item) => newerParentSnapshot(all ?? [], item)).map((item) => item.tag)),
    [all]
  );

  const viewedTag = viewed?.tag ?? null;
  useEffect(() => {
    if (!urlApplied.current || viewedTag === null) return;
    const query = new URLSearchParams(window.location.search);
    query.set("tag", viewedTag);
    if (editingTag === viewedTag) query.set("mode", readOnly ? "view" : "edit");
    else query.delete("mode");
    window.history.replaceState(null, "", `/resume?${query.toString()}`);
  }, [viewedTag, editingTag, readOnly]);

  const handleSaved = useCallback(() => {
    setRevision((n) => n + 1);
    void loadResumes();
  }, [loadResumes]);

  async function handleCreated(created: string, edit: boolean) {
    setAdding(false);
    setViewingTag(created);
    setEditingTag(edit ? created : null);
    await loadResumes();
  }

  function select(next: string) {
    if (next === viewed?.tag && editingTag === null) return;
    if (editingTag !== null && dirty && !window.confirm("Discard unsaved changes?")) return;
    setViewingTag(next);
    setEditingTag(null);
    setReadOnly(false);
  }

  function open(tag: string, view: boolean) {
    setViewingTag(tag);
    setReadOnly(view);
    setEditingTag(tag);
  }

  const editing = viewed !== null && editingTag === viewed.tag;
  const exportSource = JSON.stringify([viewedTag, editing]);
  const registerExport = useCallback((ready: boolean, onPrint?: () => void) => {
    setExportState((current) => ready ? { source: exportSource, onPrint }
      : current?.source === exportSource ? null : current);
  }, [exportSource]);
  const currentExport = exportState?.source === exportSource ? exportState : null;
  const table = useResumeTableConfig({
    items: filter.filtered,
    selectedTag: viewed?.tag,
    outdated,
  });

  return (
    <DocumentLibraryPage
      title="Resume"
      noProfile={noProfile}
      items={resumes}
      filter={filter}
      loadError={loadFailed ? "The resumes could not be loaded." : undefined}
      creating={adding}
      onCreate={() => setAdding(true)}
      onCancelCreate={() => setAdding(false)}
      createTitle="New resume"
      renderCreate={(onCancel) => <ResumeNew resumes={resumes ?? []} initialTag={prefill} onCancel={onCancel} onCreated={handleCreated} />}
      tableLabel="Resume forks"
      columns={table.columns}
      orderedItems={table.orderedItems}
      tableOverlay={table.overlay}
      rowHeight={table.rowHeight}
      selectedTag={viewed?.tag}
      onSelect={select}
      trash={{
        endpoint: "/api/resumes/trash",
        revision: trashRev,
        onRestored: loadResumes,
        errorMessage: "The resume could not be restored.",
        mutedTag: mutedSnapshot,
      }}
      editing={editing}
      renderDetail={() => (viewed ? (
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
            exportReady={currentExport !== null}
            onPrint={currentExport?.onPrint}
            saveAction={saveAction}
            canSave={canSave}
            saveStatus={saveStatus}
            onView={() => open(viewed.tag, true)}
            onEdit={() => open(viewed.tag, false)}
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
              onExportChange={registerExport}
              onDirtyChange={setDirty}
              onSaved={handleSaved}
              onRefreshed={handleRefreshed}
              onSaveAction={registerSaveAction}
              onStatus={setSaveStatus}
            />
          ) : (
            <ResumeViewer tag={viewed.tag} ext={viewed.ext} edited={viewed.edited} revision={revision}
              onRefreshed={handleRefreshed} onExportChange={registerExport} />
          )}
        </>
      ) : null)}
    />
  );
}
