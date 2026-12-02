import type { JobStatus } from "@/shared/types/csv";

export interface StatusLogEntry {
  job_id: string;
  from: JobStatus;
  to: JobStatus;
  at: string;
}
