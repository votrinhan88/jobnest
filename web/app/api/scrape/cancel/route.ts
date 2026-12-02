import { getActiveProfile } from "@/server/profile";
import { cancelScrape } from "@/server/scrape-runner";

export async function POST() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  const result = await cancelScrape(profile);
  if (result.status === "cancelled") return Response.json(result);
  return Response.json({ error: result.error }, { status: result.status });
}
