import type { ReactNode } from "react";
import { printDocument } from "@/shared/lib/print-document";
import { DocumentLoadStatus } from "@/shared/ui/document-workspace";

export function DocumentEditorPanes({ label, text, readOnly, onEdit, loadError, onRetry, children }: {
  label: string;
  text: string | null;
  readOnly?: boolean;
  onEdit: (text: string) => void;
  loadError?: string;
  onRetry: () => void;
  children: ReactNode;
}) {
  return (
    <div className="resume-editor-panes">
      {text !== null ? (
        <>
          <textarea aria-label={label} className="input input--textarea resume-editor-input" value={text}
            readOnly={readOnly} onChange={readOnly ? undefined : (event) => onEdit(event.target.value)} spellCheck />
          {children}
        </>
      ) : (
        <>
          <div className="resume-editor-input resume-editor-placeholder">
            <DocumentLoadStatus loading={!loadError} error={loadError} />
            {loadError && <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Retry</button>}
          </div>
          <div className="resume-sheet-frame" aria-hidden="true" />
        </>
      )}
    </div>
  );
}

export function DocumentExport({ onPrint = printDocument, disabled }: {
  onPrint?: () => void;
  disabled?: boolean;
}) {
  return <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={() => onPrint()}>Export</button>;
}

export function DocumentEditorStatus({ error, autosaveUnavailable, onRetry, onReload }: {
  error: string | null;
  autosaveUnavailable: boolean;
  onRetry: () => void;
  onReload?: () => void;
}) {
  if (!error && !autosaveUnavailable && !onReload) return null;
  return (
    <div className="resume-editor-bar" aria-live="polite">
      {onReload ? (
        <>
          <span>Changed elsewhere</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onReload}>Reload</button>
        </>
      ) : error ? <div role="alert" className="resume-editor-error">{error}</div> : (
        <>
          <span className="fit-words">Autosave unavailable</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Retry</button>
        </>
      )}
    </div>
  );
}
