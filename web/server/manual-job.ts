import "server-only";
import { createHash } from "crypto";
import fs from "fs/promises";
import path from "path";
import { readJobs, withCsvLock, writeJobs, type Job, type JobStatus } from "./csv";

const SEGMENT_MAX = 20;

export interface ManualJobInput {
  title: string;
  company: string;
  location: string;
  job_url: string;
  description: string;
  status: JobStatus;
}

function slug(text: string): string {
  return text.toLowerCase().trim().slice(0, SEGMENT_MAX).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// The time is part of the seed so that two entries with the same title and company stay distinct.
export function manualJobId(title: string, company: string, nowIso: string): string {
  const hash = createHash("md5").update(`manual|${company}|${title}|${nowIso}`).digest("hex").slice(0, 8);
  return `${slug(company)}-${slug(title)}-${hash}`;
}

function stableJobId(job: Pick<ManualJobInput, "company" | "title" | "job_url">): string {
  const prefix = `${slug(job.company)}-${slug(job.title)}`;
  if (!job.job_url) return prefix;
  const hash = createHash("md5").update(job.job_url).digest("hex").slice(0, 8);
  return `${prefix}-${hash}`;
}

export async function addManualJob(csvPath: string, input: ManualJobInput): Promise<Job> {
  return (await saveManualJob(csvPath, input, false)).job;
}

// The lifecycle times stay empty. A value in last_seen_at would move the latest crawl time and
// hide the New mark from every scraped row.
export async function saveManualJob(csvPath: string, input: ManualJobInput, reuseExisting: boolean) {
  const now = new Date().toISOString();
  const job = {
    job_id: reuseExisting ? stableJobId(input) : manualJobId(input.title, input.company, now),
    site: "manual",
    title: input.title,
    company: input.company,
    location: input.location,
    job_url: input.job_url,
    description: input.description,
    date_posted: now.slice(0, 10),
    status: input.status,
    status_updated_at: input.status ? now : "",
  } as unknown as Job;
  await fs.mkdir(path.dirname(csvPath), { recursive: true });
  return withCsvLock(csvPath, async () => {
    const jobs = await readJobs(csvPath);
    const existing = reuseExisting && (
      jobs.find((row) => row.job_id === job.job_id) ??
      jobs.find((row) => row.site === "manual" && stableJobId(row) === job.job_id)
    );
    if (existing) return { job: existing, existing: true };
    await writeJobs(csvPath, [...jobs, job]);
    return { job, existing: false };
  });
}
