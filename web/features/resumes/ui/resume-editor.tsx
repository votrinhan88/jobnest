"use client";

import { useCallback, useEffect, useState } from "react";
import { ResumeSheet } from "@/shared/ui/resume-sheet";
import { normalizeMarkdown } from "@/shared/lib/normalize-markdown";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";

import { DocumentEditorPanes, DocumentEditorStatus } from "@/shared/ui/document-editor";
import { useDocumentDraft } from "@/shared/ui/use-document-draft";
import { useDocumentRefresh } from "@/shared/ui/use-document-refresh";

type ResumeResult = { meta: ResumeMeta; text: string | null };

type Props = {
  tag: string;
  locked?: boolean;
  readOnly?: boolean;
  onExportChange?: (ready: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (version: number) => void;
  onRefreshed?: (meta: ResumeMeta) => void;
  onSaveAction?: (save: () => void, enabled: boolean) => void;
  onStatus?: (status: string) => void;
};

export function ResumeEditor({ tag, locked = false, readOnly = false, onExportChange, onDirtyChange, onSaved, onRefreshed, onSaveAction, onStatus }: Props) {
  const [loaded, setLoaded] = useState<{ tag: string; text: string | null } | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const endpoint = `/api/resumes/${encodeURIComponent(tag)}`;
  const current = loaded?.tag === tag ? loaded : null;
  const ready = current?.text != null;
  const { changed, reload, remember } = useDocumentRefresh<ResumeResult>({
    endpoint, ready,
    apply: (result, discard): boolean | null => {
      if (result.text === null) return null;
      const applied = refreshText(result.text, discard, (value) => normalizeMarkdown(value).trim());
      if (applied !== null && !discard) onRefreshed?.(result.meta);
      return applied;
    },
  });
  const handleSaved = useCallback((result: { version: number }) => onSaved(result.version), [onSaved]);
  const { text, reset, refreshText, edit, save, canSave, dirty, status, error, autosave, retrySettings } = useDocumentDraft({
    endpoint, readOnly, locked, paused: changed, onSaved: handleSaved, saveError: "The resume could not be saved.",
  });

  useEffect(() => {
    let cancelled = false;
    fetch(endpoint)
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { text: string | null }) : null;
        if (cancelled) return;
        if (res.ok) remember(res);
        setLoaded({ tag, text: body?.text ?? null });
        reset(body?.text ?? "");
      })
      .catch(() => {
        if (!cancelled) setLoaded({ tag, text: null });
      });
    return () => {
      cancelled = true;
    };
  }, [tag, endpoint, loadAttempt, remember, reset]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    onSaveAction?.(() => { void save(); }, canSave);
  }, [canSave, onSaveAction, save]);

  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);

  useEffect(() => {
    onExportChange?.(ready);
    return () => onExportChange?.(false);
  }, [onExportChange, ready]);

  function retryLoad() {
    setLoaded(null);
    setLoadAttempt((attempt) => attempt + 1);
  }

  return (
    <div className="resume-editor">
      <DocumentEditorStatus error={readOnly ? null : error} autosaveUnavailable={!readOnly && autosave === "failed"}
        onRetry={retrySettings} onReload={changed ? reload : undefined} />
      <DocumentEditorPanes
        label="Resume text editor" text={ready ? text : null} readOnly={readOnly} onEdit={edit}
        loadError={current && !ready ? "The resume could not be opened." : undefined} onRetry={retryLoad}
      >
        <ResumeSheet text={text} />
      </DocumentEditorPanes>
    </div>
  );
}
