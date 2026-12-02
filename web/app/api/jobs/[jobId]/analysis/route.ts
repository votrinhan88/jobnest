import type { NextRequest } from "next/server";
import { getActiveProfile, jobsCsvPath } from "@/server/profile";
import { readJobs, type Job } from "@/server/csv";
import { hashText } from "@/server/hash";
import { readResumeText, type ResumeMeta } from "@/server/resumes/library";
import { withResumeMutation } from "@/server/resumes/mutation-lock";
import { readMeta } from "@/server/resumes/meta-store";
import { resumeIdentity } from "@/shared/lib/resumes/snapshots";
import { isValidTag } from "@/shared/lib/tag";
import {
  analysisAvailable,
  buildMessages,
  localModelConfig,
  resolveModel,
  runAnalysis,
} from "@/server/analysis";
import { readAnalysis, writeAnalysisUnlocked, type SavedAnalysis } from "@/server/analysis-store";

type Context = { params: Promise<{ jobId: string }> };

const BAD_TAG = { error: "Pick a valid resume tag." };
const BAD_JOB_ID = { error: "Invalid job id" };
const NO_JOB = { error: "Job not found" };
const NO_RESUME = { error: "Resume not found" };
const VALID_JOB_ID = /^[a-zA-Z0-9_-]{1,120}$/;

async function findJob(profile: string, jobId: string): Promise<Job | undefined> {
  return (await readJobs(jobsCsvPath(profile))).find((row) => row.job_id === jobId);
}

async function findResume(
  profile: string,
  tag: string
): Promise<{ meta: ResumeMeta; text: string } | null> {
  const meta = await readMeta(profile, tag);
  if (!meta) return null;
  const text = await readResumeText(profile, tag);
  return text === null ? null : { meta, text };
}

export async function GET(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const tag = new URL(request.url).searchParams.get("tag");
  if (tag === null || !isValidTag(tag)) {
    return Response.json(BAD_TAG, { status: 400 });
  }

  const { jobId } = await params;
  if (!VALID_JOB_ID.test(jobId)) return Response.json(BAD_JOB_ID, { status: 400 });
  const job = await findJob(profile, jobId);
  if (!job) return Response.json(NO_JOB, { status: 404 });

  const resume = await findResume(profile, tag);
  if (!resume) return Response.json(NO_RESUME, { status: 404 });

  const description = job.description ?? "";
  const saved = await readAnalysis(profile, jobId, tag);
  const stale =
    saved !== null &&
    (saved.resume_hash !== resume.meta.textHash || saved.job_hash !== hashText(description));

  return Response.json({
    available: analysisAvailable(),
    sendChars: buildMessages(
      { title: job.title, company: job.company, description },
      resume.text
    ).user.length,
    saved,
    stale,
  });
}

export async function POST(request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const tag = body?.tag;
  if (typeof tag !== "string" || !isValidTag(tag)) {
    return Response.json(BAD_TAG, { status: 400 });
  }

  const { jobId } = await params;
  if (!VALID_JOB_ID.test(jobId)) return Response.json(BAD_JOB_ID, { status: 400 });
  const job = await findJob(profile, jobId);
  if (!job) return Response.json(NO_JOB, { status: 404 });

  const resume = await withResumeMutation(profile, () => findResume(profile, tag));
  if (!resume) return Response.json(NO_RESUME, { status: 404 });

  const description = job.description ?? "";
  if (description.trim() === "") {
    return Response.json({ error: "This job has no description." }, { status: 422 });
  }

  const local = localModelConfig();
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? "";
  if (!local && !apiKey) {
    return Response.json(
      { error: "Set ANTHROPIC_API_KEY or LLM_BASE_URL to use gap analysis." },
      { status: 503 }
    );
  }

  const model = resolveModel();
  const result = await runAnalysis({
    job: { title: job.title, company: job.company, description },
    resumeText: resume.text,
    apiKey: local ? local.apiKey : apiKey,
    model,
    baseUrl: local?.baseUrl,
  });
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: 502 });
  }

  const saved: SavedAnalysis = {
    model,
    created_at: new Date().toISOString(),
    tag,
    resume_version: resume.meta.version,
    resume_hash: resume.meta.textHash,
    job_hash: hashText(description),
    analysis: result.analysis,
  };
  return withResumeMutation(profile, async () => {
    const current = await readMeta(profile, tag);
    if (!current) return Response.json(NO_RESUME, { status: 404 });
    if (resumeIdentity(current) !== resumeIdentity(resume.meta) || current.textHash !== saved.resume_hash) {
      return Response.json({ error: "The resume changed. Run the analysis again." }, { status: 409 });
    }
    await writeAnalysisUnlocked(profile, jobId, tag, saved);
    return Response.json(saved);
  });
}
