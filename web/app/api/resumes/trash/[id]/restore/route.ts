import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { restoreTrash } from "@/server/resumes/trash";

type Context = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { id } = await params;
  const result = await restoreTrash(profile, id);
  if (!result.ok) {
    return Response.json({ error: "Deleted entry not found" }, { status: 404 });
  }
  return Response.json({ tags: result.tags });
}
