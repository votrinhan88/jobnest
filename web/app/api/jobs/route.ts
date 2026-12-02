import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import type { NextRequest } from "next/server";
import { readJobs } from "@/server/csv";
import { addManualJob } from "@/server/manual-job";
import { normalizeJob } from "@/server/normalize-job";
import { isStatus } from "@/shared/lib/status";
import { recordStatusChange } from "@/server/status-log";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const jobs = await readJobs(jobsCsvPath(profile));
  return Response.json(
    jobs
      .filter((job) => !(job.duplicate_of ?? "").trim())
      .map((job) => Object.fromEntries(Object.entries(job).filter(([key]) => key !== "description")))
  );
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: NextRequest) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  const title = text(body?.title);
  const company = text(body?.company);
  const jobUrl = text(body?.job_url);
  const status = body?.status ?? "";
  if (!title || !company) {
    return Response.json({ error: "Title and company are required" }, { status: 422 });
  }
  if (!isStatus(status)) {
    return Response.json({ error: "Invalid status" }, { status: 422 });
  }
  if (jobUrl && !/^https?:\/\//i.test(jobUrl)) {
    return Response.json({ error: "The link must start with http:// or https://" }, { status: 422 });
  }
  const job = await addManualJob(jobsCsvPath(profile), {
    title,
    company,
    location: text(body?.location),
    job_url: jobUrl,
    description: text(body?.description),
    status,
  });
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
  return Response.json(saved, { status: 201 });
}
