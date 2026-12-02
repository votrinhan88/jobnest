import { readJobs } from "@/server/csv";
import { updateJobStatus } from "@/server/job-status";
import { jobsCsvPath } from "@/server/profile-paths";
import { readSubmitted } from "@/server/submitted";
import { STATUSES } from "@/shared/lib/status";
import type { Job } from "@/shared/types/csv";
import { McpToolError, resolveProfile, type McpToolDefinition } from "../context";

const STATUS_ENUM = STATUSES.map((s) => (s === "" ? "untriaged" : s));

const EXACT_FACETS = ["site", "work_mode", "seniority", "employment_type"] as const;
const SUBSTRING_FACETS = ["city", "country"] as const;

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function requireJobId(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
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

  const query = optionalString(args.query)?.toLowerCase();
  if (query !== undefined) {
    const haystacks = [job.title, job.company, job.location, job.description];
    if (!haystacks.some((field) => (field ?? "").toLowerCase().includes(query))) {
      return false;
    }
  }

  for (const field of SUBSTRING_FACETS) {
    const filter = optionalString(args[field])?.toLowerCase();
    if (filter !== undefined && !(job[field] ?? "").toLowerCase().includes(filter)) {
      return false;
    }
  }

  for (const field of EXACT_FACETS) {
    const filter = optionalString(args[field])?.toLowerCase();
    if (filter !== undefined && (job[field] ?? "").toLowerCase() !== filter) {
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
    const profile = await resolveProfile(ctx, args.profile);
    const jobs = await readJobs(jobsCsvPath(profile));

    const statusFilter = optionalString(args.status)?.toLowerCase();
    const filtered = jobs
      .filter((job) => matchesSearchFilters(job, args, statusFilter))
      .sort(
        (a, b) =>
          compareDescEmptyLast(a.date_posted, b.date_posted) ||
          compareDescEmptyLast(a.last_seen_at, b.last_seen_at)
      );

    const rawLimit = args.limit;
    const limit =
      typeof rawLimit === "number" && Number.isFinite(rawLimit)
        ? Math.min(500, Math.max(1, Math.floor(rawLimit)))
        : 50;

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
    const jobId = requireJobId(args.job_id);
    const jobs = await readJobs(jobsCsvPath(profile));
    const job = jobs.find((entry) => entry.job_id === jobId);
    if (!job) {
      throw new McpToolError("not_found", `Job "${jobId}" was not found in profile "${profile}"`);
    }
    const submitted = await readSubmitted(profile, jobId);
    return {
      profile,
      job,
      submitted,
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
    const jobId = requireJobId(args.job_id);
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

export const jobTools: McpToolDefinition[] = [searchJobsTool, getJobTool, updateJobStatusTool];
