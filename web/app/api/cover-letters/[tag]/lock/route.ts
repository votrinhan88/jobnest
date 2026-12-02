import { lockCoverLetter, unlockCoverLetter } from "@/server/cover-letters/library";
import { getActiveProfile } from "@/server/profile";

type Context = { params: Promise<{ tag: string }> };

const statuses = { invalid_tag: 400, invalid_version: 400, not_found: 404, exists: 409, in_use: 409 };

export async function POST(_request: Request, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { tag } = await params;
  const result = await lockCoverLetter(profile, tag);
  return Response.json(result, { status: result.ok ? 200 : statuses[result.reason] });
}

export async function DELETE(request: Request, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const rawVersion = new URL(request.url).searchParams.get("version");
  if (rawVersion !== null && !/^[1-9]\d*$/.test(rawVersion)) {
    return Response.json({ reason: "invalid_version" }, { status: 400 });
  }
  const { tag } = await params;
  const result = await unlockCoverLetter(profile, tag, rawVersion === null ? undefined : Number(rawVersion));
  return Response.json(result, { status: result.ok ? 200 : statuses[result.reason] });
}

