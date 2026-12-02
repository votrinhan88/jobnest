import { attachCoverLetter, readSubmittedCoverLetterState } from "@/server/job-documents";
import { readJobs } from "@/server/csv";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { isValidTag } from "@/shared/lib/tag";

type Context = { params: Promise<{ jobId: string }> };

async function withJob({ params }: Context, action: (profile: string, jobId: string) => Promise<Response>) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { jobId } = await params;
  if (!(await readJobs(jobsCsvPath(profile))).some((row) => row.job_id === jobId)) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }
  return action(profile, jobId);
}

export async function GET(_request: Request, context: Context) {
  return withJob(context, async (profile, jobId) =>
    Response.json(await readSubmittedCoverLetterState(profile, jobId)));
}

export async function PUT(request: Request, context: Context) {
  return withJob(context, async (profile, jobId) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.tag !== "string" || !isValidTag(body.tag)) {
      return Response.json({ reason: "invalid_tag" }, { status: 400 });
    }
    const result = await attachCoverLetter(profile, jobId, body.tag);
    if (!result.ok) return Response.json(result, { status: result.reason === "invalid_tag" ? 400 : 404 });
    return Response.json(result.state);
  });
}

export async function DELETE(_request: Request, context: Context) {
  return withJob(context, async (profile, jobId) => {
    const result = await attachCoverLetter(profile, jobId, null);
    return Response.json(result.ok ? result.state : result);
  });
}

