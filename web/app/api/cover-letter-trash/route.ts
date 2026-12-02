import { getActiveProfile } from "@/server/profile";
import { listCoverLetterTrash } from "@/server/cover-letters/trash";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  return Response.json({ entries: await listCoverLetterTrash(profile) });
}
