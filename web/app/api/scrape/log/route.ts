import { getActiveProfile } from "@/server/profile";
import { readScrapeLog } from "@/server/scrape-log";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  try {
    const text = await readScrapeLog(profile);
    return new Response(text, {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  } catch {
    return new Response("", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
