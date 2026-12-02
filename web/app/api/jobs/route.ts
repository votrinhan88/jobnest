import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import type { NextRequest } from "next/server";
import { readJobs } from "@/server/csv";
import { createManualJob } from "@/server/create-manual-job";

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

export async function POST(request: NextRequest) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  const result = await createManualJob(profile, body);
  return result.ok
    ? Response.json(result.job, { status: 201 })
    : Response.json({ error: result.error }, { status: 422 });
}
