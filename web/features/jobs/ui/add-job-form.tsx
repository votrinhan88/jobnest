"use client";

import { useRef, useState } from "react";
import type { Job, JobStatus } from "@/shared/types/csv";
import { STATUSES, statusLabel } from "@/shared/lib/status";
import { useDialogFocus } from "@/shared/ui/use-dialog-focus";

const CHOICES = STATUSES.filter((status) => status !== "skipped");

export function AddJobForm({ onAdded, onCancel }: { onAdded: (job: Job) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [location, setLocation] = useState("");
  const [link, setLink] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<JobStatus>("applied");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLFormElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useDialogFocus(dialogRef, onCancel, titleRef);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, company, location, job_url: link, description, status }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
      setError(data?.error ?? "The job could not be added.");
      return;
    }
    onAdded((await res.json()) as Job);
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onCancel} aria-hidden="true" />
      <form
        ref={dialogRef}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-job-title"
        onSubmit={submit}
      >
        <div className="drawer-header">
          <h2 id="add-job-title" className="drawer-title" style={{ flex: 1 }}>
            Add job
          </h2>
          <button type="button" className="icon-btn drawer-close" onClick={onCancel} aria-label="Close add job">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="drawer-body">
          <label className="form-field">
            <span className="form-label">Title</span>
            <input ref={titleRef} className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
          </label>
          <label className="form-field">
            <span className="form-label">Company</span>
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} required />
          </label>
          <label className="form-field">
            <span className="form-label">Location</span>
            <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-label">Link</span>
            <input className="input" type="url" value={link} onChange={(e) => setLink(e.target.value)} />
          </label>
          <label className="form-field">
            <span className="form-label">Status</span>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as JobStatus)}>
              {CHOICES.map((value) => (
                <option key={value || "none"} value={value}>
                  {statusLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span className="form-label">Description</span>
            <textarea
              className="input input--textarea"
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          {error && <div role="alert" className="alert alert-error">{error}</div>}
          <div className="add-job-actions">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              Save job
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
