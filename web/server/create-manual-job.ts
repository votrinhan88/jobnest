import "server-only";
import { jobsCsvPath } from "@/server/profile-paths";
import { readJobs } from "@/server/csv";
import { saveManualJob } from "@/server/manual-job";
import { normalizeJob } from "@/server/normalize-job";
import { isStatus } from "@/shared/lib/status";
import { recordStatusChange } from "@/server/status-log";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function createManualJob(profile: string, body: Record<string, unknown> | null, reuseExisting = false) {
  const title = text(body?.title);
  const company = text(body?.company);
  const jobUrl = text(body?.job_url);
  const status = body?.status ?? "";
  if (!title || !company) {
    return { ok: false as const, error: "Title and company are required" };
  }
  if (!isStatus(status)) {
    return { ok: false as const, error: "Invalid status" };
  }
  if (jobUrl && !/^https?:\/\//i.test(jobUrl)) {
    return { ok: false as const, error: "The link must start with http:// or https://" };
  }
  const { job, existing } = await saveManualJob(jobsCsvPath(profile), {
    title,
    company,
    location: text(body?.location),
    job_url: jobUrl,
    description: text(body?.description),
    status,
  }, reuseExisting);
  if (existing) return { ok: true as const, job, existing };
  let saved = job;
  if (job.location) {
    const csv = jobsCsvPath(profile);
    if (await normalizeJob(csv, job.job_id)) {
      saved = (await readJobs(csv)).find((row) => row.job_id === job.job_id) ?? job;
    }
  }
  if (status) {
    await recordStatusChange(profile, { job_id: job.job_id, from: "", to: status, at: job.status_updated_at });
  }
  return { ok: true as const, job: saved, existing };
}
