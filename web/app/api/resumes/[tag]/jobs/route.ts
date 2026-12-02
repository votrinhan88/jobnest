import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs } from "@/server/csv";
import { listResumes } from "@/server/resumes/library";
import { matchesSubmittedCopy, readAllSubmitted, submittedLiveResume } from "@/server/submitted";
import { isValidTag } from "@/shared/lib/tag";

type Context = { params: Promise<{ tag: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  if (!isValidTag(tag)) {
    return Response.json({ error: "Pick a valid resume tag." }, { status: 400 });
  }

  const [submitted, jobs, resumes] = await Promise.all([
    readAllSubmitted(profile),
    readJobs(jobsCsvPath(profile)),
    listResumes(profile),
  ]);

  const byTag = new Map(resumes.map((item) => [item.tag, item]));
  const jobsById = new Map(jobs.map((job) => [job.job_id, job]));

  const matched = Object.entries(submitted)
    .filter(([, entry]) => {
      const copy = byTag.get(entry.tag);
      return copy && matchesSubmittedCopy(entry, copy) &&
        (copy.tag === tag || submittedLiveResume(resumes, copy)?.tag === tag);
    })
    .map(([jobId, entry]) => {
      const job = jobsById.get(jobId);
      if (!job) return null;
      return {
        jobId,
        title: job.title,
        company: job.company,
        tag: entry.tag,
        version: entry.version,
        at: entry.at,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.at.localeCompare(a.at) || a.jobId.localeCompare(b.jobId))
    .map(({ jobId, title, company, tag: entryTag, version }) => ({
      jobId,
      title,
      company,
      tag: entryTag,
      version,
    }));

  return Response.json({ jobs: matched });
}
