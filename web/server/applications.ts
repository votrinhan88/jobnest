import "server-only";
import { readJobs } from "@/server/csv";
import { submittedCoverLetterState, submittedResumeState } from "@/server/job-documents";
import { jobsCsvPath } from "@/server/profile-paths";
import { listResumes } from "@/server/resumes/library";
import { readAllSubmitted } from "@/server/submitted";
import { listSubmittedCoverLetters } from "@/server/submitted-cover-letters";
import { isTrackedStatus } from "@/shared/lib/status";
import type { JobStatus } from "@/shared/types/csv";

export async function listApplications(profile: string, status?: JobStatus) {
  const jobs = (await readJobs(jobsCsvPath(profile))).filter((job) =>
    !(job.duplicate_of ?? "").trim() &&
    (status === undefined ? isTrackedStatus(job.status ?? "") : (job.status ?? "") === status));
  if (!jobs.length) return [];

  const [resumes, submitted, submittedCoverLetters] = await Promise.all([
    listResumes(profile), readAllSubmitted(profile), listSubmittedCoverLetters(profile),
  ]);
  return Promise.all(jobs.map(async (job) => {
    const resume = submittedResumeState(
      Object.hasOwn(submitted, job.job_id) ? submitted[job.job_id] : null, resumes);
    const letter = await submittedCoverLetterState(profile,
      Object.hasOwn(submittedCoverLetters, job.job_id) ? submittedCoverLetters[job.job_id] : null);
    return {
      job_id: job.job_id,
      title: job.title,
      company: job.company,
      status: job.status ?? "",
      status_updated_at: job.status_updated_at ?? "",
      resume: resume.submitted && {
        tag: resume.submitted.tag, version: resume.submitted.version, changed: resume.changed,
      },
      cover_letter: letter.submitted && {
        tag: letter.submitted.tag, version: letter.submitted.version, changed: letter.changed,
      },
    };
  }));
}
