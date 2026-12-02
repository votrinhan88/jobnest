import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { propagateUpdates } from "@/server/resumes/library";

type Context = { params: Promise<{ tag: string }> };

export async function POST(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const result = await propagateUpdates(profile, tag);
  if (result.ok) {
    return Response.json({
      locked: result.locked,
      updated: result.updated,
      unchanged: result.unchanged,
      blocked: result.blocked,
      failed: result.failed,
    });
  }
  switch (result.reason) {
    case "not_found":
      return Response.json({ error: "Resume not found" }, { status: 404 });
    case "locked":
      return Response.json({ error: "A locked resume has no forks to update.", reason: "locked" }, { status: 409 });
    default:
      return Response.json({ error: "Pick a valid resume tag." }, { status: 400 });
  }
}
