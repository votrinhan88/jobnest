import { getActiveProfile } from "@/server/profile";
import { readScrapeProgress, readScrapeStatus } from "@/server/scrape-status";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const status = await readScrapeStatus(profile);
  const progress = status.status === "cancelled"
    ? { pairs_done: 0, pairs_total: 0 }
    : await readScrapeProgress(profile);
  return Response.json({ ...status, ...progress });
}
