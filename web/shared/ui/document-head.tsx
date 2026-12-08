"use client";

import { type FormEvent, type ReactNode, useState } from "react";
import { ArrowLeft, LockKeyhole, LockKeyholeOpen } from "lucide-react";
import { useDismiss } from "@/shared/ui/use-dismiss";

export function DocumentHead({ editing, onBack, title, status, saveStatus, job, actions, titleError, children }: {
  editing: boolean;
  onBack?: () => void;
  title: ReactNode;
  status: ReactNode;
  saveStatus?: string;
  job?: ReactNode;
  actions: ReactNode;
  titleError?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={editing ? "resume-detail-head resume-detail-head--editing" : "resume-detail-head"}>
      {editing && (
        <button type="button" className="btn btn-secondary resume-back" aria-label="Back" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
      )}
      <div className="resume-item-info">
        <div className={editing ? "resume-title-line" : "resume-title-line resume-title-line--status"}>
          {title}
          {status}
          {saveStatus !== undefined && <DocumentSaveStatus status={saveStatus} />}
          {editing && job}
        </div>
        {!editing && job}
        {titleError}
      </div>
      <div className="resume-actions">{actions}</div>
      {children}
    </div>
  );
}

export function DocumentLinkedJob({ jobId, company, title, count }: {
  jobId: string;
  company?: string;
  title?: string;
  count?: number;
}) {
  const base = [company, title].filter(Boolean).join(" · ") || "Linked job";
  const label = count && count > 1 ? `${base} (+${count - 1})` : base;
  return (
    <a className="document-job-link" href={`/jobs/${encodeURIComponent(jobId)}/review`} title={label}>
      {label}
    </a>
  );
}

export function DocumentSaveStatus({ status }: { status: string }) {
  return <span role="status" aria-live="polite" className="resume-version resume-save-status" title={status}>{status}</span>;
}

export function DocumentVersions({ value, options, onChange, disabled }: {
  value: string;
  options: { value: string; version: number }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <select className="input input--sm resume-version-select" aria-label="Version" value={value} disabled={disabled}
      onChange={(event) => onChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{`v${option.version}`}</option>)}
    </select>
  );
}

export function DocumentLock({ locked, onClick, disabled }: {
  locked: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="btn btn-secondary lock-button" data-state={locked ? "locked" : "unlocked"}
      aria-label={locked ? "Unlock" : "Lock"} disabled={disabled} onClick={onClick}>
      {locked
        ? <LockKeyhole key="locked" className="lock-button__icon" size={16} aria-hidden="true" />
        : <LockKeyholeOpen key="unlocked" className="lock-button__icon" size={16} aria-hidden="true" />}
    </button>
  );
}

export function DocumentMenu({ tag, open, onOpenChange, hidden, badge, save, lock, link, deletion, children }: {
  tag: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hidden?: boolean;
  badge?: boolean;
  save?: { action: () => void; enabled?: boolean };
  lock?: { action: () => void; locked: boolean; disabled?: boolean };
  link?: { action: () => void; disabled?: boolean };
  deletion: { action: () => void; disabled?: boolean };
  children?: ReactNode;
}) {
  useDismiss(open, "[data-resume-menu]", () => onOpenChange(false));

  function run(action: () => void) {
    onOpenChange(false);
    action();
  }

  return (
    <div className="resume-menu" data-resume-menu hidden={hidden}>
      <button type="button" className="btn btn-secondary resume-menu-button" aria-label="More actions"
        aria-haspopup="menu" aria-expanded={open} data-badge={badge ? "true" : undefined}
        onClick={() => onOpenChange(!open)}>
        {"⋯"}
      </button>
      {open && (
        <div role="menu" aria-label={`Actions for ${tag}`} className="resume-menu-list">
          {save && <DocumentMenuItem disabled={!save.enabled} onClick={() => run(save.action)}>Save (Ctrl+S)</DocumentMenuItem>}
          {lock && <DocumentMenuItem disabled={lock.disabled} onClick={() => run(lock.action)}>{lock.locked ? "Unlock" : "Lock"}</DocumentMenuItem>}
          {children}
          {link && <DocumentMenuItem disabled={link.disabled} onClick={() => run(link.action)}>Link job</DocumentMenuItem>}
          <DocumentMenuItem danger disabled={deletion.disabled} onClick={() => run(deletion.action)}>Delete</DocumentMenuItem>
        </div>
      )}
    </div>
  );
}

export function DocumentMenuItem({ children, onClick, disabled, danger }: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button type="button" role="menuitem" className={danger ? "resume-menu-item resume-menu-item--danger" : "resume-menu-item"}
      disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

export function useDocumentRename(tag: string, rename: (value: string) => Promise<string | null>) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(tag);
  const [renameError, setRenameError] = useState<string | null>(null);

  function startRename() {
    setRenaming(true);
    setRenameValue(tag);
    setRenameError(null);
  }

  function cancelRename() {
    setRenaming(false);
    setRenameError(null);
  }

  async function saveRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRenameError(null);
    if (renameValue === tag) {
      setRenaming(false);
      return;
    }
    const error = await rename(renameValue);
    if (error) setRenameError(error);
    else setRenaming(false);
  }

  return { renaming, setRenaming, renameValue, setRenameValue, renameError, startRename, cancelRename, saveRename };
}

export function DocumentTitle({ tag, readOnly, disabled, rename, onRename }: {
  tag: string;
  readOnly?: boolean;
  disabled?: boolean;
  rename: ReturnType<typeof useDocumentRename>;
  onRename: () => void;
}) {
  if (readOnly) return <h2 className="section-title">{tag}</h2>;
  if (rename.renaming) {
    return (
      <form className="resume-rename" onSubmit={rename.saveRename}>
        <span className="resume-rename-sizer" data-value={rename.renameValue}>
          <input autoFocus className="input input--sm" aria-label={`New tag for ${tag}`}
            value={rename.renameValue} onChange={(event) => rename.setRenameValue(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") rename.cancelRename(); }}
            onBlur={rename.cancelRename}
            onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)} />
        </span>
      </form>
    );
  }
  return (
    <h2 className="section-title">
      <button type="button" className="resume-title-button" title="Rename" disabled={disabled} onClick={onRename}
        onKeyDown={(event) => { if (event.key === "F2") onRename(); }}>
        {tag}
      </button>
    </h2>
  );
}

export function DocumentRenameError({ rename }: { rename: ReturnType<typeof useDocumentRename> }) {
  return rename.renaming && rename.renameError
    ? <span role="alert" className="hint resume-rename-error">{rename.renameError}</span>
    : null;
}

export function DocumentDeleteConfirm({ tag, pending, onConfirm, onCancel, force, children }: {
  tag: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  force?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="resume-popover">
      <div className="resume-actions">
        <span className="resume-item-tag">{`Delete ${tag}?`}</span>
        <button type="button" className="btn btn-danger" disabled={pending} onClick={onConfirm}>{force ? "Delete anyway" : "Yes"}</button>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
      {children}
    </div>
  );
}

export function DocumentStartVersion({ version, onStart, onCancel }: {
  version: number;
  onStart: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <div className="drawer-backdrop" onClick={onCancel} aria-hidden="true" />
      <div className="drawer resume-confirm" role="dialog" aria-modal="true" aria-label={`Start version ${version}`}
        onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}>
        <h3 className="resume-confirm-title">{`Start version ${version}?`}</h3>
        <div className="resume-actions">
          <button autoFocus type="button" className="btn btn-primary" onClick={onStart}>{`Start version ${version}`}</button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </>
  );
}
