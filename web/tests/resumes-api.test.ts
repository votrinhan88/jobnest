import * as __m0 from "@/app/api/resumes/route";
import * as __m1 from "@/app/api/resumes/[tag]/route";
import * as __m2 from "@/app/api/resumes/[tag]/file/route";
import * as __m3 from "@/app/api/resumes/[tag]/route";
import * as __m4 from "@/app/api/resumes/[tag]/apply/route";
import * as __m5 from "@/app/api/resumes/[tag]/file/route";
import * as __m6 from "@/app/api/resumes/[tag]/jobs/route";
import * as __m7 from "@/app/api/resumes/[tag]/route";
import * as __m8 from "@/app/api/resumes/[tag]/lock/route";
import * as __m9 from "@/app/api/resumes/[tag]/update/route";
import * as __m10 from "@/app/api/resumes/[tag]/propagate/route";
import * as __m11 from "@/app/api/resumes/[tag]/apply/route";
import * as __m12 from "@/app/api/resumes/trash/route";
import * as __m13 from "@/app/api/resumes/trash/[id]/restore/route";
import * as __m14 from "@/app/api/resumes/route";
import * as __m15 from "@/app/api/resume-convert/route";
import fs from "fs/promises";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { deleteResume, importText, listResumes, lockResume, readResumeText, saveResumeText } from "@/server/resumes/library";
import { readAnalysis, writeAnalysis } from "@/server/analysis-store";
import { readSubmitted, writeSubmitted } from "@/server/submitted";
import { makeDataDir, params, removeDataDir, seedProfile, setCookies, tinyPdf } from "@/tests/helpers";

vi.mock("next/headers", async () => (await import("@/tests/helpers")).headersMock);

describe("api-resumes", () => {
  const collection = __m0;

  const item = __m1;

  const file = __m2;


  let dataDir: string;


  const form = (fields: Record<string, string | File>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };

  const upload = (fields: Record<string, string | File>) =>
    collection.POST(new Request("http://localhost/test", { method: "POST", body: form(fields) }) as NextRequest);

  const txt = (name: string, content: string) => new File([content], name, { type: "text/plain" });

  const ctx = (tag: string) => params({ tag });

  const json = (method: string, body: unknown) =>
    new Request("http://localhost/test", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as NextRequest;


  const stamps = { resume_version: 1, resume_hash: "h", job_hash: "j" };

  const analysis = { score: 1, summary: "s", strengths: [], requirements: [], gaps: [], rewrites: [] };


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("POST /api/resumes", () => {
    it("imports an uploaded file under the tag", async () => {
      const res = await upload({ tag: "backend", file: txt("cv.md", "# Jane\nPython") });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tag: "backend", version: 1 });
      expect((await listResumes("alice"))[0]).toMatchObject({ tag: "backend", ext: "md" });
    });

    it("imports pasted text under the tag", async () => {
      const res = await upload({ tag: "pasted", text: "Python and SQL" });
      expect(res.status).toBe(200);
      expect((await listResumes("alice"))[0]).toMatchObject({ tag: "pasted", ext: "txt" });
    });

    it("returns 409 for an existing tag and keeps the resume", async () => {
      await upload({ tag: "a", text: "one" });
      const res = await upload({ tag: "a", text: "two" });
      expect(res.status).toBe(409);
      expect((await res.json()).reason).toBe("exists");
      expect(await listResumes("alice")).toHaveLength(1);
    });

    it("returns 422 for a reserved tag", async () => {
      const res = await upload({ tag: "a-v2", text: "one" });
      expect(res.status).toBe(422);
      expect((await res.json()).reason).toBe("reserved");
    });

    it("returns 400 for a missing or invalid tag and for no file and no text", async () => {
      expect((await upload({ text: "x" })).status).toBe(400);
      expect((await upload({ tag: "Not Valid", text: "x" })).status).toBe(400);
      expect((await upload({ tag: "a" })).status).toBe(400);
    });

    it("returns 415 for an unsupported file type", async () => {
      const res = await upload({ tag: "a", file: txt("cv.docx", "x") });
      expect(res.status).toBe(415);
      expect((await res.json()).error).toMatch(/pdf|tex|md|txt/i);
    });

    it("returns 413 for a file that is too large", async () => {
      const big = new File([new Uint8Array(6 * 1024 * 1024)], "cv.txt");
      expect((await upload({ tag: "a", file: big })).status).toBe(413);
    });

    it("returns 422 for an empty file and for a pdf that cannot be read", async () => {
      expect((await upload({ tag: "a", file: txt("cv.txt", "  ") })).status).toBe(422);
      expect((await upload({ tag: "a", file: txt("cv.pdf", "not a pdf") })).status).toBe(422);
    });

    it("returns 400 without an active profile", async () => {
      setCookies({});
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      expect((await upload({ tag: "a", text: "x" })).status).toBe(400);
    });
  });


  describe("GET /api/resumes", () => {
    it("lists the resumes", async () => {
      await importText("alice", "b", "x");
      await importText("alice", "a", "x");
      const body = await (await collection.GET()).json();
      expect(body.resumes.map((r: { tag: string }) => r.tag)).toEqual(["a", "b"]);
      expect(body.resumes[0]).toMatchObject({ version: 1, ext: "txt" });
    });

    it("returns an empty list when there are none", async () => {
      expect(await (await collection.GET()).json()).toEqual({ resumes: [] });
    });
  });


  describe("GET /api/resumes/[tag]", () => {
    it("returns the details and the text", async () => {
      await importText("alice", "backend", "Python and SQL");
      const body = await (await item.GET(new Request("http://localhost/test") as NextRequest, ctx("backend"))).json();
      expect(body.meta).toMatchObject({ tag: "backend", version: 1 });
      expect(body.text).toBe("Python and SQL");
    });

    it("returns 404 for an unknown or invalid tag", async () => {
      const req = new Request("http://localhost/test") as NextRequest;
      expect((await item.GET(req, ctx("ghost"))).status).toBe(404);
      expect((await item.GET(req, ctx("../x"))).status).toBe(404);
    });
  });


  describe("GET /api/resumes/[tag]/file", () => {
    const get = (tag: string, query = "") =>
      file.GET(new Request(`http://localhost/test${query}`) as NextRequest, ctx(tag));

    it("returns the original bytes inline with the right type", async () => {
      await upload({ tag: "a", file: txt("my cv.md", "# Jane") });
      const res = await get("a");
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("# Jane");
      expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(res.headers.get("content-disposition")).toMatch(/^inline;.*a\.md/);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    });

    it("returns an attachment when download=1", async () => {
      await upload({ tag: "a", file: txt("cv.txt", "x") });
      const res = await get("a", "?download=1");
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
    });

    it("serves a pdf with the pdf type", async () => {
      await upload({ tag: "p", file: new File([tinyPdf("Python engineer")], "cv.pdf", { type: "application/pdf" }) });
      const res = await get("p");
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.headers.get("content-disposition")).toMatch(/^inline;/);
    });

    it("returns 404 for an unknown tag", async () => {
      expect((await get("ghost")).status).toBe(404);
    });
  });


  describe("PATCH /api/resumes/[tag]", () => {
    it("renames the resume and carries its analyses and submitted records along", async () => {
      await importText("alice", "old", "text");
      await writeAnalysis("alice", "job-1", "old", { model: "m", created_at: "t", tag: "old", ...stamps, analysis });
      await lockResume("alice", "old");
      await writeAnalysis("alice", "job-2", "old-v1", { model: "m", created_at: "t", tag: "old-v1", ...stamps, analysis });
      await writeSubmitted("alice", "job-1", { tag: "old", version: 1, textHash: "h" });
      const res = await item.PATCH(json("PATCH", { tag: "new" }), ctx("old"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tag: "new" });
      expect((await listResumes("alice")).map((r) => r.tag).sort()).toEqual(["new", "new-v1"]);
      expect((await readAnalysis("alice", "job-1", "new"))?.tag).toBe("new");
      expect((await readAnalysis("alice", "job-2", "new-v1"))?.tag).toBe("new-v1");
      expect(await readAnalysis("alice", "job-2", "old-v1")).toBeNull();
      expect(await readAnalysis("alice", "job-1", "old")).toBeNull();
      expect((await readSubmitted("alice", "job-1"))?.tag).toBe("new");
    });

    it("returns 404, 409 and 400 for the failure cases", async () => {
      await importText("alice", "a", "x");
      await importText("alice", "b", "x");
      expect((await item.PATCH(json("PATCH", { tag: "c" }), ctx("ghost"))).status).toBe(404);
      expect((await item.PATCH(json("PATCH", { tag: "b" }), ctx("a"))).status).toBe(409);
      expect((await item.PATCH(json("PATCH", { tag: "Bad Tag" }), ctx("a"))).status).toBe(400);
      expect((await item.PATCH(json("PATCH", {}), ctx("a"))).status).toBe(400);
    });
  });


  describe("DELETE /api/resumes/[tag]", () => {
    it("deletes the resume and its analyses", async () => {
      await importText("alice", "gone", "x");
      await writeAnalysis("alice", "job-1", "gone", { model: "m", created_at: "t", tag: "gone", ...stamps, analysis });
      const res = await item.DELETE(new Request("http://localhost/test") as NextRequest, ctx("gone"));
      expect(res.status).toBe(200);
      expect(await listResumes("alice")).toEqual([]);
      expect(await readAnalysis("alice", "job-1", "gone")).toBeNull();
    });

    it("returns 404 for an unknown tag", async () => {
      expect((await item.DELETE(new Request("http://localhost/test") as NextRequest, ctx("ghost"))).status).toBe(404);
    });
  });


  describe("POST /api/resumes with a parent that cannot be locked", () => {
    it("returns 409 lock_failed and creates nothing", async () => {
      await upload({ tag: "a", text: "one" });
      const { lockResume } = await import("@/server/resumes/library");
      await lockResume("alice", "a");
      const file = path.join(dataDir, "alice", "resume-library", "a", "meta.json");
      const stored = JSON.parse(await fs.readFile(file, "utf-8"));
      await fs.writeFile(file, JSON.stringify({ ...stored, textHash: "different" }), "utf-8");
      const res = await upload({ tag: "fork", text: "copy", parent: "a" });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "The parent resume could not be locked.", reason: "lock_failed" });
      expect((await listResumes("alice")).map((r) => r.tag)).toEqual(["a", "a-v1"]);
    });
  });
});

describe("api-resumes-edit", () => {
  const item = __m3;

  const apply = __m4;

  const file = __m5;


  let dataDir: string;


  const ctx = (tag: string) => params({ tag });

  const json = (method: string, body: unknown) =>
    new Request("http://localhost/test", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }) as NextRequest;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("PUT /api/resumes/[tag]", () => {
    it("saves new text and returns the version", async () => {
      await importText("alice", "a", "old");
      const res = await item.PUT(json("PUT", { text: "new text" }), ctx("a"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ version: 1 });
      expect(await readResumeText("alice", "a")).toBe("new text");
    });

    it("returns 404 for an unknown tag and 400 for empty or missing text", async () => {
      await importText("alice", "a", "old");
      expect((await item.PUT(json("PUT", { text: "x" }), ctx("ghost"))).status).toBe(404);
      expect((await item.PUT(json("PUT", { text: " " }), ctx("a"))).status).toBe(400);
      expect((await item.PUT(json("PUT", {}), ctx("a"))).status).toBe(400);
    });
  });


  describe("POST /api/resumes/[tag]/apply", () => {
    it("replaces the original line with the suggestion", async () => {
      await importText("alice", "a", "Line one\nDeveloped ML systems.");
      const res = await apply.POST(
        json("POST", { original: "Developed ML systems.", suggested: "Built ML systems." }),
        ctx("a")
      );
      expect(res.status).toBe(200);
      expect(await readResumeText("alice", "a")).toBe("Line one\nBuilt ML systems.");
      expect((await listResumes("alice"))[0].version).toBe(1);
    });

    it("returns 409 and leaves the text when the line is missing or repeated", async () => {
      await importText("alice", "a", "Z\nZ");
      expect((await apply.POST(json("POST", { original: "Q", suggested: "Y" }), ctx("a"))).status).toBe(409);
      expect((await apply.POST(json("POST", { original: "Z", suggested: "Y" }), ctx("a"))).status).toBe(409);
      expect(await readResumeText("alice", "a")).toBe("Z\nZ");
    });

    it("returns 404 for an unknown tag and 400 for a bad body", async () => {
      await importText("alice", "a", "Z");
      expect((await apply.POST(json("POST", { original: "Z", suggested: "Y" }), ctx("ghost"))).status).toBe(404);
      expect((await apply.POST(json("POST", { original: "Z" }), ctx("a"))).status).toBe(400);
    });
  });


  describe("GET /api/resumes/[tag]/file after an edit", () => {
    it("serves the edited text, not the import", async () => {
      await importText("alice", "a", "old");
      await item.PUT(json("PUT", { text: "edited" }), ctx("a"));
      const res = await file.GET(new Request("http://localhost/test?download=1") as NextRequest, ctx("a"));
      expect(await res.text()).toBe("edited");
    });
  });
});

describe("api-resumes-jobs", () => {
  const route = __m6;


  const CSV = [
    "job_id,title,company,location,description,job_url,status,status_updated_at",
    "acme-ml-aaaa1111,ML Engineer,Acme,Paris,Build Python models.,https://x.io/1,applied,2026-11-01T00:00:00Z",
    "beta-dev-bbbb2222,Developer,Beta,Rome,Build web apps.,https://x.io/2,interview,2026-11-02T00:00:00Z",
    "gamma-ops-cccc3333,SRE,Gamma,Berlin,Run clusters.,https://x.io/3,applied,2026-11-03T00:00:00Z",
  ].join("\n");


  let dataDir: string;


  const get = (tag: string) =>
    route.GET(new Request("http://localhost/test") as NextRequest, params({ tag }));


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice", { "jobs.csv": CSV });
    await importText("alice", "backend", "Python engineer v1");
    await importText("alice", "backend-ml", "ML engineer v1");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  async function attach(jobId: string, tag: string) {
    const item = (await listResumes("alice")).find((resume) => resume.tag === tag)!;
    await writeSubmitted("alice", jobId, item);
  }


  describe("GET /api/resumes/[tag]/jobs", () => {
    it("excludes a replacement snapshot with identical text and version", async () => {
      await lockResume("alice", "backend");
      await attach("acme-ml-aaaa1111", "backend-v1");
      await deleteResume("alice", "backend", { snapshots: true });
      await importText("alice", "backend", "Python engineer v1");
      await lockResume("alice", "backend");
      expect(await (await get("backend")).json()).toEqual({ jobs: [] });
    });

    it("counts every version of the resume tag and ignores other resumes", async () => {
      await lockResume("alice", "backend");
      await saveResumeText("alice", "backend", "Python engineer v2");
      await lockResume("alice", "backend");
      await lockResume("alice", "backend-ml");

      await attach("acme-ml-aaaa1111", "backend-v1");
      await attach("beta-dev-bbbb2222", "backend-v2");
      await attach("gamma-ops-cccc3333", "backend-ml-v1");

      const res = await get("backend");
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        jobs: { jobId: string; title: string; company: string; tag: string; version: number }[];
      };
      expect(body.jobs).toHaveLength(2);
      expect(body.jobs).toEqual(
        expect.arrayContaining([
          { jobId: "acme-ml-aaaa1111", title: "ML Engineer", company: "Acme", tag: "backend-v1", version: 1 },
          { jobId: "beta-dev-bbbb2222", title: "Developer", company: "Beta", tag: "backend-v2", version: 2 },
        ])
      );
    });

    it("includes direct live tag records alongside snapshot records", async () => {
      await attach("acme-ml-aaaa1111", "backend");
      const res = await get("backend");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        jobs: [{ jobId: "acme-ml-aaaa1111", title: "ML Engineer", company: "Acme", tag: "backend", version: 1 }],
      });
    });

    it("skips unknown job ids", async () => {
      await lockResume("alice", "backend");
      await attach("ghost-job-9999", "backend-v1");
      await attach("acme-ml-aaaa1111", "backend-v1");

      const res = await get("backend");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        jobs: [{ jobId: "acme-ml-aaaa1111", title: "ML Engineer", company: "Acme", tag: "backend-v1", version: 1 }],
      });
    });

    it("returns an empty list when no job used the resume", async () => {
      const res = await get("backend");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ jobs: [] });
    });

    it("returns 400 for an invalid tag", async () => {
      const res = await get("Bad Tag");
      expect(res.status).toBe(400);
    });

    it("returns 400 when there is no active profile", async () => {
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      setCookies({});
      const res = await get("backend");
      expect(res.status).toBe(400);
    });
  });
});

describe("api-resumes-lock", () => {
  const item = __m7;

  const lock = __m8;

  const update = __m9;

  const propagate = __m10;

  const apply = __m11;

  const trash = __m12;

  const restore = __m13;


  let dataDir: string;


  const ctx = (tag: string) => params({ tag });

  const req = (method: string, url = "http://localhost/test", body?: unknown) =>
    new Request(url, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }) as NextRequest;

  const tags = async () => (await listResumes("alice")).map((r) => r.tag);


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("POST /api/resumes/[tag]/lock", () => {
    it("creates a snapshot and returns its tag", async () => {
      await importText("alice", "a", "one");
      const res = await lock.POST(req("POST"), ctx("a"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tag: "a-v1", created: true });
      expect(await tags()).toEqual(["a", "a-v1"]);
    });

    it("returns the same tag when nothing changed", async () => {
      await importText("alice", "a", "one");
      await lock.POST(req("POST"), ctx("a"));
      expect(await (await lock.POST(req("POST"), ctx("a"))).json()).toEqual({ tag: "a-v1", created: false });
    });

    it("returns 404 for an unknown tag", async () => {
      expect((await lock.POST(req("POST"), ctx("ghost"))).status).toBe(404);
    });
  });


  describe("locked tags", () => {
    it("answer 409 to a save, an apply and a rename", async () => {
      await importText("alice", "a", "one");
      await lockResume("alice", "a");
      expect((await item.PUT(req("PUT", undefined, { text: "two" }), ctx("a-v1"))).status).toBe(409);
      const applied = await apply.POST(req("POST", undefined, { original: "one", suggested: "two" }), ctx("a-v1"));
      expect(applied.status).toBe(409);
      expect((await item.PATCH(req("PATCH", undefined, { tag: "z" }), ctx("a-v1"))).status).toBe(409);
      expect(await readResumeText("alice", "a-v1")).toBe("one");
    });

    it("answer 422 to a rename to a reserved tag", async () => {
      await importText("alice", "a", "one");
      expect((await item.PATCH(req("PATCH", undefined, { tag: "z-v2" }), ctx("a"))).status).toBe(422);
    });
  });


  describe("POST /api/resumes/[tag]/update", () => {
    const setup = async (fork: string, next: string) => {
      await importText("alice", "a", "a\nb\nc\nd");
      await importText("alice", "fork", fork, "a");
      await saveResumeText("alice", "a", next);
      await lockResume("alice", "a");
    };

    it("merges and returns the new parent", async () => {
      await setup("a\nB\nc\nd", "a\nb\nc\nD");
      const res = await update.POST(req("POST"), ctx("fork"));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ changed: true, version: 2, parent: "a-v2" });
      expect(await readResumeText("alice", "fork")).toBe("a\nB\nc\nD");
    });

    it("returns the number of moved bullets that the merge resolved", async () => {
      await importText("alice", "a", "## Work\n- mv\n- a\n- b\n- c\n- end");
      await importText("alice", "fork", "## Work\n- a\n- b\n- c\n- mv\n- end", "a");
      await saveResumeText("alice", "a", "## Work\n- mv edited\n- a\n- b\n- c\n- end");
      await lockResume("alice", "a");
      const body = await (await update.POST(req("POST"), ctx("fork"))).json();
      expect(body).toMatchObject({ changed: true, moved: 1 });
    });

    it("returns 409 and writes nothing on a conflict", async () => {
      await setup("a\nOURS\nc\nd", "a\nTHEIRS\nc\nd");
      const res = await update.POST(req("POST"), ctx("fork"));
      expect(res.status).toBe(409);
      expect((await res.json()).reason).toBe("conflict");
      expect(await readResumeText("alice", "fork")).toBe("a\nOURS\nc\nd");
    });

    it("returns the conflicts with base, ours and theirs lines on 409", async () => {
      await setup("a\nOURS\nc\nd", "a\nTHEIRS\nc\nd");
      const body = await (await update.POST(req("POST"), ctx("fork"))).json();
      expect(body.error).toBe("Both versions changed the same lines. The resume stays as it is.");
      expect(body.conflicts).toEqual([{ base: ["b"], ours: ["OURS"], theirs: ["THEIRS"], line: 2 }]);
    });

    it("returns 404 for an unknown tag and 422 for a resume with no parent", async () => {
      await importText("alice", "a", "one");
      expect((await update.POST(req("POST"), ctx("ghost"))).status).toBe(404);
      expect((await update.POST(req("POST"), ctx("a"))).status).toBe(422);
    });

    it("returns 409 for a locked tag", async () => {
      await importText("alice", "a", "one");
      await lockResume("alice", "a");
      expect((await update.POST(req("POST"), ctx("a-v1"))).status).toBe(409);
    });
  });


  describe("POST /api/resumes/[tag]/propagate", () => {
    it("locks the base, updates the clean forks and lists the blocked ones", async () => {
      await importText("alice", "a", "a\nb\nc\nd\ne\nf");
      await importText("alice", "f1", "a\nB\nc\nd\ne\nf", "a");
      await importText("alice", "f2", "a\nb\nc\nd\ne\nF", "a");
      await saveResumeText("alice", "a", "a\nOTHER\nc\nd\ne\nf");
      const res = await propagate.POST(req("POST"), ctx("a"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ locked: "a-v2", updated: ["f2"], unchanged: [], blocked: [{ tag: "f1" }] });
      expect(await readResumeText("alice", "f2")).toBe("a\nOTHER\nc\nd\ne\nF");
    });

    it("returns 404 for an unknown tag, 409 for a locked tag and 400 for a bad tag", async () => {
      await importText("alice", "a", "one");
      await lockResume("alice", "a");
      expect((await propagate.POST(req("POST"), ctx("ghost"))).status).toBe(404);
      expect((await propagate.POST(req("POST"), ctx("a-v1"))).status).toBe(409);
      expect((await propagate.POST(req("POST"), ctx("../x"))).status).toBe(400);
    });
  });


  describe("DELETE /api/resumes/[tag] with snapshots", () => {
    it("lists the forks that become roots", async () => {
      await importText("alice", "a", "one");
      await importText("alice", "fork", "two", "a");
      const res = await item.DELETE(req("DELETE", "http://localhost/test?snapshots=true"), ctx("a"));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, orphaned: ["fork"] });
      expect(await tags()).toEqual(["fork"]);
    });

    it("keeps the snapshots without the query", async () => {
      await importText("alice", "a", "one");
      await lockResume("alice", "a");
      const res = await item.DELETE(req("DELETE"), ctx("a"));
      expect(await res.json()).toMatchObject({ ok: true, orphaned: [] });
      expect(await tags()).toEqual(["a-v1"]);
    });
  });


  it("returns all folders trashed by the forks query", async () => {
    await importText("alice", "a", "one");
    await importText("alice", "fork", "two", "a");
    await lockResume("alice", "fork");
    const res = await item.DELETE(req("DELETE", "http://localhost/test?forks=true"), ctx("a"));
    expect(await res.json()).toMatchObject({ ok: true, orphaned: [], removedTags: ["a", "fork", "fork-v1"] });
    expect(await tags()).toEqual(["a-v1"]);
  });


  it("returns a fresh cascade when the confirmed removal set is stale", async () => {
    await importText("alice", "base", "base");
    await importText("alice", "fork", "fork", "base");
    const res = await item.DELETE(req("DELETE", "http://localhost/test?forks=true", {
      removedTags: ["base"],
    }), ctx("base"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: "changed", removedTags: ["base", "fork"] });
    expect(await tags()).toEqual(["base", "base-v1", "fork"]);
  });


  describe("recycle bin routes", () => {
    it("lists the entries and restores one", async () => {
      await importText("alice", "a", "one");
      await item.DELETE(req("DELETE"), ctx("a"));
      const listed = await (await trash.GET()).json();
      expect(listed.entries).toHaveLength(1);
      expect(listed.entries[0].tags).toEqual(["a"]);

      const res = await restore.POST(req("POST"), params({ id: listed.entries[0].id }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tags: ["a"] });
      expect(await tags()).toEqual(["a"]);
      expect((await (await trash.GET()).json()).entries).toEqual([]);
    });

    it("returns 404 for an unknown entry", async () => {
      expect((await restore.POST(req("POST"), params({ id: "nope" }))).status).toBe(404);
    });
  });


  describe("DELETE /api/resumes/[tag]/lock", () => {
    it("removes the newest snapshot that matches the live text", async () => {
      await importText("alice", "a", "one");
      await lock.POST(req("POST"), ctx("a"));
      const res = await lock.DELETE(req("DELETE"), ctx("a"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tag: "a-v1" });
      expect(await tags()).toEqual(["a"]);
      expect(await readResumeText("alice", "a")).toBe("one");
    });

    it("returns 404 when no snapshot matches the live text", async () => {
      await importText("alice", "a", "one");
      await lock.POST(req("POST"), ctx("a"));
      await saveResumeText("alice", "a", "two");
      expect((await lock.DELETE(req("DELETE"), ctx("a"))).status).toBe(404);
      expect(await tags()).toEqual(["a", "a-v1"]);
    });

    it("returns 404 for an unknown tag", async () => {
      expect((await lock.DELETE(req("DELETE"), ctx("ghost"))).status).toBe(404);
    });

    it("removes a snapshot that is named directly", async () => {
      await importText("alice", "a", "one");
      await lock.POST(req("POST"), ctx("a"));
      await saveResumeText("alice", "a", "two");
      expect((await lock.DELETE(req("DELETE"), ctx("a-v1"))).status).toBe(200);
      expect(await tags()).toEqual(["a"]);
    });

    it("returns 409 when a fork has the snapshot as parent", async () => {
      await importText("alice", "a", "one");
      await importText("alice", "f", "one", "a");
      const res = await lock.DELETE(req("DELETE"), ctx("a"));
      expect(res.status).toBe(409);
      expect((await res.json()).reason).toBe("in_use");
      expect(await tags()).toContain("a-v1");
    });
  });


  describe("DELETE /api/resumes/[tag]/lock version rule", () => {
    const history = async () => {
      await importText("alice", "a", "text 1");
      await lock.POST(req("POST"), ctx("a"));
      await saveResumeText("alice", "a", "text 2");
      await lock.POST(req("POST"), ctx("a"));
    };
    const version = async () => (await listResumes("alice")).find((r) => r.tag === "a")?.version;

    it("lowers the live version to newest remaining + 1 after an unlock by live tag", async () => {
      await history();
      expect(await version()).toBe(2);
      await lock.DELETE(req("DELETE"), ctx("a"));
      expect(await version()).toBe(2);
      await lock.DELETE(req("DELETE"), ctx("a-v1"));
      expect(await version()).toBe(1);
    });

    it("gives -v1 again when no snapshot remains", async () => {
      await history();
      await lock.DELETE(req("DELETE"), ctx("a-v1"));
      await lock.DELETE(req("DELETE"), ctx("a-v2"));
      expect(await version()).toBe(1);
      expect(await (await lock.POST(req("POST"), ctx("a"))).json()).toEqual({ tag: "a-v1", created: true });
    });
  });
});

describe("api-resumes-merge", () => {
  let dataDir: string;


  const ctx = (tag: string) => params({ tag });

  const req = (method: string, body?: unknown) =>
    new Request("http://localhost/test", {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }) as NextRequest;


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  async function setupConflict() {
    await importText("alice", "a", "a\nb\nc");
    await importText("alice", "fork", "a\nOURS\nc", "a");
    await saveResumeText("alice", "a", "a\nTHEIRS\nc");
    await lockResume("alice", "a");
  }


  describe("GET /api/resumes/[tag]/merge", () => {
    it("returns template, forkHash and parentTag for a conflicting fork", async () => {
      const mergeRoute = await import("@/app/api/resumes/[tag]/merge/route");
      await setupConflict();
      const res = await mergeRoute.GET(req("GET"), ctx("fork"));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        tag: "fork",
        baseTag: "a-v1",
        parentTag: "a-v2",
      });
      expect(typeof body.forkHash).toBe("string");
      expect(body.template.conflicts).toHaveLength(1);
    });

    it("returns 400, 404, 409 and 422 with clear reasons", async () => {
      const mergeRoute = await import("@/app/api/resumes/[tag]/merge/route");
      await importText("alice", "a", "a\nb\nc");
      await importText("alice", "fork", "a\nB\nc", "a");

      expect((await mergeRoute.GET(req("GET"), ctx("../bad"))).status).toBe(400);
      expect((await mergeRoute.GET(req("GET"), ctx("ghost"))).status).toBe(404);

      const lockedRes = await mergeRoute.GET(req("GET"), ctx("a-v1"));
      expect(lockedRes.status).toBe(409);
      expect((await lockedRes.json()).reason).toBe("locked");

      const noParentRes = await mergeRoute.GET(req("GET"), ctx("a"));
      expect(noParentRes.status).toBe(422);
      expect((await noParentRes.json()).reason).toBe("no_parent");

      const cleanRes = await mergeRoute.GET(req("GET"), ctx("fork"));
      expect(cleanRes.status).toBe(409);
      expect((await cleanRes.json()).reason).toBe("no_conflicts");
    });
  });


  describe("POST /api/resumes/[tag]/resolve", () => {
    it("applies picks, creates snapshot, updates text and repins parent", async () => {
      const mergeRoute = await import("@/app/api/resumes/[tag]/merge/route");
      const resolveRoute = await import("@/app/api/resumes/[tag]/resolve/route");
      await setupConflict();
      const prep = await (await mergeRoute.GET(req("GET"), ctx("fork"))).json();

      const res = await resolveRoute.POST(
        req("POST", {
          forkHash: prep.forkHash,
          parentTag: prep.parentTag,
          picks: [{ id: prep.template.conflicts[0].id, pick: "parent" }],
        }),
        ctx("fork")
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ changed: true, version: 2, parent: "a-v2", moved: 0 });
      expect(await readResumeText("alice", "fork")).toBe("a\nTHEIRS\nc");
      expect(await readResumeText("alice", "fork-v1")).toBe("a\nOURS\nc");
      expect((await listResumes("alice")).find((r) => r.tag === "fork")?.parent).toBe("a-v2");
    });

    it("accepts whole-document text and returns 409 stale or 422 invalid_pick on errors", async () => {
      const mergeRoute = await import("@/app/api/resumes/[tag]/merge/route");
      const resolveRoute = await import("@/app/api/resumes/[tag]/resolve/route");
      await setupConflict();
      const prep = await (await mergeRoute.GET(req("GET"), ctx("fork"))).json();

      const badPick = await resolveRoute.POST(
        req("POST", { forkHash: prep.forkHash, parentTag: prep.parentTag, picks: [] }),
        ctx("fork")
      );
      expect(badPick.status).toBe(422);
      expect((await badPick.json()).reason).toBe("invalid_pick");

      const stale = await resolveRoute.POST(
        req("POST", { forkHash: "wrong-hash", parentTag: prep.parentTag, document: "a\nX\nc" }),
        ctx("fork")
      );
      expect(stale.status).toBe(409);
      expect((await stale.json()).reason).toBe("stale");

      const okDoc = await resolveRoute.POST(
        req("POST", { forkHash: prep.forkHash, parentTag: prep.parentTag, document: "a\nWHOLE\nc" }),
        ctx("fork")
      );
      expect(okDoc.status).toBe(200);
      expect(await readResumeText("alice", "fork")).toBe("a\nWHOLE\nc");
    });

    it("returns 400 on malformed JSON or missing active profile", async () => {
      const resolveRoute = await import("@/app/api/resumes/[tag]/resolve/route");
      const badJson = new Request("http://localhost/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      }) as NextRequest;
      expect((await resolveRoute.POST(badJson, ctx("fork"))).status).toBe(400);
    });
  });
});

describe("api-resumes-parent", () => {
  const collection = __m14;


  let dataDir: string;


  const upload = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return collection.POST(new Request("http://localhost/test", { method: "POST", body: data }) as NextRequest);
  };


  beforeEach(async () => {
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice");
    setCookies({ active_profile: "alice" });
    await importText("alice", "base", "Jane");
  });


  afterEach(async () => {
    await removeDataDir(dataDir);
  });


  describe("POST /api/resumes with a parent", () => {
    it("stores the parent of a fork", async () => {
      expect((await upload({ tag: "fork", text: "Jane 2", parent: "base" })).status).toBe(200);
      expect((await listResumes("alice")).find((r) => r.tag === "fork")?.parent).toBe("base-v1");
    });

    it("saves a resume with an unknown parent as a root", async () => {
      expect((await upload({ tag: "fork", text: "Jane 2", parent: "ghost" })).status).toBe(200);
      expect((await listResumes("alice")).find((r) => r.tag === "fork")?.parent).toBeUndefined();
    });
  });
});

describe("api-resume-convert", () => {
  const route = __m15;


  const fetchMock = vi.fn();

  let dataDir: string;


  const post = (body: unknown) =>
    route.POST(
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }) as NextRequest
    );


  beforeEach(async () => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-secret-999");
    vi.stubEnv("ANTHROPIC_MODEL", "");
    vi.stubEnv("LLM_BASE_URL", "");
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValue(Response.json({ content: [{ type: "text", text: "# Jane\n\n## Skills" }] }));
    dataDir = await makeDataDir();
    await seedProfile(dataDir, "alice", {});
    setCookies({ active_profile: "alice" });
  });


  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await removeDataDir(dataDir);
  });


  describe("GET /api/resume-convert", () => {
    it("reports whether a model is set up", async () => {
      expect((await (await route.GET()).json()).available).toBe(true);
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      expect((await (await route.GET()).json()).available).toBe(false);
    });
  });


  describe("POST /api/resume-convert", () => {
    it("returns the converted text", async () => {
      const res = await post({ text: "Jane\nSkills" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ text: "# Jane\n\n## Skills" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects a missing or empty text without calling the model", async () => {
      expect((await post({})).status).toBe(400);
      expect((await post({ text: "  " })).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers 503 when no model is set up", async () => {
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      expect((await post({ text: "x" })).status).toBe(503);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("answers 502 with the model error and never shows the key", async () => {
      fetchMock.mockResolvedValue(Response.json({ error: { message: "bad key sk-test-secret-999" } }, { status: 401 }));
      const res = await post({ text: "x" });
      expect(res.status).toBe(502);
      expect(JSON.stringify(await res.json())).not.toContain("sk-test-secret-999");
    });

    it("answers 400 without an active profile", async () => {
      setCookies({});
      await removeDataDir(dataDir);
      dataDir = await makeDataDir();
      expect((await post({ text: "x" })).status).toBe(400);
    });
  });
});
