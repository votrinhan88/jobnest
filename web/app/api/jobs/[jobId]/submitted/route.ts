import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs } from "@/server/csv";
import { attachResume, readSubmittedResumeState } from "@/server/job-documents";
import { isValidTag } from "@/shared/lib/tag";

type Context = { params: Promise<{ jobId: string }> };

const NO_JOB = { error: "Job not found" };
const NO_RESUME = { error: "Resume not found" };

async function jobExists(profile: string, jobId: string): Promise<boolean> {
  return (await readJobs(jobsCsvPath(profile))).some((row) => row.job_id === jobId);
}

export async function GET(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { jobId } = await params;
  if (!(await jobExists(profile, jobId))) {
    return Response.json(NO_JOB, { status: 404 });
  }

  return Response.json(await readSubmittedResumeState(profile, jobId));
}

export async function PUT(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (typeof body !== "object" || body === null || !("tag" in body)) {
    return Response.json({ error: "Send a tag, or null to clear." }, { status: 400 });
  }
  const tag = body.tag;
  if (tag !== null && (typeof tag !== "string" || !isValidTag(tag))) {
    return Response.json({ error: "Pick a valid resume tag." }, { status: 400 });
  }

  const { jobId } = await params;
  if (!(await jobExists(profile, jobId))) {
    return Response.json(NO_JOB, { status: 404 });
  }

  const result = await attachResume(profile, jobId, tag);
  if (result.ok) return Response.json(result.state);
  return result.reason === "exists"
    ? Response.json({ error: "A resume with this tag already exists.", reason: "exists" }, { status: 409 })
    : Response.json(NO_RESUME, { status: 404 });
}
