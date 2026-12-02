import "server-only";
import { updateJob } from "./csv";
import { jobsCsvPath } from "./profile-paths";
import { recordStatusChange } from "./status-log";
import { isStatus } from "@/shared/lib/status";
import type { Job } from "@/shared/types/csv";

const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export type UpdateJobStatusResult =
  | { ok: true; job: Job }
  | { ok: false; reason: "invalid_status" | "invalid_timestamp" | "not_found" };

export function isIsoTimestamp(value: string): boolean {
  if (!ISO_8601.test(value)) return false;
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    !Number.isNaN(Date.parse(value)) &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

export async function updateJobStatus(
  profile: string,
  jobId: string,
  status: unknown,
  statusUpdatedAt?: unknown
): Promise<UpdateJobStatusResult> {
  if (!isStatus(status)) {
    return { ok: false, reason: "invalid_status" };
  }

  let resolvedTimestamp: string;
  if (statusUpdatedAt !== undefined) {
    // An empty value is allowed so that undo can return a job to "new" with no timestamp.
    if (typeof statusUpdatedAt !== "string" || (statusUpdatedAt !== "" && !isIsoTimestamp(statusUpdatedAt))) {
      return { ok: false, reason: "invalid_timestamp" };
    }
    resolvedTimestamp = statusUpdatedAt;
  } else {
    resolvedTimestamp = new Date().toISOString();
  }

  const result = await updateJob(jobsCsvPath(profile), jobId, {
    status,
    status_updated_at: resolvedTimestamp,
  });

  if (!result) {
    return { ok: false, reason: "not_found" };
  }

  await recordStatusChange(profile, {
    job_id: jobId,
    from: result.before.status ?? "",
    to: status,
    // The log needs a point in time even when undo clears the stored timestamp.
    at: resolvedTimestamp || new Date().toISOString(),
  });

  return { ok: true, job: result.after };
}
