import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs } from "@/server/csv";
import { listResumes, lockResumeUnlocked } from "@/server/resumes/library";
import { withResumeMutation } from "@/server/resumes/mutation-lock";
import { isValidTag } from "@/shared/lib/tag";
import { matchesSubmittedCopy, readSubmitted, submittedLiveResume, writeSubmitted, writeSubmittedUnlocked } from "@/server/submitted";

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

  const submitted = await readSubmitted(profile, jobId);
  if (!submitted) {
    return Response.json({ submitted: null, changed: false });
  }

  const resumes = await listResumes(profile);
  const frozen = resumes.find((meta) => matchesSubmittedCopy(submitted, meta));
  if (!frozen) return Response.json({ submitted, changed: true, available: false });
  const live = submittedLiveResume(resumes, frozen);
  const changed = !live || live.textHash !== submitted.textHash;
  return Response.json({ submitted, changed, available: true, resumeTag: live?.tag ?? frozen.tag });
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

  if (tag === null) {
    await writeSubmitted(profile, jobId, null);
    return Response.json({ submitted: null, changed: false });
  }

  return withResumeMutation(profile, async () => {
    const locked = await lockResumeUnlocked(profile, tag);
    if (!locked.ok) {
      return locked.reason === "exists"
        ? Response.json({ error: "A resume with this tag already exists.", reason: "exists" }, { status: 409 })
        : Response.json(NO_RESUME, { status: 404 });
    }
    const resumes = await listResumes(profile);
    const meta = resumes.find((item) => item.tag === locked.tag);
    if (!meta) return Response.json(NO_RESUME, { status: 404 });

    const submitted = await writeSubmittedUnlocked(profile, jobId, {
      tag: locked.tag,
      version: meta.version,
      textHash: meta.textHash,
      snapshotId: meta.snapshotId,
    });
    const resumeTag = submittedLiveResume(resumes, meta)?.tag ?? meta.tag;
    return Response.json({ submitted, changed: false, available: true, resumeTag });
  });
}
