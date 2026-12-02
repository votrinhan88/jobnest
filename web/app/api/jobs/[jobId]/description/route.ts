import { getActiveProfile } from "@/server/profile";
import { fetchDescription } from "@/server/backfill";

export async function POST(_request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { jobId } = await params;
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(jobId)) return Response.json({ error: "Invalid job id" }, { status: 400 });
  return Response.json(await fetchDescription(profile, jobId));
}
