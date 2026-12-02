import { getActiveProfile } from "@/server/profile";
import { listTrash } from "@/server/resumes/trash";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  return Response.json({ entries: await listTrash(profile) });
}
