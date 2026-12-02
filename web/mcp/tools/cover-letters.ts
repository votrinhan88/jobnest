import { exportCoverLetter } from "@/server/cover-letters/export";
import {
  createCoverLetter,
  lockCoverLetter,
  readCoverLetter,
  saveCoverLetterText,
  updateCoverLetterMeta,
} from "@/server/cover-letters/library";
import { listCoverLetters, readCoverLetterMeta } from "@/server/cover-letters/meta-store";
import { readJobs } from "@/server/csv";
import { jobsCsvPath } from "@/server/profile-paths";
import { readMeta as readResumeMeta } from "@/server/resumes/meta-store";
import { isValidTag } from "@/shared/lib/tag";
import type { CoverLetterMetaPatch } from "@/shared/types/cover-letters/meta-store";
import { McpToolError, resolveProfile, type McpToolDefinition } from "../context";

const OPTIONAL_FIELD_MAP = [
  ["company", "company"],
  ["role_title", "roleTitle"],
  ["ref_code", "refCode"],
  ["job_id", "jobId"],
  ["resume_tag", "resumeTag"],
] as const;

function requireValidTag(tag: string, field: string): string {
  if (!isValidTag(tag)) {
    throw new McpToolError("invalid_tag", `Invalid ${field}: ${JSON.stringify(tag)}`);
  }
  return tag;
}

function parsePatch(args: Record<string, unknown>): CoverLetterMetaPatch {
  const patch: CoverLetterMetaPatch = {};
  if (args.format !== undefined) {
    if (args.format !== "standard" && args.format !== "selection-criteria") {
      throw new McpToolError("invalid_argument", "format must be 'standard' or 'selection-criteria'");
    }
    patch.format = args.format;
  }
  for (const [argKey, metaKey] of OPTIONAL_FIELD_MAP) {
    const value = args[argKey] as string | null | undefined;
    if (value !== undefined) patch[metaKey] = value;
  }
  return patch;
}

export const listCoverLettersTool: McpToolDefinition = {
  name: "list_cover_letters",
  description: "List cover letters in a JobNest profile, optionally filtered by job_id.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job_id: { type: "string", description: "Optional job_id filter." },
    },
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const jobId = args.job_id as string | undefined;
    const coverLetters = await listCoverLetters(profile, jobId || undefined);
    return { profile, coverLetters };
  },
};

export const readCoverLetterTool: McpToolDefinition = {
  name: "read_cover_letter",
  description: "Read metadata and Markdown text for a current or frozen cover letter version.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Cover letter tag." },
      version: { type: "integer", minimum: 1, description: "Optional current or frozen version number." },
    },
    required: ["tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = requireValidTag(args.tag as string, "tag");
    const version = args.version as number | undefined;
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) {
      throw new McpToolError("invalid_version", `Invalid version: ${JSON.stringify(version)}`);
    }

    const letter = await readCoverLetter(profile, tag, version);
    if (!letter) {
      const suffix = version === undefined ? "" : ` v${version}`;
      throw new McpToolError("not_found", `Cover letter "${tag}"${suffix} was not found in profile "${profile}"`);
    }
    return { profile, meta: letter.meta, text: letter.text, ...(version === undefined ? {} : { version }) };
  },
};

export const createCoverLetterTool: McpToolDefinition = {
  name: "create_cover_letter",
  description: "Create a new cover letter in a JobNest profile.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Kebab-case cover letter tag." },
      text: { type: "string", description: "Cover letter Markdown text." },
      format: {
        type: "string",
        enum: ["standard", "selection-criteria"],
        description: "Cover letter format (default 'standard').",
      },
      company: { type: "string", description: "Target company name." },
      role_title: { type: "string", description: "Target role title." },
      ref_code: { type: "string", description: "Optional job reference code." },
      job_id: { type: "string", description: "Optional linked job_id." },
      resume_tag: { type: "string", description: "Optional linked resume tag." },
    },
    required: ["tag", "text"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = requireValidTag(args.tag as string, "tag");
    const text = args.text as string;
    if (text.trim() === "") throw new McpToolError("invalid_argument", "text must contain non-whitespace characters");
    const patch = parsePatch(args);
    if (typeof patch.jobId === "string" && !(await readJobs(jobsCsvPath(profile))).some((job) => job.job_id === patch.jobId)) {
      throw new McpToolError("not_found", `Job "${patch.jobId}" was not found in profile "${profile}"`);
    }
    if (typeof patch.resumeTag === "string") {
      const resumeTag = requireValidTag(patch.resumeTag, "resume_tag");
      if (!(await readResumeMeta(profile, resumeTag))) {
        throw new McpToolError("not_found", `Resume "${resumeTag}" was not found in profile "${profile}"`);
      }
    }

    const result = await createCoverLetter(profile, tag, text, patch);
    if (!result.ok) {
      throw new McpToolError(result.reason, `Failed to create cover letter "${tag}": ${result.reason}`);
    }
    return { profile, meta: result.meta };
  },
};

export const saveCoverLetterTool: McpToolDefinition = {
  name: "save_cover_letter",
  description: "Save updated Markdown text and optional metadata for a cover letter.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Cover letter tag." },
      text: { type: "string", description: "Updated cover letter Markdown text." },
      format: {
        type: "string",
        enum: ["standard", "selection-criteria"],
        description: "Optional format update.",
      },
      company: { type: ["string", "null"], description: "Optional company update (null clears)." },
      role_title: { type: ["string", "null"], description: "Optional role title update (null clears)." },
      ref_code: { type: ["string", "null"], description: "Optional reference code update (null clears)." },
      job_id: { type: ["string", "null"], description: "Optional linked job_id update (null clears)." },
      resume_tag: { type: ["string", "null"], description: "Optional linked resume tag update (null clears)." },
    },
    required: ["tag", "text"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = args.tag as string;
    const text = args.text as string;
    const patch = parsePatch(args);

    const before = isValidTag(tag) ? await readCoverLetterMeta(profile, tag) : null;
    const saved = await saveCoverLetterText(profile, tag, text);
    if (!saved.ok) {
      throw new McpToolError(saved.reason, `Failed to save cover letter "${tag}": ${saved.reason}`);
    }

    let meta = saved.meta;
    if (Object.keys(patch).length > 0) {
      const updated = await updateCoverLetterMeta(profile, tag, patch);
      if (!updated.ok) {
        throw new McpToolError(
          updated.reason,
          `Failed to update cover letter "${tag}" metadata: ${updated.reason}`
        );
      }
      meta = updated.meta;
    }

    return {
      profile,
      meta,
      changed: before ? before.textHash !== meta.textHash : true,
    };
  },
};

export const lockCoverLetterTool: McpToolDefinition = {
  name: "lock_cover_letter",
  description: "Freeze the current cover letter version as an immutable snapshot.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Cover letter tag to lock." },
    },
    required: ["tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = args.tag as string;
    const result = await lockCoverLetter(profile, tag);
    if (!result.ok) {
      throw new McpToolError(result.reason, `Failed to lock cover letter "${tag}": ${result.reason}`);
    }
    return {
      profile,
      meta: result.meta,
      created: result.created,
    };
  },
};

export const exportCoverLetterTool: McpToolDefinition = {
  name: "export_cover_letter",
  description: "Export a cover letter version and its suggested filename.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Cover letter tag." },
      version: { type: "integer", minimum: 1, description: "Optional version number." },
    },
    required: ["tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = requireValidTag(args.tag as string, "tag");
    const version = args.version as number | undefined;
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) {
      throw new McpToolError("invalid_version", `Invalid version: ${JSON.stringify(version)}`);
    }
    const result = await exportCoverLetter(profile, tag, version);
    if (!result) throw new McpToolError("not_found", `Cover letter "${tag}" version was not found in profile "${profile}"`);
    return { profile, ...result };
  },
};

export const coverLetterTools: McpToolDefinition[] = [
  listCoverLettersTool,
  readCoverLetterTool,
  createCoverLetterTool,
  saveCoverLetterTool,
  lockCoverLetterTool,
  exportCoverLetterTool,
];
