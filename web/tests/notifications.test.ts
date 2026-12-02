import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeDataDir, removeDataDir, seedProfile, setCookies } from "./helpers";
import { addNotification, clearNotifications, readNotifications, removeNotification } from "@/server/notifications";
import { GET as getBackfill } from "@/app/api/backfill/route";
import { GET as getScrapeStatus } from "@/app/api/scrape/status/route";
import { DELETE, GET } from "@/app/api/notifications/route";

vi.mock("next/headers", async () => (await import("./helpers")).headersMock);

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
  await seedProfile(dir, "alice", {
    "scrape_status.json": JSON.stringify({ status: "running", pid: process.pid }),
    "scrape_config.json": JSON.stringify({ site_name: ["linkedin"] }),
    "scrape_progress.json": JSON.stringify({ pairs_done: 1, pairs_total: 4 }),
    "scrape.log": "Appended: 3 new jobs (12 total)\n",
    "backfill_state.json": JSON.stringify({ status: "waiting", pid: process.pid, left: 2, wait_s: 60, done: 1, total: 3 }),
  });
  await seedProfile(dir, "bob");
  setCookies({ active_profile: "alice" });
});

afterEach(async () => removeDataDir(dir));

const done = { kind: "scrape-finished", status: "done" } as const;
const filled = { kind: "descriptions-filled", count: 2 } as const;

it("keeps both concurrent writes in the active profile file", async () => {
  expect(await readNotifications("alice")).toEqual([]);
  const cards = await Promise.all([addNotification("alice", done), addNotification("alice", filled)]);
  expect(await readNotifications("alice")).toEqual(cards.toReversed());
  expect(await readNotifications("bob")).toEqual([]);
  await removeNotification("alice", cards[1].id);
  expect(await readNotifications("alice")).toEqual([cards[0]]);
  await clearNotifications("alice");
  expect(await readNotifications("alice")).toEqual([]);
});

function deleteRequest(query = "") {
  return new Request("http://localhost/api/notifications" + query, { method: "DELETE" });
}

it("lists live and finished cards and deletes only finished cards", async () => {
  const card = await addNotification("alice", done);
  await addNotification("alice", filled);
  const bob = await addNotification("bob", done);
  const live = [
    { id: "live-scrape", kind: "live-scrape", sources: ["linkedin"], newJobs: 3, percent: 25 },
    { id: "live-backfill", kind: "live-backfill", left: 2, waitSeconds: 60, percent: 33 },
  ];
  const list = async () => (await GET()).json();
  expect(await list()).toEqual([...live, expect.objectContaining(filled), card]);
  expect((await DELETE(deleteRequest("?id=" + card.id))).status).toBe(204);
  expect(await list()).toEqual([...live, expect.objectContaining(filled)]);
  expect((await DELETE(deleteRequest())).status).toBe(204);
  expect(await list()).toEqual(live);
  expect(await readNotifications("bob")).toEqual([bob]);
});

it("rejects deletion after a profile switch", async () => {
  const card = await addNotification("alice", done);
  expect((await DELETE(deleteRequest("?profile=bob"))).status).toBe(409);
  expect(await readNotifications("alice")).toEqual([card]);
});

it("returns the pair counts from the scrape status API", async () => {
  expect(await (await getScrapeStatus()).json()).toMatchObject({ pairs_done: 1, pairs_total: 4 });
});

it("reports an enabled profile as idle before its first scrape", async () => {
  setCookies({ active_profile: "bob" });
  expect(await (await getBackfill()).json()).toMatchObject({ status: "idle", total: 0, done: 0 });
});
