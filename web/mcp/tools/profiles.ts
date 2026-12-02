import { listProfiles } from "@/server/profile-paths";
import { startScrape } from "@/server/scrape-runner";
import { readScrapeStatusWithProgress } from "@/server/scrape-status";
import { McpToolError, resolveProfile, type McpToolDefinition } from "../context";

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

function requireScrapeText(value: string, field: string): string {
  if (!value.trim()) {
    throw new McpToolError("invalid_argument", `${field} must be a non-empty string`);
  }
  return value.trim();
}

export const runScrapeTool: McpToolDefinition = {
  name: "run_scrape",
  description: "Start a scrape with per-run search parameters.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
      job: { type: "string", description: "Search keyword." },
      location: { type: "string", description: "Search location." },
      results_wanted: { type: "integer", minimum: 1, maximum: 100, description: "Results per search." },
    },
    required: ["job", "location"],
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    const job = requireScrapeText(args.job as string, "job");
    const location = requireScrapeText(args.location as string, "location");
    const resultsWanted = args.results_wanted as number | undefined;
    if (resultsWanted !== undefined && (resultsWanted < 1 || resultsWanted > 100)) {
      throw new McpToolError("invalid_argument", "results_wanted must be an integer from 1 to 100");
    }
    const result = await startScrape(profile, {
      overrides: {
        job: [job],
        location: [location],
        ...(resultsWanted === undefined ? {} : { results_wanted: resultsWanted }),
      },
      keepAlive: true,
    });
    return { profile, ...result };
  },
};

export const scrapeStatusTool: McpToolDefinition = {
  name: "scrape_status",
  description: "Read scrape status and progress for a profile.",
  inputSchema: {
    type: "object",
    properties: {
      profile: { type: "string", description: "Target profile name." },
    },
    additionalProperties: false,
  },
  async handler(args, ctx) {
    const profile = await resolveProfile(ctx, args.profile);
    return { profile, ...await readScrapeStatusWithProgress(profile) };
  },
};

export const profileTools: McpToolDefinition[] = [listProfilesTool, runScrapeTool, scrapeStatusTool];
