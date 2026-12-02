import { getActiveProfile } from "@/server/profile";
import { readScrapeHistory } from "@/server/scrape-status";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const history = await readScrapeHistory(profile);
  return Response.json(history);
}
