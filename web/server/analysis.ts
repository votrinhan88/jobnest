import "server-only";
import { buildMessages, isObject, parseAnalysis, type AnalysisResult, type FetchLike, type JobText, type LocalModelConfig, type ModelReply } from "@/shared/lib/analysis";

export { VERDICTS, buildMessages, parseAnalysis, parseAnalysisValue } from "@/shared/lib/analysis";
export type { Analysis, AnalysisResult, FetchLike, JobText, LocalModelConfig, ModelReply, Requirement, Rewrite, Verdict } from "@/shared/lib/analysis";

const DEFAULT_MODEL = "claude-haiku-5-5";
const API_URL = "https://api.anthropic.com/v1/messages";
const API_VERSION = "2023-06-01";
const MAX_TOKENS = 3000;
const MODEL_TIMEOUT_MS = 60_000;
const UNREADABLE_REPLY = "The reply could not be read.";

const LOCAL_MODEL_DEFAULT = "local-model";

export function localModelConfig(
  env: Record<string, string | undefined> = process.env
): LocalModelConfig | null {
  const baseUrl = env.LLM_BASE_URL?.trim();
  if (!baseUrl) return null;
  return {
    baseUrl,
    model: env.LLM_MODEL?.trim() || LOCAL_MODEL_DEFAULT,
    apiKey: env.LLM_API_KEY?.trim() || "",
  };
}

export function resolveModel(env: Record<string, string | undefined> = process.env): string {
  const local = localModelConfig(env);
  if (local) return local.model;
  const model = env.ANTHROPIC_MODEL?.trim();
  return model ? model : DEFAULT_MODEL;
}

export function analysisAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim() || localModelConfig(env));
}

function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export async function callModel({
  system,
  user,
  apiKey,
  model,
  baseUrl,
  maxTokens = MAX_TOKENS,
  fetchImpl = fetch as FetchLike,
}: {
  system: string;
  user: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  maxTokens?: number;
  fetchImpl?: FetchLike;
}): Promise<ModelReply> {
  const local = Boolean(baseUrl);
  let response: Response;
  try {
    response = await fetchImpl(baseUrl ? chatCompletionsUrl(baseUrl) : API_URL, {
      method: "POST",
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      headers: local
        ? {
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            "content-type": "application/json",
          }
        : {
            "x-api-key": apiKey,
            "anthropic-version": API_VERSION,
            "content-type": "application/json",
          },
      body: JSON.stringify(
        local
          ? {
              model,
              max_tokens: maxTokens,
              temperature: 0,
              messages: [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
            }
          : {
              model,
              max_tokens: maxTokens,
              system,
              messages: [{ role: "user", content: user }],
            }
      ),
    });
  } catch {
    return {
      ok: false,
      error: local ? "Could not reach the model endpoint." : "Could not reach the Claude API.",
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const error = isObject(body) ? body.error : undefined;
    const message = isObject(error)
      ? error.message
      : typeof error === "string"
        ? error
        : undefined;
    const leaksKey = apiKey !== "" && typeof message === "string" && message.includes(apiKey);
    const usable = typeof message === "string" && message.trim() !== "" && !leaksKey;
    return {
      ok: false,
      error: usable ? message : `The API answered with status ${response.status}`,
    };
  }

  return { ok: true, text: local ? openAiText(body) : anthropicText(body) };
}

export async function runAnalysis({
  job,
  resumeText,
  ...rest
}: {
  job: JobText;
  resumeText: string;
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}): Promise<AnalysisResult> {
  const reply = await callModel({ ...buildMessages(job, resumeText), ...rest });
  if (!reply.ok) return reply;
  const analysis = parseAnalysis(reply.text);
  if (!analysis) return { ok: false, error: UNREADABLE_REPLY };
  return { ok: true, analysis };
}

function anthropicText(body: unknown): string {
  const content = isObject(body) && Array.isArray(body.content) ? body.content : [];
  return content
    .filter((block): block is { type: "text"; text: string } => isObject(block) && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("");
}

function openAiText(body: unknown): string {
  const choices = isObject(body) && Array.isArray(body.choices) ? body.choices : [];
  const message = isObject(choices[0]) && isObject(choices[0].message) ? choices[0].message : null;
  const content = message ? message.content : undefined;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part): part is { type: "text"; text: string } => isObject(part) && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}
