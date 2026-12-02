import { readBackfillState } from "@/server/backfill";
import { readConfig } from "@/server/config";
import { clearNotifications, readNotifications, progressPercent, removeNotification, type Notification } from "@/server/notifications";
import { getActiveProfile } from "@/server/profile";
import { readNewJobs } from "@/server/scrape-log";
import { isScrapeRunning } from "@/server/scrape-runner";
import { readScrapeProgress, readScrapeStatus } from "@/server/scrape-status";

async function configuredSources(profile: string): Promise<string[]> {
  const config = await readConfig(profile);
  return [
    ...config.site_name,
    ...config.companies.filter((board) => config.providers.includes(board.split(":")[0])),
  ];
}

async function readLiveScrape(profile: string): Promise<Notification | null> {
  const status = await readScrapeStatus(profile);
  if (status.status !== "running" || !(await isScrapeRunning(profile))) return null;
  const { pairs_done, pairs_total } = await readScrapeProgress(profile);
  return {
    id: "live-scrape",
    kind: "live-scrape",
    sources: status.sources ?? await configuredSources(profile),
    percent: progressPercent(pairs_done, pairs_total),
    newJobs: status.new_jobs ?? await readNewJobs(profile),
  };
}

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) return Response.json([]);
  const [scrape, backfill, finished] = await Promise.all([
    readLiveScrape(profile),
    readBackfillState(profile),
    readNotifications(profile),
  ]);
  const cards: Notification[] = [];
  if (scrape) cards.push(scrape);
  if (backfill.status === "running" || backfill.status === "waiting" || backfill.status === "paused") {
    cards.push({
      id: "live-backfill",
      kind: "live-backfill",
      left: backfill.left,
      percent: progressPercent(backfill.done, backfill.total),
      waitSeconds: backfill.status === "running" ? null : backfill.next_at
        ? Math.max(0, Math.ceil((Date.parse(backfill.next_at) - Date.now()) / 1000))
        : backfill.wait_s,
    });
  }
  return Response.json([...cards, ...finished]);
}

export async function DELETE(request: Request) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { searchParams } = new URL(request.url);
  const expected = searchParams.get("profile");
  if (expected !== null && expected !== profile) {
    return Response.json({ error: "Active profile changed" }, { status: 409 });
  }
  const id = searchParams.get("id");
  if (id === null) await clearNotifications(profile);
  else await removeNotification(profile, id);
  return new Response(null, { status: 204 });
}
