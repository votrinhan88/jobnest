import type { McpInputSchema, McpToolDefinition } from "./context";
import { coverLetterTools } from "./tools/cover-letters";
import { jobTools } from "./tools/jobs";
import { profileTools } from "./tools/profiles";
import { resumeTools } from "./tools/resumes";

export const ALL_TOOLS: McpToolDefinition[] = [
  ...profileTools,
  ...jobTools,
  ...resumeTools,
  ...coverLetterTools,
];

const TOOL_MAP = new Map<string, McpToolDefinition>(ALL_TOOLS.map((tool) => [tool.name, tool]));

export function getTool(name: string): McpToolDefinition | undefined {
  return TOOL_MAP.get(name);
}

export function listToolSchemas(): Array<{
  name: string;
  description: string;
  inputSchema: McpInputSchema;
}> {
  return ALL_TOOLS.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
}
