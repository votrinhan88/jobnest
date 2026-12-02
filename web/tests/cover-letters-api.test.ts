import * as submission from "@/app/api/jobs/[jobId]/cover-letter/route";
import * as version from "@/app/api/cover-letters/[tag]/versions/[version]/route";
import * as lock from "@/app/api/cover-letters/[tag]/lock/route";
import * as detail from "@/app/api/cover-letters/[tag]/route";
import * as collection from "@/app/api/cover-letters/route";
import path from "path";
import fs from "fs/promises";
import { coverLetterItemDir } from "@/server/profile-paths";
import * as trash from "@/app/api/cover-letter-trash/route";
import * as restore from "@/app/api/cover-letter-trash/[id]/restore/route";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { jobsCsv, makeDataDir, params, removeDataDir, seedProfile, setCookies } from "./helpers";

vi.mock("next/headers", async () => (await import("./helpers")).headersMock);

const item = params({ tag: "letter" });
const job = params({ jobId: "job-1" });

function request(method = "GET", body?: unknown, query = "") {
  return new Request("http://localhost/test" + query, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as NextRequest;
}

let dir: string;
beforeEach(async () => {
  dir = await makeDataDir();
  await seedProfile(dir, "alice", {
    "jobs.csv": jobsCsv(["job-1,Engineer,Acme,Sydney,false,2026-01-01,https://example.com/job,,"]),
  });
  setCookies({ active_profile: "alice" });
});
afterEach(async () => { await removeDataDir(dir); });

it("revalidates cheaply and detects a direct text edit", async () => {
  await collection.POST(request("POST", { tag: "letter", text: "Draft" }));
  const first = await detail.GET(request(), item);
  const etag = first.headers.get("ETag");
  expect(etag).toBeTruthy();
  const conditional = new Request(request(), { headers: { "If-None-Match": etag! } });
  expect((await detail.GET(conditional, item)).status).toBe(304);
  await fs.writeFile(path.join(coverLetterItemDir("alice", "letter"), "text.md"), "External edit");
  const changed = await detail.GET(conditional, item);
  expect(changed.headers.get("ETag")).not.toBe(etag);
  expect(await changed.json()).toMatchObject({ text: "External edit" });
});

it("creates, filters, reads, updates, renames and deletes a letter", async () => {
  const create = request("POST", { tag: "letter", text: "Draft", jobId: "job-1" });
  expect((await collection.POST(create)).status).toBe(201);
  expect(await (await collection.GET(request("GET", undefined, "?jobId=job-1"))).json()).toMatchObject([{ tag: "letter" }]);
  expect(await (await collection.GET(request("GET", undefined, "?jobId=other"))).json()).toEqual([]);
  expect(await (await detail.GET(request(), item)).json()).toMatchObject({ meta: { tag: "letter" }, text: "Draft" });
  expect((await detail.PUT(request("PUT", { text: "Updated" }), item)).status).toBe(200);
  expect((await detail.PATCH(request("PATCH", { tag: "renamed", format: "selection-criteria" }), item)).status).toBe(200);
  const renamed = params({ tag: "renamed" });
  expect(await (await detail.GET(request(), renamed)).json()).toMatchObject({ meta: { format: "selection-criteria" }, text: "Updated" });
  expect((await detail.DELETE(request("DELETE"), renamed)).status).toBe(200);
  expect((await detail.GET(request(), renamed)).status).toBe(404);
});

it("rejects invalid payloads, unsafe paths, missing profiles and duplicates", async () => {
  const create = () => request("POST", { tag: "letter", text: "Draft" });
  expect((await collection.POST(request("POST", { tag: "../bad", text: "Draft" }))).status).toBe(400);
  expect((await collection.POST(new Request("http://localhost", { method: "POST", body: "{" }) as NextRequest)).status).toBe(400);
  expect((await collection.POST(create())).status).toBe(201);
  expect((await collection.POST(create())).status).toBe(409);
  expect((await detail.PUT(request("PUT", { text: 12 }), item)).status).toBe(400);
  expect((await detail.PATCH(request("PATCH", { format: "invalid" }), item)).status).toBe(400);
  expect((await detail.GET(request(), params({ tag: "../bad" }))).status).toBe(400);
  process.env.JOBNEST_DATA_DIR = path.join(dir, "empty");
  expect((await collection.GET(request())).status).toBe(400);
});

it("locks and reads frozen versions and rejects invalid version parameters", async () => {
  expect((await lock.POST(request("POST"), item)).status).toBe(404);
  await collection.POST(request("POST", { tag: "letter", text: "Draft" }));
  expect((await lock.POST(request("POST"), item)).status).toBe(200);
  const frozen = params({ tag: "letter", version: "1" });
  expect(await (await version.GET(request(), frozen)).json()).toEqual({ version: 1, text: "Draft" });
  expect((await version.GET(request(), params({ tag: "letter", version: "1e0" }))).status).toBe(400);
  expect((await lock.DELETE(request("DELETE"), item)).status).toBe(200);
  expect((await version.GET(request(), frozen)).status).toBe(404);
});

it("attaches the current version for a known job and blocks unlock and deletion while pinned", async () => {
  expect(await (await submission.GET(request(), job)).json()).toEqual({ submitted: null, changed: false });
  await collection.POST(request("POST", { tag: "letter", text: "Draft" }));
  expect((await submission.GET(request(), params({ jobId: "missing" }))).status).toBe(404);
  expect((await submission.PUT(request("PUT", { tag: "missing" }), job)).status).toBe(404);
  expect((await submission.PUT(request("PUT", { tag: null }), job)).status).toBe(400);
  expect((await submission.PUT(request("PUT", { tag: "letter" }), job)).status).toBe(200);
  const pinned = await lock.DELETE(request("DELETE", undefined, "?version=1"), item);
  expect(pinned.status).toBe(409);
  expect(await pinned.json()).toMatchObject({ reason: "in_use" });
  expect((await detail.DELETE(request("DELETE"), item)).status).toBe(409);
  await detail.PUT(request("PUT", { text: "Later" }), item);
  expect(await (await submission.GET(request(), job)).json()).toMatchObject({ submitted: { tag: "letter", version: 1 }, changed: true });
  expect((await submission.DELETE(request("DELETE"), job)).status).toBe(200);
  expect(await (await submission.GET(request(), job)).json()).toMatchObject({ submitted: null });
  await submission.PUT(request("PUT", { tag: "letter" }), job);
  expect((await detail.DELETE(request("DELETE", undefined, "?force=true"), item)).status).toBe(200);
  expect(await (await submission.GET(request(), job)).json()).toMatchObject({ submitted: null });
});


it("restores the original live text and frozen versions, even for the tag trash", async () => {
  const entry = params({ tag: "trash" });
  await collection.POST(request("POST", { tag: "trash", text: "Draft" }));
  await lock.POST(request("POST"), entry);
  await detail.PUT(request("PUT", { text: "Edited" }), entry);
  expect((await detail.DELETE(request("DELETE"), entry)).status).toBe(200);
  expect(await (await collection.GET(request())).json()).toEqual([]);
  const { entries } = await (await trash.GET()).json();
  expect(entries).toMatchObject([{ tags: ["trash"] }]);
  const archived = params({ id: entries[0].id });
  expect(await (await restore.POST(request("POST"), archived)).json()).toEqual({ tags: ["trash"] });
  expect(await (await detail.GET(request(), entry)).json()).toMatchObject({ text: "Edited", meta: { version: 2 } });
  expect(await (await version.GET(request(), params({ tag: "trash", version: "1" }))).json()).toEqual({ version: 1, text: "Draft" });
  expect(await (await trash.GET()).json()).toEqual({ entries: [] });
  expect((await restore.POST(request("POST"), archived)).status).toBe(404);
});

it("keeps a trashed item when a new letter reuses its tag", async () => {
  await collection.POST(request("POST", { tag: "letter", text: "Old" }));
  await detail.DELETE(request("DELETE"), item);
  const { entries } = await (await trash.GET()).json();
  await collection.POST(request("POST", { tag: "letter", text: "New" }));
  expect((await restore.POST(request("POST"), params({ id: entries[0].id }))).status).toBe(409);
  expect(await (await detail.GET(request(), item)).json()).toMatchObject({ text: "New" });
  expect(await (await trash.GET()).json()).toMatchObject({ entries: [{ id: entries[0].id }] });
  expect((await restore.POST(request("POST"), params({ id: "../unsafe" }))).status).toBe(404);
});
