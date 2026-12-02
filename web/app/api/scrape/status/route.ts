import { getActiveProfile } from "@/server/profile";
import { readScrapeStatusWithProgress } from "@/server/scrape-status";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  return Response.json(await readScrapeStatusWithProgress(profile));
}
