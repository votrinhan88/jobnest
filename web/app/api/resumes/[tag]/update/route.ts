import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { updateFork } from "@/server/resumes/library";

type Context = { params: Promise<{ tag: string }> };

export async function POST(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const result = await updateFork(profile, tag);
  if (result.ok) {
    return Response.json({ changed: result.changed, version: result.version, parent: result.parent, moved: result.moved });
  }
  switch (result.reason) {
    case "not_found":
      return Response.json({ error: "Resume not found" }, { status: 404 });
    case "locked":
      return Response.json({ error: "A locked resume cannot change.", reason: "locked" }, { status: 409 });
    case "conflict":
      return Response.json(
        { error: "Both versions changed the same lines. The resume stays as it is.", reason: "conflict", conflicts: result.conflicts },
        { status: 409 }
      );
    case "no_parent":
      return Response.json({ error: "This resume has no parent to update from.", reason: "no_parent" }, { status: 422 });
    default:
      return Response.json({ error: "Pick a valid resume tag." }, { status: 400 });
  }
}
