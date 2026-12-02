import { isValidProfileName, listProfiles, profileFolderExists } from "@/server/profile-paths";

export interface McpContext {
  defaultProfile?: string;
}

export class McpToolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "McpToolError";
    this.code = code;
  }
}

type McpInputType = "string" | "boolean" | "integer" | "null";

export interface McpInputSchema {
  type: "object";
  properties: Record<string, {
    type: McpInputType | McpInputType[];
    description: string;
    enum?: string[];
    minimum?: number;
    maximum?: number;
  }>;
  required?: string[];
  additionalProperties: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: McpInputSchema;
  handler: (args: Record<string, unknown>, ctx: McpContext) => Promise<unknown>;
}

async function requireExistingProfile(profile: unknown): Promise<string> {
  if (typeof profile !== "string" || !isValidProfileName(profile)) {
    throw new McpToolError("invalid_profile", `Invalid profile name: ${JSON.stringify(profile)}`);
  }
  if (!(await profileFolderExists(profile))) {
    throw new McpToolError("profile_not_found", `Profile "${profile}" was not found`);
  }
  return profile;
}

export async function resolveProfile(ctx: McpContext, explicitProfile?: unknown): Promise<string> {
  if (explicitProfile !== undefined && explicitProfile !== null && explicitProfile !== "") {
    return requireExistingProfile(explicitProfile);
  }

  if (ctx.defaultProfile) {
    return requireExistingProfile(ctx.defaultProfile);
  }

  const profiles = await listProfiles();
  if (profiles.length === 1) {
    return profiles[0];
  }
  if (profiles.length === 0) {
    throw new McpToolError("profile_not_found", "No profiles found in data directory");
  }
  throw new McpToolError(
    "profile_required",
    `Multiple profiles exist (${profiles.join(", ")}); specify a profile`
  );
}
