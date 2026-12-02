import type { NextRequest } from "next/server";
import { getActiveProfile } from "@/server/profile";
import { lockResume, unlockMatchingSnapshot } from "@/server/resumes/library";

type Context = { params: Promise<{ tag: string }> };

export async function POST(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const result = await lockResume(profile, tag);
  if (!result.ok) {
    if (result.reason === "not_found") return Response.json({ error: "Resume not found" }, { status: 404 });
    if (result.reason === "exists") {
      return Response.json({ error: "A locked copy with this version already exists." }, { status: 409 });
    }
    return Response.json({ error: "Pick a valid resume tag." }, { status: 400 });
  }
  return Response.json({ tag: result.tag, created: result.created });
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }

  const { tag } = await params;
  const result = await unlockMatchingSnapshot(profile, tag);
  if (!result.ok) {
    if (result.reason === "in_use") {
      return Response.json({ error: "A fork uses this snapshot.", reason: "in_use" }, { status: 409 });
    }
    return Response.json({ error: "Resume not found" }, { status: 404 });
  }
  return Response.json({ tag: result.tag });
}
