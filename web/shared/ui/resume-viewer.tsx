"use client";

import { useEffect, useRef, useState } from "react";
import { ResumeSheet } from "@/shared/ui/resume-sheet";
import { useDocumentRefresh } from "@/shared/ui/use-document-refresh";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";

type TextResult = { tag: string; text: string | null };

type ExportChange = (ready: boolean, onPrint?: () => void) => void;
type ViewerProps = {
  tag: string;
  ext: string;
  edited?: boolean;
  revision?: number;
  onRefreshed?: (meta: ResumeMeta) => void;
  onExportChange?: ExportChange;
};
type ResumeResult = { meta: ResumeMeta; text: string | null };

function ResumePdf({ file, onExportChange }: { file: string; onExportChange?: ExportChange }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded || !onExportChange) return;
    onExportChange(true, () => {
      try {
        const viewer = frame.current?.contentWindow;
        if (typeof viewer?.print === "function") {
          viewer.focus();
          viewer.print();
          return;
        }
      } catch {
        // A browser PDF viewer can restrict iframe access even on the same origin.
      }
      window.open(file, "_blank", "noopener");
    });
    return () => onExportChange(false);
  }, [file, loaded, onExportChange]);

  return <iframe ref={frame} title="Resume viewer" src={`${file}#toolbar=0&navpanes=0&view=FitH`}
    className="resume-frame" onLoad={() => setLoaded(true)} />;
}

// An edited resume has text that differs from its imported file, so the text is shown instead of the file.
export function ResumeViewer({ tag, ext, edited = false, revision = 0, onRefreshed, onExportChange }: ViewerProps) {
  const [result, setResult] = useState<(TextResult & { edited?: boolean }) | null>(null);
  const current = result?.tag === tag ? result : null;
  const endpoint = `/api/resumes/${encodeURIComponent(tag)}`;
  const showPdf = ext === "pdf" && !edited && !current?.edited;
  const { remember } = useDocumentRefresh<ResumeResult>({
    endpoint, ready: showPdf || current !== null,
    apply: (body) => {
      setResult({ tag, text: body.text, edited: body.meta?.edited });
      if (body.meta) onRefreshed?.(body.meta);
      return true;
    },
  });

  useEffect(() => {
    if (ext === "pdf" && !edited) return;
    let cancelled = false;
    fetch(endpoint)
      .then(async (res) => {
        const text = res.ok ? ((await res.json()) as ResumeResult).text : null;
        if (cancelled) return;
        setResult({ tag, text });
        if (res.ok) remember(res);
      })
      .catch(() => {
        if (!cancelled) setResult({ tag, text: null });
      });
    return () => {
      cancelled = true;
    };
  }, [tag, endpoint, ext, edited, revision, remember]);

  const textReady = !showPdf && current?.text != null;
  useEffect(() => {
    if (!textReady || !onExportChange) return;
    onExportChange(true);
    return () => onExportChange(false);
  }, [onExportChange, textReady]);

  if (showPdf) {
    return <ResumePdf key={tag} file={`${endpoint}/file`} onExportChange={onExportChange} />;
  }
  if (current === null) {
    return (
      <div className="resume-viewer">
        <p className="loading-row">Loading…</p>
      </div>
    );
  }
  if (current.text === null) {
    return <div role="alert" className="alert alert-error">The resume could not be opened.</div>;
  }
  return (
    <div className="resume-viewer">
      <ResumeSheet text={current.text} />
    </div>
  );
}
