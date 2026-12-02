import type { Job, JobStatus } from "@/shared/types/csv";
import { STATUSES } from "@/shared/lib/status";

export const COLUMNS = STATUSES.filter((s) => s !== "");

export type ChangeStatus = (job: Job, next: JobStatus) => void;
export type OpenJob = (job: Job, opener: HTMLElement) => void;
