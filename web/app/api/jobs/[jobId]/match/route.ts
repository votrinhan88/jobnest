import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs } from "@/server/csv";
import { listResumes, readResumeText } from "@/server/resumes/library";
import { visibleResumes } from "@/shared/lib/resumes/snapshots";
import { rankTags } from "@/features/jobs/lib/matching";

type Context = { params: Promise<{ jobId: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { jobId } = await params;
  const job = (await readJobs(jobsCsvPath(profile))).find((row) => row.job_id === jobId);
  if (!job) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  const description = job.description ?? "";
  if (description.trim() === "") {
    return Response.json({ hasDescription: false, ranking: [] });
  }

  const tagTexts = [];
  for (const { tag } of visibleResumes(await listResumes(profile))) {
    const text = await readResumeText(profile, tag);
    if (text !== null) tagTexts.push({ tag, text });
  }
  return Response.json({ hasDescription: true, ranking: rankTags(description, tagTexts) });
}
