import { listApplications } from "@/server/applications";
import { createManualJob } from "@/server/create-manual-job";
import {
  attachBothDocuments, attachCoverLetter, attachResume, readSubmittedCoverLetterState, readSubmittedResumeState,
} from "@/server/job-documents";
import { getResumeFit } from "@/server/resume-fit";
import { isValidTag } from "@/shared/lib/tag";
import { readJobs } from "@/server/csv";
import { updateJobStatus } from "@/server/job-status";
import { jobsCsvPath } from "@/server/profile-paths";
import { readSubmitted } from "@/server/submitted";
import { readSubmittedCoverLetter } from "@/server/submitted-cover-letters";
import { isStatus, STATUSES } from "@/shared/lib/status";
import type { Job } from "@/shared/types/csv";
import { McpToolError, resolveProfile, type McpToolDefinition } from "../context";

const STATUS_ENUM = STATUSES.map((s) => (s === "" ? "untriaged" : s));

const EXACT_FACETS = ["site", "work_mode", "seniority", "employment_type"] as const;
const SUBSTRING_FACETS = ["city", "country"] as const;

function requireJobId(value: string): string {
  if (value.trim() === "") {
    throw new McpToolError("invalid_argument", "job_id must be a non-empty string");
  }
  return value;
}

function compareDescEmptyLast(a: string | undefined, b: string | undefined): number {
  const av = (a ?? "").trim();
  const bv = (b ?? "").trim();
  if (av === bv) return 0;
  if (av === "") return 1;
  if (bv === "") return -1;
  return bv.localeCompare(av);
}

function omitDescription(job: Job): Record<string, string> {
  const copy: Record<string, string> = { ...job };
  delete copy.description;
  return copy;
}

function matchesSearchFilters(
  job: Job,
  args: Record<string, unknown>,
  statusFilter: string | undefined
): boolean {
  const includeArchived = args.include_archived === true;
  if (!includeArchived && statusFilter !== "skipped" && job.status === "skipped") {
    return false;
  }

  const includeDuplicates = args.include_duplicates === true;
  if (!includeDuplicates && (job.duplicate_of ?? "").trim() !== "") {
    return false;
  }

  if (statusFilter !== undefined) {
    const jobStatus = (job.status ?? "").toLowerCase();
    if (statusFilter === "untriaged") {
      if (jobStatus !== "") return false;
    } else if (jobStatus !== statusFilter) {
      return false;
    }
  }

  const query = (args.query as string | undefined)?.toLowerCase();
  if (query) {
    const haystacks = [job.title, job.company, job.location, job.description];
    if (!haystacks.some((field) => (field ?? "").toLowerCase().includes(query))) {
      return false;
    }
  }

  for (const field of SUBSTRING_FACETS) {
    const filter = (args[field] as string | undefined)?.toLowerCase();
    if (filter && !(job[field] ?? "").toLowerCase().includes(filter)) {
      return false;
    }
  }

  for (const field of EXACT_FACETS) {
    const filter = (args[field] as string | undefined)?.toLowerCase();
    if (filter && (job[field] ?? "").toLowerCase() !== filter) {
      return false;
    }
  }

  return true;
}

export const searchJobsTool: McpToolDefinition = {
  name: "search_jobs",
  description: "Search and filter scraped jobs for a JobNest profile.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      query: { type: "string", description: "Substring match across title, company, location, and description." },
      status: { type: "string", enum: STATUS_ENUM, description: "Filter by job status." },
      city: { type: "string", description: "Case-insensitive substring match on city." },
      country: { type: "string", description: "Case-insensitive substring match on country." },
      site: { type: "string", description: "Exact case-insensitive match on job board site." },
      work_mode: { type: "string", description: "Exact case-insensitive match on work_mode." },
      seniority: { type: "string", description: "Exact case-insensitive match on seniority." },
      employment_type: { type: "string", description: "Exact case-insensitive match on employment_type." },
      include_archived: { type: "boolean", description: "Include skipped jobs (default false)." },
      include_duplicates: { type: "boolean", description: "Include duplicate jobs (default false)." },
      include_description: { type: "boolean", description: "Include full job description (default false)." },
      limit: { type: "integer", minimum: 1, maximum: 500, description: "Maximum number of jobs to return (default 50)." },
    },
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const statusFilter = (args.status as string | undefined)?.toLowerCase();
    if (args.status !== undefined && (statusFilter === undefined || !STATUS_ENUM.some((status) => status === statusFilter))) {
      throw new McpToolError("invalid_argument", "status must be a known job status");
    }
    const rawLimit = args.limit as number | undefined;
    if (rawLimit !== undefined && rawLimit < 1) {
      throw new McpToolError("invalid_argument", "limit must be an integer greater than or equal to 1");
    }
    const profile = await resolveProfile(ctx, args.profile);
    const jobs = await readJobs(jobsCsvPath(profile));

    const filtered = jobs
      .filter((job) => matchesSearchFilters(job, args, statusFilter))
      .sort(
        (a, b) =>
          compareDescEmptyLast(a.date_posted, b.date_posted) ||
          compareDescEmptyLast(a.last_seen_at, b.last_seen_at)
      );

    const limit = Math.min(500, rawLimit ?? 50);

    const includeDescription = args.include_description === true;
    const sliced = filtered.slice(0, limit).map((job) => (includeDescription ? job : omitDescription(job)));

    return {
      profile,
      total: filtered.length,
      returned: sliced.length,
      jobs: sliced,
    };
  },
};

export const getJobTool: McpToolDefinition = {
  name: "get_job",
  description: "Fetch full details and submission state for a single job.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job_id: { type: "string", description: "Unique job identifier." },
    },
    required: ["job_id"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const jobId = requireJobId(args.job_id as string);
    const jobs = await readJobs(jobsCsvPath(profile));
    const job = jobs.find((entry) => entry.job_id === jobId);
    if (!job) {
      throw new McpToolError("not_found", `Job "${jobId}" was not found in profile "${profile}"`);
    }
    const [submitted, submittedCoverLetter] = await Promise.all([
      readSubmitted(profile, jobId),
      readSubmittedCoverLetter(profile, jobId),
    ]);
    return {
      profile,
      job,
      submitted,
      submittedCoverLetter,
    };
  },
};

export const updateJobStatusTool: McpToolDefinition = {
  name: "update_job_status",
  description: "Update a job's status and record the change in the status log.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job_id: { type: "string", description: "Unique job identifier." },
      status: { type: "string", enum: STATUS_ENUM, description: "New job status ('untriaged' clears status)." },
      status_updated_at: { type: "string", description: "Optional ISO-8601 timestamp or empty string." },
    },
    required: ["job_id", "status"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const jobId = requireJobId(args.job_id as string);
    const status = args.status === "untriaged" ? "" : args.status;
    const result = await updateJobStatus(profile, jobId, status, args.status_updated_at);
    if (!result.ok) {
      const messages: Record<typeof result.reason, string> = {
        invalid_status: `Invalid job status: ${JSON.stringify(args.status)}`,
        invalid_timestamp: `Invalid ISO-8601 timestamp: ${JSON.stringify(args.status_updated_at)}`,
        not_found: `Job "${jobId}" was not found in profile "${profile}"`,
      };
      throw new McpToolError(result.reason, messages[result.reason]);
    }
    return {
      profile,
      job: result.job,
    };
  },
};

export const attachDocumentsTool: McpToolDefinition = {
  name: "attach_documents",
  description: "Attach or clear a job's frozen resume and cover letter.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job_id: { type: "string", description: "Unique job identifier." },
      resume_tag: { type: ["string", "null"], description: "Resume tag or null to clear." },
      cover_letter_tag: { type: ["string", "null"], description: "Cover letter tag or null to clear." },
    },
    required: ["job_id"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const jobId = requireJobId(args.job_id as string);
    const resumeTag = optionalDocumentTag(args.resume_tag as string | null | undefined, "resume_tag");
    const letterTag = optionalDocumentTag(args.cover_letter_tag as string | null | undefined, "cover_letter_tag");
    const jobs = await readJobs(jobsCsvPath(profile));
    if (!jobs.some((job) => job.job_id === jobId)) {
      throw new McpToolError("not_found", `Job "${jobId}" was not found in profile "${profile}"`);
    }
    let resumeChanged = false;
    let coverLetterChanged = false;
    if (resumeTag !== undefined && letterTag !== undefined) {
      const result = await attachBothDocuments(profile, jobId, resumeTag, letterTag);
      if (!result.ok) {
        const tag = result.document === "resume" ? resumeTag : letterTag;
        throw new McpToolError(result.reason, `Could not attach ${result.document} "${tag}": ${result.reason}`);
      }
      ({ resumeChanged, coverLetterChanged } = result);
    } else if (resumeTag !== undefined) {
      const result = await attachResume(profile, jobId, resumeTag);
      if (!result.ok) throw new McpToolError(result.reason, `Could not attach resume "${resumeTag}": ${result.reason}`);
      resumeChanged = result.changed;
    } else if (letterTag !== undefined) {
      const result = await attachCoverLetter(profile, jobId, letterTag);
      if (!result.ok) throw new McpToolError(result.reason, `Could not attach cover letter "${letterTag}": ${result.reason}`);
      coverLetterChanged = result.changed;
    }
    const [resume, coverLetter] = await Promise.all([
      readSubmittedResumeState(profile, jobId), readSubmittedCoverLetterState(profile, jobId),
    ]);
    return {
      profile, job_id: jobId, changed: resumeChanged || coverLetterChanged,
      resume: { ...resume, changed: resumeChanged },
      cover_letter: { ...coverLetter, changed: coverLetterChanged },
    };
  },
};

function optionalDocumentTag(value: string | null | undefined, field: string) {
  if (value === undefined || value === null) return value;
  if (!isValidTag(value)) {
    throw new McpToolError("invalid_tag", `Invalid ${field}: ${JSON.stringify(value)}`);
  }
  return value;
}

export const getResumeFitTool: McpToolDefinition = {
  name: "get_resume_fit",
  description: "Rank resumes and report keyword gaps for a job.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job_id: { type: "string", description: "Unique job identifier." },
    },
    required: ["job_id"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const jobId = requireJobId(args.job_id as string);
    const fit = await getResumeFit(profile, jobId);
    if (!fit) throw new McpToolError("not_found", `Job "${jobId}" was not found in profile "${profile}"`);
    return fit;
  },
};

export const addJobTool: McpToolDefinition = {
  name: "add_job",
  description: "Add a manual job to a profile.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      title: { type: "string", description: "Job title." },
      company: { type: "string", description: "Company name." },
      url: { type: "string", description: "HTTP or HTTPS job URL." },
      location: { type: "string", description: "Job location." },
      description: { type: "string", description: "Job description." },
      status: { type: "string", enum: STATUS_ENUM, description: "Initial job status." },
    },
    required: ["title", "company"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const status = args.status === "untriaged" || args.status === undefined ? "" : args.status;
    if (!isStatus(status)) throw new McpToolError("invalid_status", `Invalid job status: ${JSON.stringify(args.status)}`);
    const result = await createManualJob(profile, { ...args, status, job_url: args.url }, true);
    if (!result.ok) throw new McpToolError("invalid_argument", result.error);
    return { profile, job: result.job, existing: result.existing };
  },
};

export const listApplicationsTool: McpToolDefinition = {
  name: "list_applications",
  description: "List applications with submitted document versions and changes.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      status: { type: "string", enum: STATUS_ENUM, description: "Filter by job status." },
    },
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const status = args.status === "untriaged" ? "" : args.status;
    if (status !== undefined && !isStatus(status)) {
      throw new McpToolError("invalid_status", `Invalid job status: ${JSON.stringify(args.status)}`);
    }
    return { profile, applications: await listApplications(profile, status) };
  },
};

export const jobTools: McpToolDefinition[] = [
  searchJobsTool, getJobTool, updateJobStatusTool, attachDocumentsTool, getResumeFitTool, addJobTool, listApplicationsTool,
];
