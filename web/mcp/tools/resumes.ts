import { exportResume } from "@/server/resumes/export";
import {
  importText,
  listResumes,
  lockResume,
  readResumeText,
  saveResumeText,
} from "@/server/resumes/library";
import { readMeta } from "@/server/resumes/meta-store";
import { isValidTag } from "@/shared/lib/tag";
import { McpToolError, resolveProfile, type McpToolDefinition } from "../context";

function requireValidTag(tag: string, field: string): string {
  if (!isValidTag(tag)) {
    throw new McpToolError("invalid_tag", `Invalid ${field}: ${JSON.stringify(tag)}`);
  }
  return tag;
}

export const listResumesTool: McpToolDefinition = {
  name: "list_resumes",
  description: "List resumes in a JobNest profile.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      include_snapshots: {
        type: "boolean",
        description: "Include locked version snapshots (default false).",
      },
    },
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const all = await listResumes(profile);
    const includeSnapshots = args.include_snapshots === true;
    const resumes = includeSnapshots
      ? all
      : all.filter((meta) => meta.snapshotOf === undefined && meta.locked !== true);
    return { profile, resumes };
  },
};

export const readResumeTool: McpToolDefinition = {
  name: "read_resume",
  description: "Read metadata and extracted text for a resume tag.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Resume tag." },
    },
    required: ["tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = requireValidTag(args.tag as string, "tag");
    const [meta, text] = await Promise.all([readMeta(profile, tag), readResumeText(profile, tag)]);
    if (!meta || text === null) {
      throw new McpToolError("not_found", `Resume "${tag}" was not found in profile "${profile}"`);
    }
    return { profile, meta, text };
  },
};

export const forkResumeTool: McpToolDefinition = {
  name: "fork_resume",
  description: "Fork an existing resume into a new tag, pinning its parent to a locked snapshot.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      parent_tag: { type: "string", description: "Existing parent resume tag." },
      new_tag: { type: "string", description: "Tag for the new forked resume." },
      text: { type: "string", description: "Optional resume text (defaults to parent text)." },
    },
    required: ["parent_tag", "new_tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const parentTag = requireValidTag(args.parent_tag as string, "parent_tag");
    const newTag = args.new_tag as string;

    const parentMeta = await readMeta(profile, parentTag);
    if (!parentMeta) {
      throw new McpToolError(
        "parent_not_found",
        `Parent resume "${parentTag}" was not found in profile "${profile}"`
      );
    }

    let resolvedText: string;
    if (args.text === undefined) {
      const parentText = await readResumeText(profile, parentTag);
      if (parentText === null) {
        throw new McpToolError(
          "parent_not_found",
          `Parent resume "${parentTag}" text was not found in profile "${profile}"`
        );
      }
      resolvedText = parentText;
    } else {
      resolvedText = args.text as string;
    }

    const result = await importText(profile, newTag, resolvedText, parentTag);
    if (!result.ok) {
      throw new McpToolError(
        result.reason,
        `Failed to fork "${parentTag}" to "${newTag}": ${result.reason}`
      );
    }

    const meta = await readMeta(profile, result.tag);
    return {
      profile,
      tag: result.tag,
      version: result.version,
      parent: meta?.parent ?? null,
      textHash: meta?.textHash ?? null,
    };
  },
};

export const saveResumeTextTool: McpToolDefinition = {
  name: "save_resume_text",
  description: "Save updated text to the working resume tag. Locked snapshots are read-only; the first changed save after a lock creates the next version.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Resume tag." },
      text: { type: "string", description: "Updated resume text." },
    },
    required: ["tag", "text"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = args.tag as string;

    const before = isValidTag(tag) ? await readMeta(profile, tag) : null;
    const result = await saveResumeText(profile, tag, args.text as string);
    if (!result.ok) {
      throw new McpToolError(result.reason, `Failed to save resume "${tag}": ${result.reason}`);
    }

    const after = await readMeta(profile, tag);
    return {
      profile,
      tag,
      version: result.version,
      textHash: after?.textHash ?? null,
      changed: before ? before.textHash !== after?.textHash : true,
    };
  },
};

export const lockResumeTool: McpToolDefinition = {
  name: "lock_resume",
  description: "Create an immutable versioned snapshot ({tag}-v{N}) of a resume.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Resume tag to lock." },
    },
    required: ["tag"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const tag = args.tag as string;
    const result = await lockResume(profile, tag);
    if (!result.ok) {
      throw new McpToolError(result.reason, `Failed to lock resume "${tag}": ${result.reason}`);
    }
    return {
      profile,
      tag: result.tag,
      created: result.created,
    };
  },
};

export const exportResumeTool: McpToolDefinition = {
  name: "export_resume",
  description: "Export a resume version and its suggested filename.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      tag: { type: "string", description: "Resume tag." },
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
    const result = await exportResume(profile, tag, version);
    if (!result) throw new McpToolError("not_found", `Resume "${tag}" version was not found in profile "${profile}"`);
    return { profile, ...result };
  },
};

export const resumeTools: McpToolDefinition[] = [
  listResumesTool,
  readResumeTool,
  forkResumeTool,
  saveResumeTextTool,
  lockResumeTool,
  exportResumeTool,
];
