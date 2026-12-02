export type ScrapeStatusValue = "idle" | "running" | "done" | "error" | "cancelled";

export interface SourceRunStatus {
  site: string;
  attempts: number;
  succeeded: number;
  failed: number;
  skipped: number;
  jobs: number;
  duration_ms: number;
  error: string | null;
}

export interface ScrapeStatus {
  status: ScrapeStatusValue;
  started_at: string | null;
  finished_at: string | null;
  new_jobs: number | null;
  total_jobs: number | null;
  error: string | null;
  pid: number | null;
  source_runs: SourceRunStatus[];
  sources?: string[];
}
