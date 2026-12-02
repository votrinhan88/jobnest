"use client";

import { type ReactNode, useRef } from "react";
import { useDialogFocus } from "@/shared/ui/use-dialog-focus";

export function DocumentPage({ title, editing, children }: {
  title: string;
  editing?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={editing ? "page-content page-content--full page-content--editing" : "page-content page-content--large"}>
      {!editing && <header className="page-header"><h1 className="page-title">{title}</h1></header>}
      {children}
    </div>
  );
}

export function DocumentWorkspace({ editing, library, children }: {
  editing?: boolean;
  library?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={editing ? "resume-workspace resume-workspace--editing" : "resume-workspace"}>
      {!editing && <div className="resume-main resume-library">{library}</div>}
      <section className="resume-preview">{children}</section>
    </div>
  );
}

export function NoDocumentProfile() {
  return (
    <div className="empty-card">
      <p className="empty-card-text">No active profile.</p>
      <a href="/profile" className="btn btn-primary">Create a profile</a>
    </div>
  );
}

export function DocumentLoadStatus({ loading, error }: { loading?: boolean; error?: string }) {
  if (error) return <div role="alert" className="alert alert-error">{error}</div>;
  if (loading) return <p className="loading-row">Loading…</p>;
  return null;
}

function DocumentCreateDrawer({ title, onCancel, children }: {
  title: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef, onCancel);

  return (
    <>
      <div className="drawer-backdrop" onClick={onCancel} aria-hidden="true" />
      <div ref={dialogRef} tabIndex={-1} className="drawer resume-new-dialog" role="dialog" aria-modal="true" aria-label={title}>
        {children}
      </div>
    </>
  );
}

export function DocumentLibrary<Item>({
  items, filter, creating, onCreate, onCancel, createTitle, loadError, renderCreate, renderItems, children,
}: {
  items: Item[] | null;
  filter: { query: string; filtered: Item[]; changeQuery: (value: string) => void };
  creating: boolean;
  onCreate: () => void;
  onCancel: () => void;
  createTitle: string;
  loadError?: string;
  renderCreate: (onCancel: (() => void) | null) => ReactNode;
  renderItems: (items: Item[]) => ReactNode;
  children?: ReactNode;
}) {
  const hasItems = Boolean(items?.length);
  return (
    <>
      {hasItems && (
        <div className="resume-actions">
          <button type="button" className="btn btn-primary" onClick={onCreate}>Create</button>
          <input type="search" className="input" aria-label="Filter" placeholder="Filter" value={filter.query}
            onChange={(event) => filter.changeQuery(event.target.value)} />
        </div>
      )}
      {items?.length === 0 && renderCreate(null)}
      {creating && hasItems && (
        <DocumentCreateDrawer title={createTitle} onCancel={onCancel}>{renderCreate(onCancel)}</DocumentCreateDrawer>
      )}
      <DocumentLoadStatus loading={items === null} error={loadError} />
      {filter.filtered.length > 0 && <div className="document-library-list">{renderItems(filter.filtered)}</div>}
      {hasItems && filter.filtered.length === 0 && <p className="loading-row">No matches.</p>}
      {children}
    </>
  );
}

export function DocumentField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="form-field"><span className="form-label">{label}</span>{children}</label>;
}

export function DocumentCreateActions({ disabled, onCancel }: { disabled: boolean; onCancel: (() => void) | null }) {
  return (
    <div className="resume-actions">
      <button type="submit" className="btn btn-primary" disabled={disabled}>Create</button>
      {onCancel && <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>}
    </div>
  );
}
