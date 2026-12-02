import "server-only";
import { readJobs } from "@/server/csv";
import { listResumes, readResumeText } from "@/server/resumes/library";
import { visibleResumes } from "@/shared/lib/resumes/snapshots";
import { rankTags } from "@/shared/lib/resumes/matching";

import { jobsCsvPath } from "@/server/profile-paths";

export async function getResumeFit(profile: string, jobId: string) {
  const job = (await readJobs(jobsCsvPath(profile))).find((row) => row.job_id === jobId);
  if (!job) {
    return null;
  }

  const description = job.description ?? "";
  if (description.trim() === "") {
    return { hasDescription: false, ranking: [] };
  }

  const tagTexts = [];
  for (const { tag } of visibleResumes(await listResumes(profile))) {
    const text = await readResumeText(profile, tag);
    if (text !== null) tagTexts.push({ tag, text });
  }
  return { hasDescription: true, ranking: rankTags(description, tagTexts) };
}
