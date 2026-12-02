import readline from "readline";
import { McpToolError, type McpContext, type McpInputSchema } from "./context";
import { getTool, listToolSchemas } from "./registry";

export const PROTOCOL_VERSION = "2024-11-05";
export const SERVER_INFO = { name: "jobnest", version: "0.1.0" };

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateToolArguments(args: Record<string, unknown>, schema: McpInputSchema): void {
  for (const key of schema.required ?? []) {
    if (!Object.hasOwn(args, key)) throw new McpToolError("invalid_argument", `${key} is required`);
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) {
      if (!schema.additionalProperties) throw new McpToolError("invalid_argument", `Unknown argument: ${key}`);
      continue;
    }
    const { type } = schema.properties[key];
    const allowed = Array.isArray(type) ? type : [type];
    const matches = allowed.some((expected) => {
      if (expected === "integer") return Number.isInteger(value);
      if (expected === "null") return value === null;
      return typeof value === expected;
    });
    if (!matches) throw new McpToolError("invalid_argument", `${key} must be of type ${allowed.join(" or ")}`);
  }
}

function errorResponse(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message },
  };
}

export class JobNestMcpServer {
  private readonly ctx: McpContext;

  constructor(ctx: McpContext = {}) {
    this.ctx = ctx;
  }

  async handleMessage(raw: unknown): Promise<JsonRpcResponse | null> {
    if (!isPlainObject(raw) || raw.jsonrpc !== "2.0" || typeof raw.method !== "string") {
      return errorResponse(null, -32600, "Invalid Request");
    }

    const isNotification = raw.id === undefined;
    const id = isNotification ? null : (raw.id as string | number | null);

    switch (raw.method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        };
      case "notifications/initialized":
        return null;
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: listToolSchemas() } };
      case "tools/call":
        return this.handleToolCall(id, raw.params);
      default:
        if (isNotification) {
          return null;
        }
        return errorResponse(id, -32601, `Method not found: ${raw.method}`);
    }
  }

  private async handleToolCall(
    id: string | number | null,
    params: unknown
  ): Promise<JsonRpcResponse> {
    if (
      !isPlainObject(params) ||
      typeof params.name !== "string" ||
      (params.arguments !== undefined && !isPlainObject(params.arguments))
    ) {
      return errorResponse(id, -32602, "Invalid params");
    }

    const tool = getTool(params.name);
    if (!tool) {
      return errorResponse(id, -32602, `Unknown tool: ${params.name}`);
    }

    const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
    try {
      validateToolArguments(args, tool.inputSchema);
      const result = await tool.handler(args, this.ctx);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      };
    } catch (err) {
      const payload =
        err instanceof McpToolError
          ? { error: err.code, message: err.message }
          : { error: "internal_error", message: err instanceof Error ? err.message : String(err) };
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(payload) }],
        },
      };
    }
  }

  async handleRawLine(line: string): Promise<string | null> {
    if (line.trim() === "") {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return JSON.stringify(errorResponse(null, -32700, "Parse error"));
    }

    const response = await this.handleMessage(parsed);
    return response ? JSON.stringify(response) : null;
  }
}

export async function runStdio(
  stdin: NodeJS.ReadableStream,
  stdout: NodeJS.WritableStream,
  server: JobNestMcpServer
): Promise<void> {
  const rl = readline.createInterface({ input: stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const reply = await server.handleRawLine(line);
    if (reply !== null) {
      stdout.write(reply + "\n");
    }
  }
}
