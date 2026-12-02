import { readCoverLetterVersion } from "@/server/cover-letters/library";
import { getActiveProfile } from "@/server/profile";
import { isValidTag } from "@/shared/lib/tag";

type Context = { params: Promise<{ tag: string; version: string }> };

export async function GET(_request: Request, { params }: Context) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { tag, version } = await params;
  if (!isValidTag(tag)) return Response.json({ reason: "invalid_tag" }, { status: 400 });
  const number = Number(version);
  if (!/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(number)) {
    return Response.json({ reason: "invalid_version" }, { status: 400 });
  }
  const text = await readCoverLetterVersion(profile, tag, number);
  if (text === null) return Response.json({ reason: "not_found" }, { status: 404 });
  return Response.json({ version: number, text });
}

