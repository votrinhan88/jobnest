import { getActiveProfile } from "@/server/profile";
import { restoreCoverLetterTrash } from "@/server/cover-letters/trash";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { id } = await params;
  const result = await restoreCoverLetterTrash(profile, id);
  if (result.ok) return Response.json({ tags: result.tags });
  if (result.reason === "exists") return Response.json({ error: "That tag is already in use." }, { status: 409 });
  return Response.json({ error: "Deleted entry not found" }, { status: 404 });
}
