import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { getForkMerge } from "@/server/resumes/library";

type Context = { params: Promise<{ tag: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile." }, { status: 400 });
  }

  const { tag } = await params;
  const result = await getForkMerge(profile, tag);
  if (result.ok) {
    return Response.json({
      tag: result.tag,
      forkFromVersion: result.forkFromVersion,
      forkVersion: result.forkVersion,
      baseTag: result.baseTag,
      parentTag: result.parentTag,
      forkHash: result.forkHash,
      template: result.template,
    });
  }

  switch (result.reason) {
    case "not_found":
      return Response.json({ error: "Resume not found.", reason: "not_found" }, { status: 404 });
    case "locked":
      return Response.json({ error: "Locked. Cannot change.", reason: "locked" }, { status: 409 });
    case "no_parent":
      return Response.json({ error: "This resume has no parent.", reason: "no_parent" }, { status: 422 });
    case "no_conflicts":
      return Response.json({ error: "No conflicts to resolve.", reason: "no_conflicts" }, { status: 409 });
    default:
      return Response.json({ error: "Pick a valid resume tag.", reason: "invalid_tag" }, { status: 400 });
  }
}
