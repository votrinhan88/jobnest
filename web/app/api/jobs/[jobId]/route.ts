import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs } from "@/server/csv";
import { updateJobStatus } from "@/server/job-status";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { jobId } = await params;
  const job = (await readJobs(jobsCsvPath(profile))).find((row) => row.job_id === jobId);
  if (!job) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }
  return Response.json({ ...job, description: job.description ?? "" });
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ jobId: string }> }
) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { jobId } = await params;
  const body = await request.json().catch(() => null);
  const status = body?.status;
  const statusUpdatedAt =
    body && "status_updated_at" in body ? body.status_updated_at : undefined;

  const result = await updateJobStatus(profile, jobId, status, statusUpdatedAt);
  if (!result.ok) {
    if (result.reason === "invalid_status") {
      return Response.json({ error: "Invalid status" }, { status: 422 });
    }
    if (result.reason === "invalid_timestamp") {
      return Response.json(
        { error: "status_updated_at must be an ISO 8601 date and time, or empty" },
        { status: 422 }
      );
    }
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  return Response.json(result.job);
}
