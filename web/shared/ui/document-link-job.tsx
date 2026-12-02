"use client";

import { useEffect, useState } from "react";
import type { Job } from "@/shared/types/csv";
import { DocumentLoadStatus } from "@/shared/ui/document-workspace";
import { useDismiss } from "@/shared/ui/use-dismiss";

type JobOption = Pick<Job, "job_id" | "title" | "company">;

export function DocumentLinkJob({ currentJob, onLink, onClose }: {
  currentJob?: string;
  onLink: (jobId: string | null) => Promise<string | null>;
  onClose: () => void;
}) {
  const [jobs, setJobs] = useState<JobOption[] | null>(null);
  const [selected, setSelected] = useState(currentJob ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/jobs", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const options = await response.json() as JobOption[];
        if (!controller.signal.aborted) setJobs(options.filter((job) => job.job_id));
      })
      .catch(() => { if (!controller.signal.aborted) setError("The jobs could not be loaded."); });
    return () => controller.abort();
  }, []);

  function cancel() {
    if (!pending) onClose();
  }

  useDismiss(true, ".resume-popover", cancel);
  const ready = jobs !== null && !pending && selected !== (currentJob ?? "");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
      const failure = await onLink(selected || null);
      if (failure) setError(failure);
      else onClose();
    } catch {
      setError("The job link could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="resume-popover" onSubmit={submit}>
      <select aria-label="Job" className="input" disabled={!jobs || pending} value={selected}
        onChange={(event) => setSelected(event.target.value)}>
        <option value="">None</option>
        {currentJob && !jobs?.some((job) => job.job_id === currentJob) && <option value={currentJob}>{currentJob}</option>}
        {jobs?.map((job) => (
          <option key={job.job_id} value={job.job_id}>{[job.company, job.title].filter(Boolean).join(" · ") || job.job_id}</option>
        ))}
      </select>
      <button type="submit" className="btn btn-primary" disabled={!ready}>{selected ? "Link" : "Unlink"}</button>
      <button type="button" className="btn btn-secondary" disabled={pending} onClick={cancel}>Cancel</button>
      <DocumentLoadStatus loading={!jobs && !error} error={error ?? undefined} />
    </form>
  );
}
