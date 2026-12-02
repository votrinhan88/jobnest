import { spawn } from "child_process";
import os from "os";
import path from "path";
import { PassThrough } from "stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobsCsv, makeDataDir, removeDataDir, seedProfile } from "./helpers";
import { importText } from "@/server/resumes/library";
import { ALL_TOOLS } from "@/mcp/registry";
import { JobNestMcpServer, PROTOCOL_VERSION, runStdio } from "@/mcp/server";
import { parseCliArgs } from "@/mcp/cli";

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
});

afterEach(async () => {
  await removeDataDir(dir);
});

describe("MCP registry", () => {
  it("registers all 22 expected JobNest tools with JSON Schemas", () => {
    const names = ALL_TOOLS.map((t) => t.name).sort();
    expect(names).toEqual([
      "add_job",
      "attach_documents",
      "create_cover_letter",
      "export_cover_letter",
      "export_resume",
      "fork_resume",
      "get_job",
      "get_resume_fit",
      "list_applications",
      "list_cover_letters",
      "list_profiles",
      "list_resumes",
      "lock_cover_letter",
      "lock_resume",
      "read_cover_letter",
      "read_resume",
      "run_scrape",
      "save_cover_letter",
      "save_resume_text",
      "scrape_status",
      "search_jobs",
      "update_job_status",
    ]);
    for (const tool of ALL_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema).toMatchObject({ type: "object" });
    }
  });
});

describe("parseCliArgs", () => {
  it("parses --profile and --data-dir in both space and equals forms", () => {
    expect(parseCliArgs(["--profile", "work", "--data-dir", "/tmp/data"])).toEqual({
      profile: "work",
      dataDir: "/tmp/data",
    });
    expect(parseCliArgs(["--profile=dev", "--data-dir=/var/jobnest"])).toEqual({
      profile: "dev",
      dataDir: "/var/jobnest",
    });
    expect(parseCliArgs([])).toEqual({});
  });
});

describe("JobNestMcpServer protocol", () => {
  it("handles initialize, notifications/initialized, ping, and tools/list", async () => {
    const server = new JobNestMcpServer();

    const init = await server.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
    });
    expect(init).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "jobnest" },
      },
    });

    const notif = await server.handleMessage({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notif).toBeNull();

    const ping = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
    expect(ping).toEqual({ jsonrpc: "2.0", id: 2, result: {} });

    const list = await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const tools = (list?.result as { tools: { name: string }[] }).tools;
    expect(tools).toHaveLength(22);
  });

  it("returns isError: true on domain errors and JSON-RPC errors on protocol errors", async () => {
    const server = new JobNestMcpServer();

    const parseErr = await server.handleRawLine("{not valid json");
    expect(JSON.parse(parseErr!)).toMatchObject({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700 },
    });

    const unknownMethod = await server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "resources/list",
    });
    expect(unknownMethod).toMatchObject({
      jsonrpc: "2.0",
      id: 10,
      error: { code: -32601 },
    });

    const unknownTool = await server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "does_not_exist", arguments: {} },
    });
    expect(unknownTool).toMatchObject({
      jsonrpc: "2.0",
      id: 11,
      error: { code: -32602 },
    });

    const domainErr = await server.handleMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "get_job", arguments: { profile: "missing", job_id: "j1" } },
    });
    const result = domainErr?.result as { isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({ error: "profile_not_found" });
  });

  it("streams newline-delimited JSON-RPC over runStdio", async () => {
    await seedProfile(dir, "solo");
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks: string[] = [];
    stdout.on("data", (chunk) => chunks.push(chunk.toString("utf-8")));

    const done = runStdio(stdin, stdout, new JobNestMcpServer());
    stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) + "\n");
    stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "list_profiles", arguments: {} },
      }) + "\n"
    );
    stdin.end();
    await done;

    const lines = chunks
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    const payload = JSON.parse(lines[1].result.content[0].text);
    expect(payload).toEqual({ profiles: ["solo"], defaultProfile: null });
  });
});

describe("bundled jobnest-mcp.mjs E2E over stdio", () => {
  it("runs full job and resume workflow from an external CWD", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": jobsCsv([
        'j1,Staff Engineer,Acme,"Sydney, NSW",false,2026-04-12,https://ex.com/1,,',
      ]),
    });
    await importText("work", "master", "Master resume text for Acme");

    const bundlePath = path.resolve(process.cwd(), "dist", "jobnest-mcp.mjs");
    const child = spawn(process.execPath, [bundlePath, "--data-dir", dir], {
      cwd: os.tmpdir(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stderrChunks: string[] = [];
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk.toString("utf-8")));

    let buffer = "";
    const pending = new Map<number, (msg: Record<string, unknown>) => void>();
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf-8");
      let idx: number;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = msg.id as number | undefined;
        if (id !== undefined && pending.has(id)) {
          const resolve = pending.get(id)!;
          pending.delete(id);
          resolve(msg);
        }
      }
    });

    const rpc = (id: number, method: string, params?: unknown) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timeout waiting for RPC ${id} (${method}). stderr: ${stderrChunks.join("")}`));
        }, 5000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });

    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const resp = await rpc(id, "tools/call", { name, arguments: args });
      const result = resp.result as { isError?: boolean; content: { text: string }[] };
      expect(result.isError).toBeUndefined();
      return JSON.parse(result.content[0].text);
    };

    try {
      const init = await rpc(1, "initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "e2e", version: "1.0" },
      });
      expect(init.result).toMatchObject({ serverInfo: { name: "jobnest" } });

      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

      const listResp = await rpc(2, "tools/list");
      expect((listResp.result as { tools: unknown[] }).tools).toHaveLength(22);

      const profiles = await callTool(3, "list_profiles", {});
      expect(profiles).toEqual({ profiles: ["work"], defaultProfile: null });

      const searched = await callTool(4, "search_jobs", { query: "Staff" });
      expect(searched.jobs.map((j: { job_id: string }) => j.job_id)).toEqual(["j1"]);

      const forked = await callTool(5, "fork_resume", {
        parent_tag: "master",
        new_tag: "acme-staff",
      });
      expect(forked).toMatchObject({ tag: "acme-staff", parent: "master-v1", version: 1 });

      const saved = await callTool(6, "save_resume_text", {
        tag: "acme-staff",
        text: "Tailored staff resume for Acme",
      });
      expect(saved).toMatchObject({ tag: "acme-staff", version: 1, changed: true });

      const locked = await callTool(7, "lock_resume", { tag: "acme-staff" });
      expect(locked).toEqual({ profile: "work", tag: "acme-staff-v1", created: true });

      const updated = await callTool(8, "update_job_status", {
        job_id: "j1",
        status: "applied",
      });
      expect(updated.job.status).toBe("applied");
    } finally {
      child.stdin.end();
      await new Promise<void>((resolve) => child.once("exit", () => resolve()));
    }
  });
});
