import * as __m0 from "@/app/api/boards/discovered/route";
import * as __m1 from "@/app/api/jobs/[jobId]/analysis/route";
import * as __m2 from "@/app/api/jobs/route";
import * as __m3 from "@/app/api/jobs/[jobId]/route";
import * as __m4 from "@/app/api/jobs/[jobId]/match/route";
import * as __m5 from "@/app/api/jobs/log/route";
import * as __m6 from "@/app/api/jobs/[jobId]/route";
import * as __m7 from "@/server/csv";
import * as __m8 from "@/server/status-log";
import * as __m9 from "@/shared/lib/status";
import * as __m10 from "@/app/api/keywords/route";
import * as __m11 from "@/app/api/profiles/[name]/route";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import path from "path";
import type { NextRequest } from "next/server";
import { cookieSetCalls, getCookie, jsonRequest, makeDataDir, params, removeDataDir, seedProfile, setCookies } from "@/tests/helpers";
import { readAnalysis } from "@/server/analysis-store";
import { deleteResume, importText, listResumes, lockResume, saveResumeText } from "@/server/resumes/library";
import { hashText } from "@/server/hash";

vi.mock("next/headers", async () => (await import("@/tests/helpers")).headersMock);

describe("api-boards-discovered", () => {
  const route = __m0;


  let dataDir: string;


  const csv = [
    "job_id,title,company,location,is_remote,date_posted,job_url,job_url_direct,status,status_updated_at",
    "a,AI Engineer,Xero,Sydney,False,2026-08-01,https://x.test/1,https://jobs.ashbyhq.com/xero/1,,",
    "b,ML Engineer,Q-CTRL,Sydney,False,2026-08-01,https://x.test/2,https://jobs.lever.co/q-ctrl/2,,",
    "c,Dev,Acme,Sydney,False,2026-08-01,https://x.test/3,https://jobs.lever.co/acme/3,,",
  ].join("\n") + "\n";


  const post = (body: unknown) =>
    route.POST(
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }) as NextRequest
    );


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice", {
      "jobs.csv": csv,
      "scrape_config.json": JSON.stringify({ job: ["x"], companies: ["lever:acme:Acme"] }),
    });
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("/api/boards/discovered", () => {
    it("lists boards found in saved jobs, leaving out the ones already in the config", async () => {
      const res = await route.GET();
      expect(res.status).toBe(200);
      expect((await res.json()).boards).toEqual([
        { entry: "ashby:xero", name: "Xero", jobs: 1 },
        { entry: "lever:q-ctrl", name: "Q-CTRL", jobs: 1 },
      ]);
    });

    it("hides a dismissed board and keeps the choice in the profile folder", async () => {
      const res = await post({ dismiss: "lever:q-ctrl" });
      expect(res.status).toBe(200);
      expect((await (await route.GET()).json()).boards.map((b: { entry: string }) => b.entry)).toEqual([
        "ashby:xero",
      ]);
      const saved = JSON.parse(await fs.readFile(path.join(dataDir, "alice", "dismissed_boards.json"), "utf-8"));
      expect(saved).toEqual(["lever:q-ctrl"]);
    });

    it("stores a dismissed board once", async () => {
      await post({ dismiss: "ashby:xero" });
      await post({ dismiss: "ashby:xero" });
      const saved = JSON.parse(await fs.readFile(path.join(dataDir, "alice", "dismissed_boards.json"), "utf-8"));
      expect(saved).toEqual(["ashby:xero"]);
    });

    it("rejects a dismiss value that is not a board entry", async () => {
      expect((await post({ dismiss: "lever:../x" })).status).toBe(400);
      expect((await post({ dismiss: 5 })).status).toBe(400);
      expect((await post("not json")).status).toBe(400);
    });

    it("returns an empty list when the profile has no jobs file", async () => {
      await fs.rm(path.join(dataDir, "alice", "jobs.csv"));
      expect((await (await route.GET()).json()).boards).toEqual([]);
    });

    it("returns 400 without a profile", async () => {
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      expect((await route.GET()).status).toBe(400);
      expect((await post({ dismiss: "lever:acme" })).status).toBe(400);
    });
  });
});

describe("api-job-analysis", () => {
  const route = __m1;


  const CSV = [
    "job_id,title,company,location,description,job_url,status,status_updated_at",
    "acme-ml-aaaa1111,ML Engineer,Acme,Paris,Build Python models.,https://x.io/1,,",
    "beta-dev-bbbb2222,Developer,Beta,Rome,,https://x.io/2,,",
  ].join("\n");


  const analysis = {
    score: 64,
    summary: "Decent fit.",
    strengths: ["Python"],
    requirements: [{ requirement: "Python", evidence: "Python", verdict: "strong", reasoning: "Named." }],
    gaps: [{ gap: "No Docker", fix: "Add a Docker line." }],
    rewrites: [],
  };


  const RESUME_TEXT = "Jane Doe. Python and SQL engineer.";


  const fetchMock = vi.fn();

  let dataDir: string;


  const get = (jobId: string, tag?: string) =>
    route.GET(
      new Request(`http://localhost/test${tag === undefined ? "" : `?tag=${encodeURIComponent(tag)}`}`) as NextRequest,
      params({ jobId })
    );


  const post = (jobId: string, body: unknown) =>
    route.POST(
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }) as NextRequest,
      params({ jobId })
    );


  function apiReply(text: string) {
    return { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text }] }) };
  }


  beforeEach(async () => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-secret-999");
    vi.stubEnv("ANTHROPIC_MODEL", "");
    vi.stubEnv("LLM_BASE_URL", "");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(apiReply(JSON.stringify(analysis)));
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice", { "jobs.csv": CSV });
    await importText("alice", "backend", RESUME_TEXT);
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await removeDataDir(dataDir);
  });


  describe("GET /api/jobs/[jobId]/analysis", () => {
    it("reports availability, the size to send, and no saved result", async () => {
      const body = await (await get("acme-ml-aaaa1111", "backend")).json();
      expect(body.available).toBe(true);
      expect(body.saved).toBeNull();
      expect(body.stale).toBe(false);
      expect(body.sendChars).toBeGreaterThan(RESUME_TEXT.length);
    });

    it("reports the feature as unavailable without a key", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      expect((await (await get("acme-ml-aaaa1111", "backend")).json()).available).toBe(false);
    });

    it("returns the saved result", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      const body = await (await get("acme-ml-aaaa1111", "backend")).json();
      expect(body.saved.analysis).toEqual(analysis);
      expect(body.saved.tag).toBe("backend");
      expect(body.stale).toBe(false);
    });

    it("marks a saved result as stale when the resume text changes", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      await saveResumeText("alice", "backend", "A different resume about Rust.");
      const body = await (await get("acme-ml-aaaa1111", "backend")).json();
      expect(body.saved).not.toBeNull();
      expect(body.stale).toBe(true);
    });

    it("marks a saved result as stale when the job description changes", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      const csv = CSV.replace("Build Python models.", "Build Rust services.");
      await fs.writeFile(path.join(dataDir, "alice", "jobs.csv"), csv);
      expect((await (await get("acme-ml-aaaa1111", "backend")).json()).stale).toBe(true);
    });

    it("keeps a saved result fresh when the same resume text is imported again", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      await saveResumeText("alice", "backend", RESUME_TEXT);
      expect((await (await get("acme-ml-aaaa1111", "backend")).json()).stale).toBe(false);
    });

    it("returns 400 without a tag and 404 for an unknown tag or job", async () => {
      expect((await get("acme-ml-aaaa1111")).status).toBe(400);
      expect((await get("acme-ml-aaaa1111", "ghost")).status).toBe(404);
      expect((await get("ghost", "backend")).status).toBe(404);
    });

    it("returns 400 for a tag that is not valid", async () => {
      expect((await get("acme-ml-aaaa1111", "../x")).status).toBe(400);
    });

    it("returns 400 instead of 500 when jobId fails the id pattern", async () => {
      await seedProfile(dataDir, "alice", {
        "jobs.csv": CSV + "\nbad.id,Role,Co,Sydney,Details,https://x.io/3,,",
      });
      expect((await get("bad.id", "backend")).status).toBe(400);
      expect((await post("bad.id", { tag: "backend" })).status).toBe(400);
    });
  });


  describe("POST /api/jobs/[jobId]/analysis", () => {
    it("runs the analysis, saves it and returns it", async () => {
      const res = await post("acme-ml-aaaa1111", { tag: "backend" });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.analysis).toEqual(analysis);
      expect(body.tag).toBe("backend");
      expect(body.model).toBe("claude-haiku-5-5");
      expect(typeof body.created_at).toBe("string");
      const [meta] = await listResumes("alice");
      expect(body.resume_version).toBe(meta.version);
      expect(body.resume_hash).toBe(meta.textHash);
      expect(body.job_hash).toBe(hashText("Build Python models."));
      expect((await readAnalysis("alice", "acme-ml-aaaa1111", "backend"))?.analysis).toEqual(analysis);
    });

    it("rejects an analysis that finishes after its resume tag was reused", async () => {
      let release!: () => void;
      const response = new Promise((resolve) => { release = () => resolve(apiReply(JSON.stringify(analysis))); });
      let reached!: () => void;
      const started = new Promise<void>((resolve) => { reached = resolve; });
      fetchMock.mockImplementationOnce(() => {
        reached();
        return response;
      });
      const running = post("acme-ml-aaaa1111", { tag: "backend" });
      await started;
      try {
        await deleteResume("alice", "backend");
        await importText("alice", "backend", RESUME_TEXT);
      } finally {
        release();
      }
      expect((await running).status).toBe(409);
      expect(await readAnalysis("alice", "acme-ml-aaaa1111", "backend")).toBeNull();
    });

    it("preserves the resume and its analysis when trashing the analysis fails", async () => {
      const jobId = "acme-ml-aaaa1111";
      await post(jobId, { tag: "backend" });
      const rename = fs.rename.bind(fs);
      const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
        if (String(from).endsWith(`${jobId}--backend.json`)) throw new Error("analysis move failed");
        return rename(from, to);
      });
      try {
        await expect(deleteResume("alice", "backend")).rejects.toThrow("analysis move failed");
      } finally {
        spy.mockRestore();
      }
      expect((await listResumes("alice")).map((meta) => meta.tag)).toEqual(["backend"]);
      expect(await readAnalysis("alice", jobId, "backend")).not.toBeNull();
    });

    it("sends the job text and the whole resume to the API", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(sent.messages[0].content).toContain("Build Python models.");
      expect(sent.messages[0].content).toContain(RESUME_TEXT);
    });

    it("uses ANTHROPIC_MODEL when set", async () => {
      vi.stubEnv("ANTHROPIC_MODEL", "claude-sonnet-5-5");
      const body = await (await post("acme-ml-aaaa1111", { tag: "backend" })).json();
      expect(body.model).toBe("claude-sonnet-5-5");
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("claude-sonnet-5-5");
    });

    it("replaces an older result on a re-run", async () => {
      await post("acme-ml-aaaa1111", { tag: "backend" });
      fetchMock.mockResolvedValue(apiReply(JSON.stringify({ ...analysis, score: 11 })));
      await post("acme-ml-aaaa1111", { tag: "backend" });
      expect((await readAnalysis("alice", "acme-ml-aaaa1111", "backend"))?.analysis.score).toBe(11);
    });

    it("uses a local OpenAI-compatible endpoint when LLM_BASE_URL is set", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      vi.stubEnv("LLM_BASE_URL", "http://127.0.0.1:8080/v1");
      vi.stubEnv("LLM_MODEL", "qwen3-8b");
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: JSON.stringify(analysis) } }] }),
      });

      const res = await post("acme-ml-aaaa1111", { tag: "backend" });

      expect(res.status).toBe(200);
      expect((await res.json()).model).toBe("qwen3-8b");
      expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:8080/v1/chat/completions");
    });

    it("returns 503 and makes no call without a key", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      const res = await post("acme-ml-aaaa1111", { tag: "backend" });
      expect(res.status).toBe(503);
      expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns 422 for a job without a description", async () => {
      const res = await post("beta-dev-bbbb2222", { tag: "backend" });
      expect(res.status).toBe(422);
      expect((await res.json()).error).toMatch(/description/i);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("returns 404 for an unknown job or tag and 400 for a missing tag", async () => {
      expect((await post("ghost", { tag: "backend" })).status).toBe(404);
      expect((await post("acme-ml-aaaa1111", { tag: "ghost" })).status).toBe(404);
      expect((await post("acme-ml-aaaa1111", {})).status).toBe(400);
      expect((await post("acme-ml-aaaa1111", { tag: "../x" })).status).toBe(400);
    });

    it("returns 502 with the API error and saves nothing", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: { message: "invalid x-api-key" } }) });
      const res = await post("acme-ml-aaaa1111", { tag: "backend" });
      expect(res.status).toBe(502);
      expect((await res.json()).error).toContain("invalid x-api-key");
      expect(await readAnalysis("alice", "acme-ml-aaaa1111", "backend")).toBeNull();
    });

    it("never returns the API key", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: { message: "boom" } }) });
      const text = await (await post("acme-ml-aaaa1111", { tag: "backend" })).text();
      expect(text).not.toContain("sk-test-secret-999");
    });
  });
});

describe("api-jobs-detail", () => {
  const jobsRoute = __m2;

  const jobRoute = __m3;

  const matchRoute = __m4;


  const CSV = [
    "job_id,title,company,location,description,job_url,status,status_updated_at",
    'acme-ml-aaaa1111,ML Engineer,Acme,Paris,"Build Python models.\nUse SQL and Docker.",https://x.io/1,shortlisted,2026-09-01T00:00:00.000Z',
    "beta-dev-bbbb2222,Developer,Beta,Rome,,https://x.io/2,,",
  ].join("\n");


  const req = (url = "http://localhost/test") => new Request(url) as NextRequest;


  let dataDir: string;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice", { "jobs.csv": CSV });
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("GET /api/jobs", () => {
    it("leaves the description out of every row and keeps the other fields", async () => {
      const rows = await (await jobsRoute.GET()).json();
      expect(rows).toHaveLength(2);
      for (const row of rows) expect("description" in row).toBe(false);
      expect(rows[0]).toMatchObject({ job_id: "acme-ml-aaaa1111", title: "ML Engineer", status: "shortlisted" });
    });

    it("hides rows that are marked as duplicates", async () => {
      await seedProfile(dataDir, "alice", {
        "jobs.csv": [
          "job_id,title,company,location,description,job_url,status,status_updated_at,duplicate_of",
          "canonical-1,AI Engineer,Acme,Sydney,,https://x.io/1,,,",
          "duplicate-1,AI Engineer,Acme,Sydney,,https://x.io/2,,,canonical-1",
        ].join("\n"),
      });

      const rows = await (await jobsRoute.GET()).json();

      expect(rows.map((row: { job_id: string }) => row.job_id)).toEqual(["canonical-1"]);
    });
  });


  describe("GET /api/jobs/[jobId]", () => {
    it("returns the row with its description", async () => {
      const res = await jobRoute.GET(req(), params({ jobId: "acme-ml-aaaa1111" }));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.title).toBe("ML Engineer");
      expect(body.description).toBe("Build Python models.\nUse SQL and Docker.");
    });

    it("returns an empty description for an old row without text", async () => {
      const body = await (await jobRoute.GET(req(), params({ jobId: "beta-dev-bbbb2222" }))).json();
      expect(body.description).toBe("");
    });

    it("returns 404 for an unknown job", async () => {
      expect((await jobRoute.GET(req(), params({ jobId: "ghost" }))).status).toBe(404);
    });

    it("returns 400 without an active profile", async () => {
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      setCookies();
      expect((await jobRoute.GET(req(), params({ jobId: "acme-ml-aaaa1111" }))).status).toBe(400);
    });
  });


  describe("GET /api/jobs/[jobId]/match", () => {
    it("ranks the tags for a job that has a description", async () => {
      await importText("alice", "backend", "Python SQL Docker models");
      await importText("alice", "frontend", "React CSS");
      const res = await matchRoute.GET(req(), params({ jobId: "acme-ml-aaaa1111" }));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.hasDescription).toBe(true);
      expect(body.ranking.map((r: { tag: string }) => r.tag)).toEqual(["backend", "frontend"]);
      expect(body.ranking[0].score).toBeGreaterThan(body.ranking[1].score);
      expect(body.ranking[0].matched).toEqual(expect.arrayContaining(["python", "sql", "docker"]));
      expect(body.ranking[1].missing).toEqual(expect.arrayContaining(["python"]));
    });

    it("does not rank the locked copies of a resume", async () => {
      await importText("alice", "backend", "Python SQL Docker models");
      await lockResume("alice", "backend");
      const body = await (await matchRoute.GET(req(), params({ jobId: "acme-ml-aaaa1111" }))).json();
      expect(body.ranking.map((r: { tag: string }) => r.tag)).toEqual(["backend"]);
    });

    it("returns an empty ranking for a job without a description", async () => {
      await importText("alice", "backend", "Python engineer");
      const body = await (await matchRoute.GET(req(), params({ jobId: "beta-dev-bbbb2222" }))).json();
      expect(body).toEqual({ hasDescription: false, ranking: [] });
    });

    it("returns an empty ranking when there are no tags", async () => {
      const body = await (await matchRoute.GET(req(), params({ jobId: "acme-ml-aaaa1111" }))).json();
      expect(body).toEqual({ hasDescription: true, ranking: [] });
    });

    it("returns 404 for an unknown job", async () => {
      expect((await matchRoute.GET(req(), params({ jobId: "ghost" }))).status).toBe(404);
    });
  });
});

describe("api-jobs-log", () => {
  const { GET } = __m5;


  let dataDir: string;

  const A = { job_id: "a", from: "", to: "applied", at: "2026-09-01T00:00:00.000Z" };

  const B = { job_id: "b", from: "", to: "offer", at: "2026-09-02T00:00:00.000Z" };


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alpha", { "status_log.jsonl": JSON.stringify(A) + "\n" });
    await seedProfile(dataDir, "beta", { "status_log.jsonl": JSON.stringify(B) + "\nnot json\n" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("GET /api/jobs/log", () => {
    it("returns the status log of the active profile", async () => {
      setCookies({ active_profile: "beta" });
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([B]);
    });

    it("returns an empty list when the profile has no log", async () => {
      await fs.rm(path.join(dataDir, "alpha", "status_log.jsonl"));
      setCookies({ active_profile: "alpha" });
      expect(await (await GET()).json()).toEqual([]);
    });

    it("returns 400 when there is no active profile", async () => {
      await fs.rm(path.join(dataDir, "alpha"), { recursive: true });
      await fs.rm(path.join(dataDir, "beta"), { recursive: true });
      setCookies();
      expect((await GET()).status).toBe(400);
    });
  });
});

describe("api-jobs-patch", () => {
  const { PATCH } = __m6;

  const { readJobs, writeJobs } = __m7;

  const { readStatusLog } = __m8;

  const { STATUSES } = __m9;


  let dataDir: string;

  let csvFile: string;


  const ROWS = [
    {
      job_id: "a-1",
      title: "Data Scientist",
      company: "Acme, Inc.",
      location: "Hanoi, Vietnam",
      description: 'multi\nline "text"',
      is_remote: "False",
      status: "",
      status_updated_at: "",
    },
    {
      job_id: "b-2",
      title: "ML Engineer",
      company: "Beta",
      location: "Sydney",
      description: "",
      is_remote: "True",
      status: "applied",
      status_updated_at: "2026-09-01T10:00:00.000Z",
    },
    {
      job_id: "c-3",
      title: "AI Engineer",
      company: "Gamma",
      location: "Perth",
      description: "",
      is_remote: "False",
      status: "rejected",
      status_updated_at: "2026-09-02T10:00:00.000Z",
    },
  ];


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "demo");
    csvFile = path.join(dataDir, "demo", "jobs.csv");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await writeJobs(csvFile, ROWS as any);
    setCookies({ active_profile: "demo" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  function patch(jobId: string, body: unknown) {
    return PATCH(jsonRequest("PATCH", body) as NextRequest, params({ jobId }));
  }


  describe("PATCH /api/jobs/[jobId]", () => {
    it.each(STATUSES.flatMap((from) => STATUSES.map((to) => [from, to] as const)))(
      "accepts the transition from %j to %j",
      async (from, to) => {
        expect((await patch("a-1", { status: from })).status).toBe(200);
        const res = await patch("a-1", { status: to });
        expect(res.status).toBe(200);
        expect((await res.json()).status).toBe(to);
      },
    );

    it("sets the status to empty and updates the timestamp", async () => {
      const before = Date.now();
      const res = await patch("b-2", { status: "" });
      expect(res.status).toBe(200);
      const row = (await readJobs(csvFile)).find((j) => j.job_id === "b-2")!;
      expect(row.status).toBe("");
      expect(Date.parse(row.status_updated_at)).toBeGreaterThanOrEqual(before - 1000);
    });

    it("stores a valid status_updated_at from the request (undo)", async () => {
      const res = await patch("c-3", { status: "applied", status_updated_at: "2026-08-15T09:30:00.000Z" });
      expect(res.status).toBe(200);
      const row = (await readJobs(csvFile)).find((j) => j.job_id === "c-3")!;
      expect(row).toMatchObject({ status: "applied", status_updated_at: "2026-08-15T09:30:00.000Z" });
    });

    it("accepts an empty status_updated_at so undo can restore a new job", async () => {
      await patch("a-1", { status: "shortlisted" });
      const res = await patch("a-1", { status: "", status_updated_at: "" });
      expect(res.status).toBe(200);
      const row = (await readJobs(csvFile)).find((j) => j.job_id === "a-1")!;
      expect(row).toMatchObject({ status: "", status_updated_at: "" });
    });

    it("returns 422 for an invalid status_updated_at", async () => {
      for (const bad of ["yesterday", "2026-13-45T00:00:00Z", "2026-09-01", 12345, null]) {
        const res = await patch("b-2", { status: "offer", status_updated_at: bad });
        expect(res.status).toBe(422);
      }
      expect((await readJobs(csvFile)).find((j) => j.job_id === "b-2")!.status).toBe("applied");
    });

    it("returns 422 for an unknown status", async () => {
      for (const bad of ["hired", "Applied", undefined, null, 3]) {
        expect((await patch("a-1", { status: bad })).status).toBe(422);
      }
    });

    it("returns 404 for an unknown job", async () => {
      expect((await patch("zzz", { status: "applied" })).status).toBe(404);
      expect(await readStatusLog("demo")).toEqual([]);
    });

    it("returns 400 when there is no active profile", async () => {
      await fs.rm(path.join(dataDir, "demo"), { recursive: true, force: true });
      setCookies();
      expect((await patch("a-1", { status: "applied" })).status).toBe(400);
    });

    it("keeps other columns and the row order", async () => {
      await patch("b-2", { status: "interview" });
      const rows = await readJobs(csvFile);
      expect(rows.map((j) => j.job_id)).toEqual(["a-1", "b-2", "c-3"]);
      expect(rows[0]).toEqual(ROWS[0]);
      expect(rows[2]).toEqual(ROWS[2]);
      const { status, status_updated_at, ...rest } = rows[1];
      const { status: _s, status_updated_at: _t, ...expectedRest } = ROWS[1];
      expect(status).toBe("interview");
      expect(status_updated_at).not.toBe(ROWS[1].status_updated_at);
      expect(rest).toEqual(expectedRest);
      void _s;
      void _t;
    });

    it("appends one status log line per change with job_id, from, to and at", async () => {
      const res = await patch("b-2", { status: "interview" });
      const stored = (await res.json()).status_updated_at;
      expect(await readStatusLog("demo")).toEqual([
        { job_id: "b-2", from: "applied", to: "interview", at: stored },
      ]);
    });

    it("an undo writes no line and rewrites the job's history to end at the restored stage", async () => {
      await patch("b-2", { status: "interview" });
      await patch("b-2", { status: "applied", status_updated_at: "2026-09-01T10:00:00.000Z" });
      expect(await readStatusLog("demo")).toEqual([
        { job_id: "b-2", from: "", to: "applied", at: "2026-09-01T10:00:00.000Z" },
      ]);
    });
  });
});

describe("api-keywords", () => {
  const route = __m10;


  let dataDir: string;


  const put = (body: unknown) =>
    route.PUT(
      new Request("http://localhost/test", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }) as NextRequest
    );


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    await seedProfile(dataDir, "bob");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("/api/keywords", () => {
    it("returns 404 when the profile has no saved list", async () => {
      const res = await route.GET();
      expect(res.status).toBe(404);
    });

    it("saves the titles to the profile folder, one per line", async () => {
      const res = await put({ keywords: [" AI Engineer ", "", "ML Engineer"] });
      expect(res.status).toBe(200);
      expect((await res.json()).keywords).toEqual(["AI Engineer", "ML Engineer"]);
      const text = await fs.readFile(path.join(dataDir, "alice", "keywords.txt"), "utf-8");
      expect(text).toBe("AI Engineer\nML Engineer\n");
    });

    it("loads what the profile saved", async () => {
      await put({ keywords: ["Data Scientist"] });
      const res = await route.GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ keywords: ["Data Scientist"] });
    });

    it("keeps each profile's list apart", async () => {
      await put({ keywords: ["Alice Role"] });
      setCookies({ active_profile: "bob" });
      expect((await route.GET()).status).toBe(404);
      await put({ keywords: ["Bob Role"] });
      setCookies({ active_profile: "alice" });
      expect(await (await route.GET()).json()).toEqual({ keywords: ["Alice Role"] });
    });

    it("rejects a body that is not a list of strings", async () => {
      expect((await put({ keywords: "AI Engineer" })).status).toBe(400);
      expect((await put({ keywords: [1, 2] })).status).toBe(400);
      expect((await put("not json")).status).toBe(400);
    });

    it("returns 400 without a profile", async () => {
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      expect((await route.GET()).status).toBe(400);
      expect((await put({ keywords: ["x"] })).status).toBe(400);
    });
  });
});

describe("api-profiles-rename", () => {
  const { PATCH } = __m11;


  const FILES: Record<string, string> = {
    "jobs.csv": "job_id,title\na-1,Engineer\n",
    "cv.md": "# CV\n",
    "scrape_config.json": '{"job":["AI Engineer"]}',
    "scrape_history.json": "[]",
    "scrape.log": "log line\n",
    "status_log.jsonl": '{"job_id":"a-1","from":"","to":"applied","at":"2026-09-01T00:00:00.000Z"}\n',
  };


  let dataDir: string;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    setCookies();
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  function rename(oldName: string, newName: unknown) {
    return PATCH(jsonRequest("PATCH", { name: newName }) as NextRequest, params({ name: oldName }));
  }


  async function readAll(dir: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const f of await fs.readdir(dir)) out[f] = await fs.readFile(path.join(dir, f), "utf-8");
    return out;
  }


  async function exists(p: string): Promise<boolean> {
    try {
      await fs.access(p);
      return true;
    } catch {
      return false;
    }
  }


  describe("PATCH /api/profiles/[name]", () => {
    it("renames the folder and keeps every file (jobs.csv, cv, config, history, log, status log)", async () => {
      await seedProfile(dataDir, "old", FILES);
      const res = await rename("old", "new");
      expect(res.status).toBe(200);
      expect((await res.json()).name).toBe("new");
      expect(await exists(path.join(dataDir, "old"))).toBe(false);
      expect(await readAll(path.join(dataDir, "new"))).toEqual(FILES);
    });

    it("moves the active cookie to the new name when the renamed profile was active", async () => {
      await seedProfile(dataDir, "old", FILES);
      setCookies({ active_profile: "old" });
      const res = await rename("old", "new");
      expect(res.status).toBe(200);
      expect((await res.json()).active).toBe("new");
      expect(getCookie("active_profile")).toBe("new");
      expect(cookieSetCalls.at(-1)?.options).toEqual({ httpOnly: true, path: "/", sameSite: "lax" });
    });

    it("leaves the cookie alone when another profile is active", async () => {
      await seedProfile(dataDir, "old", FILES);
      await seedProfile(dataDir, "other");
      setCookies({ active_profile: "other" });
      const res = await rename("old", "new");
      expect(res.status).toBe(200);
      expect((await res.json()).active).toBe("other");
      expect(getCookie("active_profile")).toBe("other");
      expect(cookieSetCalls).toHaveLength(0);
    });

    it("returns 404 for an unknown profile", async () => {
      const res = await rename("ghost", "new");
      expect(res.status).toBe(404);
    });

    it("returns 409 when the new name exists, and leaves both folders unchanged", async () => {
      await seedProfile(dataDir, "old", FILES);
      await seedProfile(dataDir, "taken", { "jobs.csv": "job_id\nb-2\n" });
      const res = await rename("old", "taken");
      expect(res.status).toBe(409);
      expect(await readAll(path.join(dataDir, "old"))).toEqual(FILES);
      expect(await readAll(path.join(dataDir, "taken"))).toEqual({ "jobs.csv": "job_id\nb-2\n" });
    });

    it("returns 422 for an invalid new name", async () => {
      await seedProfile(dataDir, "old", FILES);
      for (const bad of ["", "a/b", "..", "a b", "x".repeat(65), 42]) {
        const res = await rename("old", bad);
        expect(res.status).toBe(422);
      }
      expect(await readAll(path.join(dataDir, "old"))).toEqual(FILES);
    });

    it("returns 422 for an invalid old name such as ..", async () => {
      await seedProfile(dataDir, "old", FILES);
      const res = await rename("..", "new");
      expect(res.status).toBe(422);
      expect(await exists(path.join(dataDir, "new"))).toBe(false);
    });

    it("returns 200 and changes nothing when the new name equals the old name", async () => {
      await seedProfile(dataDir, "old", FILES);
      setCookies({ active_profile: "old" });
      const res = await rename("old", "old");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ name: "old", active: "old" });
      expect(await readAll(path.join(dataDir, "old"))).toEqual(FILES);
      expect(cookieSetCalls).toHaveLength(0);
    });

    it("allows a case-only rename of an existing profile", async () => {
      await seedProfile(dataDir, "alice", FILES);
      setCookies({ active_profile: "alice" });
      const res = await rename("alice", "Alice");
      expect(res.status).toBe(200);
      expect((await res.json()).name).toBe("Alice");
      expect(getCookie("active_profile")).toBe("Alice");
      expect(await fs.readdir(dataDir)).toContain("Alice");
    });

    it("returns 409 instead of 500 when renaming the profile folder fails with EBUSY", async () => {
      await seedProfile(dataDir, "old", FILES);
      const spy = vi.spyOn(fs, "rename").mockRejectedValue(
        Object.assign(new Error("busy"), { code: "EBUSY" })
      );
      try {
        const res = await rename("old", "new");
        expect(res.status).toBe(409);
      } finally {
        spy.mockRestore();
      }
    });
  });
});
