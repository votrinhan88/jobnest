import fs, { writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getTool } from "@/mcp/registry";
import { JobNestMcpServer } from "@/mcp/server";
import { createCoverLetter, saveCoverLetterText } from "@/server/cover-letters/library";
import { resumeLibraryItemDir, submittedCoverLettersPath } from "@/server/profile-paths";
import { readMeta, writeMeta } from "@/server/resumes/meta-store";
import { importText } from "@/server/resumes/library";
import { readStatusLog } from "@/server/status-log";
import { makeDataDir, removeDataDir, seedProfile } from "./helpers";

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
  await seedProfile(dir, "work", {
    "jobs.csv": "job_id,title,company,location,status,description,duplicate_of\nj1,Engineer,Acme,,applied,Python Docker,\nj2,Analyst,Beta,,,,\nj3,Engineer,Acme,,applied,,j1\n",
  });
});

afterEach(async () => {
  await removeDataDir(dir);
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const tool = getTool(name);
  expect(tool, name).toBeDefined();
  return tool!.handler(args, {});
}

it("freezes both documents and supports clearing just one", async () => {
  await importText("work", "backend", "Python");
  await createCoverLetter("work", "acme", "Letter");
  await expect(call("attach_documents", {
    job_id: "j1", resume_tag: "backend", cover_letter_tag: "missing",
  })).rejects.toMatchObject({ code: "not_found" });
  await expect(call("get_job", { job_id: "j1" })).resolves.toMatchObject({ submitted: null });
  await expect(call("attach_documents", {
    job_id: "j1", resume_tag: "backend", cover_letter_tag: "../acme",
  })).rejects.toMatchObject({ code: "invalid_tag" });
  await call("attach_documents", { job_id: "j1", resume_tag: "backend", cover_letter_tag: "acme" });
  await expect(call("get_job", { job_id: "j1" })).resolves.toMatchObject({
    submitted: { tag: "backend-v1", version: 1 },
    submittedCoverLetter: { tag: "acme", version: 1 },
  });
  await call("attach_documents", { job_id: "j1", resume_tag: null });
  await expect(call("get_job", { job_id: "j1" })).resolves.toMatchObject({
    submitted: null, submittedCoverLetter: { tag: "acme" },
  });
});

it.each([false, true])("restores the resume after a failed cover letter write (existing resume: %s)", async (hasResume) => {
  await importText("work", "backend", "Original resume");
  await importText("work", "new-resume", "New resume");
  await createCoverLetter("work", "acme", "Original letter");
  await createCoverLetter("work", "new-letter", "New letter");
  await call("attach_documents", { job_id: "j1", cover_letter_tag: "acme" });
  if (hasResume) await call("attach_documents", { job_id: "j1", resume_tag: "backend" });
  const before = await call("get_job", { job_id: "j1" });

  const rename = fs.rename;
  const failure = new Error("Injected cover letter index write failure");
  const renameMock = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
    if (to === submittedCoverLettersPath("work")) throw failure;
    await rename(from, to);
  });
  try {
    await expect(call("attach_documents", {
      job_id: "j1", resume_tag: "new-resume", cover_letter_tag: "new-letter",
    })).rejects.toBe(failure);
  } finally {
    renameMock.mockRestore();
  }

  await expect(call("get_job", { job_id: "j1" })).resolves.toEqual(before);
});

it("returns ranked live resumes and keyword gaps", async () => {
  await importText("work", "backend", "Python");
  await expect(call("get_resume_fit", { job_id: "j1" })).resolves.toMatchObject({
    hasDescription: true,
    ranking: [{ tag: "backend", score: 50, matched: ["python"], missing: ["docker"] }],
  });
  await expect(call("get_resume_fit", { job_id: "j2" })).resolves.toMatchObject({
    hasDescription: false, ranking: [],
  });
});

it("adds a manual job and records its initial status", async () => {
  await expect(call("add_job", { title: " Engineer ", company: "Beta", url: "https://example.com/job", status: "applied" }))
    .resolves.toMatchObject({ job: { job_id: expect.stringMatching(/^beta-engineer-/), title: "Engineer",
      job_url: "https://example.com/job", status: "applied", site: "manual" } });
  expect(await readStatusLog("work")).toEqual([expect.objectContaining({ from: "", to: "applied" })]);
});

it.each<[string, Record<string, unknown>]>([
  ["search_jobs", { status: "unknown" }], ["search_jobs", { limit: 0 }],
  ["search_jobs", { limit: 1.5 }], ["search_jobs", { limit: "2" }],
  ["search_jobs", { query: 42 }], ["search_jobs", { site: false }],
  ["search_jobs", { include_description: "true" }], ["search_jobs", { typo: true }],
  ["list_profiles", { extra: true }], ["list_resumes", { include_snapshots: "yes" }],
  ["get_job", { job_id: "j1", profile: false }], ["get_job", {}],
  ["attach_documents", { job_id: "j1", resume_tag: 2 }],
  ["list_cover_letters", { job_id: 123 }],
  ["create_cover_letter", { tag: "new-one", text: 42 }],
  ["save_cover_letter", { tag: "missing", text: null }],
])("%s rejects invalid dispatch arguments %j", async (name, args) => {
  const result = await new JobNestMcpServer().handleMessage({
    jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args },
  });
  expect(result?.result).toMatchObject({
    isError: true, content: [{ text: expect.stringContaining('"error":"invalid_argument"') }],
  });
});

it.each([
  { resume_tag: "backend" }, { cover_letter_tag: "acme" },
  { resume_tag: "backend", cover_letter_tag: "acme" },
])("reports actual changes when attaching and clearing %j", async (tags) => {
  await importText("work", "backend", "Resume");
  await createCoverLetter("work", "acme", "Letter");
  const attach = (fields: Record<string, unknown>) => call("attach_documents", { job_id: "j1", ...fields });
  const clear = Object.fromEntries(Object.keys(tags).map((key) => [key, null]));
  const changed = {
    changed: true,
    resume: { changed: "resume_tag" in tags },
    cover_letter: { changed: "cover_letter_tag" in tags },
  };
  const unchanged = { changed: false, resume: { changed: false }, cover_letter: { changed: false } };
  await expect(attach(tags)).resolves.toMatchObject(changed);
  await expect(attach(tags)).resolves.toMatchObject(unchanged);
  await expect(attach(clear)).resolves.toMatchObject(changed);
  await expect(attach(clear)).resolves.toMatchObject(unchanged);
});

it.each([{}, { url: "https://example.com/job" }])("reuses a manual job with the same identity %j", async (identity) => {
  const input = { title: "Engineer", company: "Beta", ...identity };
  const first = await call("add_job", { ...input, status: "applied" });
  expect(first).toMatchObject({ existing: false });
  const second = await call("add_job", { ...input, status: "skipped" });
  expect(second).toMatchObject({ ...first as object, existing: true });
  expect(await readStatusLog("work")).toHaveLength(1);
  await expect(call("search_jobs", { query: "Engineer", include_archived: true }))
    .resolves.toMatchObject({ total: 2 });
});

it.each(["read_cover_letter", "export_cover_letter"])("%s reads the unarchived current version", async (tool) => {
  await createCoverLetter("work", "acme", "Original letter");
  await expect(call(tool, { tag: "acme", version: 1 })).resolves.toMatchObject({
    version: 1, text: "Original letter",
  });
  await call("lock_cover_letter", { tag: "acme" });
  await saveCoverLetterText("work", "acme", "Updated letter");
  await expect(call(tool, { tag: "acme", version: 2 })).resolves.toMatchObject({
    version: 2, text: "Updated letter",
  });
});

it.each([
  { args: { text: " \n\t" }, code: "invalid_argument" },
  { args: { job_id: "missing" }, code: "not_found" },
  { args: { resume_tag: "missing" }, code: "not_found" },
])("rejects invalid cover letter creation arguments $args", async ({ args, code }) => {
  await expect(call("create_cover_letter", { tag: "acme", text: "Letter", ...args }))
    .rejects.toMatchObject({ code });
  await expect(call("list_cover_letters")).resolves.toMatchObject({ coverLetters: [] });
});

it("returns already_running for a profile with a held scrape lock", async () => {
  await seedProfile(dir, "work", { "jobs.csv.scrape.lock": String(process.pid) });
  await expect(call("run_scrape", { job: "engineer", location: "Sydney" }))
    .resolves.toMatchObject({ started: false, reason: "already_running" });
});

it("reports persisted scrape progress", async () => {
  await seedProfile(dir, "work", { "scrape_progress.json": '{"pairs_done":2,"pairs_total":3}' });
  await expect(call("scrape_status")).resolves.toMatchObject({ pairs_done: 2, pairs_total: 3 });
});

it("lists canonical tracked jobs with document versions and changes", async () => {
  await importText("work", "backend", "Python");
  await createCoverLetter("work", "acme", "Letter");
  await call("attach_documents", { job_id: "j1", resume_tag: "backend", cover_letter_tag: "acme" });
  await saveCoverLetterText("work", "acme", "Updated letter");
  await expect(call("list_applications", { status: "applied" })).resolves.toMatchObject({
    applications: [{
      job_id: "j1",
      resume: { tag: "backend-v1", version: 1, changed: false },
      cover_letter: { tag: "acme", version: 1, changed: true },
    }],
  });
});

it("exports the selected resume snapshot instead of the current text", async () => {
  await importText("work", "backend", "Original resume");
  await call("lock_resume", { tag: "backend" });
  await call("save_resume_text", { tag: "backend", text: "Updated resume" });
  await expect(call("export_resume", { tag: "backend", version: 1 })).resolves.toMatchObject({
    tag: "backend-v1", version: 1, text: "Original resume", filename: "backend-v1.txt",
  });
  await expect(call("export_resume", { tag: "backend", version: 99 }))
    .rejects.toMatchObject({ code: "not_found" });
});

it("exports frozen cover letter Markdown with the display filename", async () => {
  await createCoverLetter("work", "acme", "**Original letter**", { refCode: "ACME / 123" });
  await call("lock_cover_letter", { tag: "acme" });
  await saveCoverLetterText("work", "acme", "Updated letter");
  await expect(call("export_cover_letter", { tag: "acme", version: 1 })).resolves.toMatchObject({
    tag: "acme", version: 1, text: "**Original letter**", filename: "Cover-Letter-acme.md",
  });
});

it("includes the original PDF only while it represents the selected resume", async () => {
  await importText("work", "backend", "Extracted text");
  const meta = await readMeta("work", "backend");
  expect(meta).not.toBeNull();
  const bytes = Buffer.from("%PDF-1.7 synthetic");
  await writeFile(path.join(resumeLibraryItemDir("work", "backend"), "original.pdf"), bytes);
  await writeMeta("work", { ...meta!, ext: "pdf" });

  await expect(call("export_resume", { tag: "backend" })).resolves.toMatchObject({
    text: "Extracted text",
    pdf: { filename: "backend.pdf", base64: bytes.toString("base64") },
  });
  await call("save_resume_text", { tag: "backend", text: "Edited resume" });
  const edited = await call("export_resume", { tag: "backend" });
  expect(edited).toMatchObject({ text: "Edited resume", filename: "backend.md" });
  expect(edited).not.toHaveProperty("pdf");
});
