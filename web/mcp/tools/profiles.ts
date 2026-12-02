import { listProfiles } from "@/server/profile-paths";
import type { McpToolDefinition } from "../context";

export const listProfilesTool: McpToolDefinition = {
  name: "list_profiles",
  description: "List available JobNest profiles and the configured default profile.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  async handler(_args, ctx) {
    return {
      profiles: await listProfiles(),
      defaultProfile: ctx.defaultProfile ?? null,
    };
  },
};

export const profileTools: McpToolDefinition[] = [listProfilesTool];
