"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Job } from "@/shared/types/csv";
import type { CoverLetterMeta } from "@/shared/types/cover-letters/meta-store";
import { normalizeMarkdown } from "@/shared/lib/normalize-markdown";
import { DocumentLinkJob } from "@/shared/ui/document-link-job";
import { CoverLetterSheet } from "@/shared/ui/cover-letter-sheet";
import { DocumentEditorPanes, DocumentEditorStatus, DocumentExport } from "@/shared/ui/document-editor";
import {
  DocumentDeleteConfirm, DocumentHead, DocumentLock, DocumentMenu,
  DocumentRenameError, DocumentSaveStatus, DocumentStartVersion, DocumentTitle, DocumentVersions,
  useDocumentRename,
} from "@/shared/ui/document-head";
import { DocumentLoadStatus } from "@/shared/ui/document-workspace";
import { useDocumentDraft } from "@/shared/ui/use-document-draft";
import { useDocumentRefresh } from "@/shared/ui/use-document-refresh";
import { useDismiss } from "@/shared/ui/use-dismiss";
import { printCoverLetter } from "@/features/cover-letters/lib/print";

const REASONS: Record<string, string> = {
  in_use: "Attached to an application.",
  exists: "That tag is already in use.",
  invalid_tag: "Use lowercase letters, digits and hyphens.",
};

async function failure(response: Response | null, fallback: string) {
  const data = (await response?.json().catch(() => null)) as { reason?: string; error?: string } | null | undefined;
  return { reason: data?.reason, message: REASONS[data?.reason ?? ""] ?? data?.error ?? fallback };
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const BROWSE_PATH = "/cover-letters";

type LetterResult = { meta: CoverLetterMeta };

async function loadVersion(endpoint: string, version: number, signal?: AbortSignal) {
  try {
    const response = await fetch(`${endpoint}/versions/${version}`, { signal });
    if (!response.ok) return null;
    const body = await response.json() as { text: string };
    return { version, text: body.text };
  } catch {
    return null;
  }
}

function LinkedJob({ jobId }: { jobId: string }) {
  const [job, setJob] = useState<Pick<Job, "company" | "title"> | null>(null);
  const encodedId = encodeURIComponent(jobId);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/jobs/${encodedId}`, { signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as Pick<Job, "company" | "title"> : null)
      .then((result) => {
        if (!controller.signal.aborted) setJob(result);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [encodedId]);

  const label = [job?.company, job?.title].filter(Boolean).join(" · ");
  return (
    <div className="letter-meta">
      <a className="letter-meta-link" href={`/jobs/${encodedId}/review`}>{label || "Linked job"}</a>
    </div>
  );
}

export function CoverLetterEditor({ tag, library }: {
  tag: string;
  library?: {
    query: string;
    onUpdated: (letter: CoverLetterMeta) => void;
    onDeleted: () => void;
  };
}) {
  const router = useRouter();
  const endpoint = `/api/cover-letters/${encodeURIComponent(tag)}`;
  const browse = library !== undefined;
  const [meta, setMeta] = useState<CoverLetterMeta | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [startVersion, setStartVersion] = useState(false);
  const [confirmEdit, setConfirmEdit] = useState(false);
  const [frozen, setFrozen] = useState<{ version: number; text: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<"link" | "delete" | null>(null);
  const [forceDelete, setForceDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const liveLocked = meta !== null && meta.lockedVersion === meta.version;
  const readOnly = browse || frozen !== null || (liveLocked && !startVersion);
  const { changed, reload, remember } = useDocumentRefresh<LetterResult & { text: string }>({
    endpoint, ready: meta !== null, paused: pending,
    apply: (result, discard): boolean | null => {
      const applied = refreshText(result.text, discard, normalizeMarkdown);
      if (applied === null) return null;
      if (applied) setMeta(result.meta);
      if (!discard) library?.onUpdated(result.meta);
      return applied;
    },
  });
  const handleSaved = useCallback(({ meta }: LetterResult) => setMeta(meta), []);
  const draft = useDocumentDraft({
    endpoint, readOnly, locked: liveLocked, active: !browse && meta !== null, paused: changed || pending || panel === "link",
    onSaved: handleSaved, saveError: "The cover letter could not be saved.",
  });
  const { reset, refreshText, dirty, saving } = draft;

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          if (controller.signal.aborted) return;
          setLoadFailed(true);
          return;
        }
        const result = await response.json() as LetterResult & { text: string };
        if (controller.signal.aborted) return;
        const value = browse ? null : new URLSearchParams(window.location.search).get("version");
        if (value !== null) {
          const version = result.meta.versions.find((entry) => String(entry.version) === value && entry.version !== result.meta.version);
          const snapshot = version ? await loadVersion(endpoint, version.version, controller.signal) : null;
          if (controller.signal.aborted) return;
          if (snapshot) setFrozen(snapshot);
          else setActionError("That version could not be opened.");
        }
        setMeta(result.meta);
        reset(result.text);
        remember(response);
      })
      .catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, [browse, endpoint, loadAttempt, remember, reset]);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function closePanel() {
    if (pending) return;
    setPanel(null);
    setActionError(null);
  }

  useDismiss(panel === "delete", ".resume-popover", closePanel);

  function update(next: CoverLetterMeta) {
    setMeta(next);
    library?.onUpdated(next);
  }

  async function patch(body: Record<string, string | null>) {
    const response = await fetch(endpoint, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) })
      .catch(() => null);
    return response?.ok
      ? { meta: ((await response.json()) as LetterResult).meta }
      : { error: (await failure(response, "The change could not be saved.")).message };
  }

  const rename = useDocumentRename(tag, async (value) => {
    const next = value.trim();
    if (next === tag) return null;
    setPending(true);
    try {
      const result = await patch({ tag: next });
      if (result.meta) {
        if (library) library.onUpdated(result.meta);
        else router.push(`${BROWSE_PATH}/${encodeURIComponent(result.meta.tag)}`);
      }
      return result.error ?? null;
    } finally {
      setPending(false);
    }
  });

  async function chooseVersion(value: string) {
    setActionError(null);
    if (value === "live") {
      setFrozen(null);
      return;
    }
    setPending(true);
    try {
      const snapshot = await loadVersion(endpoint, Number(value));
      if (snapshot) setFrozen(snapshot);
      else setActionError("That version could not be opened.");
    } finally {
      setPending(false);
    }
  }

  async function toggleLock(locked: boolean) {
    setMenuOpen(false);
    setActionError(null);
    setPending(true);
    try {
      const query = frozen ? `?version=${frozen.version}` : "";
      const response = await fetch(`${endpoint}/lock${query}`, { method: locked ? "DELETE" : "POST" }).catch(() => null);
      if (!response?.ok) {
        setActionError((await failure(response, locked ? "The cover letter could not be unlocked." : "The cover letter could not be locked.")).message);
        return;
      }
      update(((await response.json()) as LetterResult).meta);
      setFrozen(null);
      setStartVersion(false);
    } finally {
      setPending(false);
    }
  }

  async function linkJob(jobId: string | null) {
    setPending(true);
    try {
      const result = await patch({ jobId });
      if (result.meta) update(result.meta);
      return result.error ?? null;
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    setPending(true);
    setActionError(null);
    try {
      const response = await fetch(`${endpoint}${forceDelete ? "?force=true" : ""}`, { method: "DELETE" }).catch(() => null);
      if (response?.ok) {
        if (library) library.onDeleted();
        else router.push(BROWSE_PATH);
        return;
      }
      const failed = await failure(response, "The cover letter could not be deleted.");
      setActionError(failed.message);
      setForceDelete(failed.reason === "in_use");
    } finally {
      setPending(false);
    }
  }

  function openPanel(next: "link" | "delete") {
    setMenuOpen(false);
    rename.cancelRename();
    setActionError(null);
    setForceDelete(false);
    setPanel(next);
  }

  function back() {
    if (saving || pending || (dirty && !window.confirm("Discard unsaved changes?"))) return;
    const params = new URLSearchParams({ tag });
    const query = new URLSearchParams(window.location.search).get("q");
    if (query) params.set("q", query);
    router.push(`${BROWSE_PATH}?${params}`);
  }

  function retryLoad() {
    setLoadFailed(false);
    setLoadAttempt((attempt) => attempt + 1);
  }

  const shownText = frozen?.text ?? draft.text;
  const sheet = <CoverLetterSheet text={shownText} />;
  const loadError = loadFailed ? "The cover letter could not be opened." : undefined;

  if (!meta) {
    if (browse) {
      return (
        <div className="resume-viewer">
          <DocumentLoadStatus loading={!loadFailed} error={loadError} />
          {loadFailed && <button type="button" className="btn btn-secondary btn-sm" onClick={retryLoad}>Retry</button>}
        </div>
      );
    }
    return (
      <>
        <DocumentHead editing onBack={back} title={<h2 className="section-title">{tag}</h2>} status={null} actions={null} />
        <div className="resume-editor">
          <DocumentEditorPanes label="Cover letter text editor" text={null} onEdit={draft.edit} loadError={loadError} onRetry={retryLoad}>
            {null}
          </DocumentEditorPanes>
        </div>
      </>
    );
  }

  const locked = frozen !== null || liveLocked;
  const version = liveLocked && !readOnly ? meta.version + 1 : meta.version;
  const versions = meta.versions.filter((item) => item.version !== meta.version).slice().reverse();
  const busy = pending || saving;
  const preventLock = busy || dirty;
  const error = panel ? null : draft.error ?? actionError;
  const errorRow = (message: string) => <div role="alert" className="alert alert-error">{message}</div>;
  const editorQuery = new URLSearchParams();
  if (frozen) editorQuery.set("version", String(frozen.version));
  if (library?.query) editorQuery.set("q", library.query);
  const editorPath = `${BROWSE_PATH}/${encodeURIComponent(tag)}${editorQuery.size ? `?${editorQuery}` : ""}`;

  return (
    <>
      <DocumentHead
        editing={!browse}
        onBack={back}
        title={<DocumentTitle tag={tag} readOnly={!browse && readOnly} disabled={busy || frozen !== null} rename={rename}
          onRename={() => { closePanel(); setMenuOpen(false); rename.startRename(); }} />}
        titleError={<DocumentRenameError rename={rename} />}
        status={
          <>
            {versions.length > 0 ? (
              <DocumentVersions value={frozen ? String(frozen.version) : "live"} disabled={busy}
                options={[{ value: "live", version }, ...versions.map((item) => ({ value: String(item.version), version: item.version }))]}
                onChange={(value) => void chooseVersion(value)} />
            ) : !browse && <span className="resume-version">{`v${version}`}</span>}
            {(browse || readOnly) && <DocumentLock locked={locked} disabled={preventLock} onClick={() => void toggleLock(locked)} />}
            {!browse && !readOnly && <DocumentSaveStatus status={draft.status} />}
          </>
        }
        actions={
          <>
            <DocumentExport disabled={pending} onPrint={() => printCoverLetter(tag)} />
            {browse && (
              <a className="btn btn-primary"
                href={editorPath}>
                {locked ? "View" : "Edit"}
              </a>
            )}
            {!browse && readOnly && !frozen && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setConfirmEdit(true)}>Edit</button>
            )}
            <DocumentMenu tag={tag} open={menuOpen} onOpenChange={setMenuOpen} hidden={!browse && readOnly}
              save={!browse ? { action: () => void draft.save(), enabled: draft.canSave && !pending } : undefined}
              lock={!browse ? { action: () => void toggleLock(locked), locked, disabled: preventLock } : undefined}
              link={{ action: () => openPanel("link"), disabled: busy || dirty }}
              deletion={{ action: () => openPanel("delete"), disabled: busy }} />
          </>
        }
      >
        {confirmEdit && (
          <DocumentStartVersion version={meta.version + 1} onCancel={() => setConfirmEdit(false)}
            onStart={() => { setConfirmEdit(false); setStartVersion(true); }} />
        )}
        {panel === "delete" && (
          <DocumentDeleteConfirm tag={tag} pending={pending || saving} onConfirm={() => void remove()} onCancel={closePanel} force={forceDelete}>
            {actionError && errorRow(actionError)}
          </DocumentDeleteConfirm>
        )}
        {panel === "link" && <DocumentLinkJob currentJob={meta.jobId} onLink={linkJob} onClose={closePanel} />}
        {meta.jobId && <LinkedJob key={meta.jobId} jobId={meta.jobId} />}
      </DocumentHead>
      {browse ? (
        <>
          {error && errorRow(error)}
          <div className="resume-viewer">{sheet}</div>
        </>
      ) : (
        <div className="resume-editor">
          <DocumentEditorStatus error={error} autosaveUnavailable={draft.autosave === "failed"}
            onRetry={draft.retrySettings} onReload={changed && !pending ? reload : undefined} />
          <DocumentEditorPanes label="Cover letter text editor" text={shownText} readOnly={readOnly || pending || panel === "link"} onEdit={draft.edit} onRetry={retryLoad}>
            {sheet}
          </DocumentEditorPanes>
        </div>
      )}
    </>
  );
}
