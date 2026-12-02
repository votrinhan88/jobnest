import { coverLetterTextPath, deleteCoverLetter, readCoverLetterText, renameCoverLetter, saveCoverLetterText, updateCoverLetterMeta } from "@/server/cover-letters/library";
import { documentResponse } from "@/server/document-response";
import { readCoverLetterMeta } from "@/server/cover-letters/meta-store";
import { getActiveProfile } from "@/server/profile";
import { isValidTag } from "@/shared/lib/tag";
import { parseCoverLetterMetaPatch } from "@/shared/types/cover-letters/meta-store";

type Context = { params: Promise<{ tag: string }> };

const statuses = { invalid_tag: 400, invalid_version: 400, not_found: 404, exists: 409, in_use: 409 };

async function withLetter({ params }: Context, action: (profile: string, tag: string) => Promise<Response>) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const { tag } = await params;
  if (!isValidTag(tag)) return Response.json({ reason: "invalid_tag" }, { status: 400 });
  return action(profile, tag);
}

export async function GET(request: Request, context: Context) {
  return withLetter(context, async (profile, tag) => {
    const meta = await readCoverLetterMeta(profile, tag);
    const missing = () => Response.json({ reason: "not_found" }, { status: 404 });
    if (!meta) return missing();
    return documentResponse(request, profile, meta, coverLetterTextPath(profile, tag),
      () => readCoverLetterText(profile, tag), (text) => text === null ? missing() : Response.json({ meta, text }));
  });
}

export async function PUT(request: Request, context: Context) {
  return withLetter(context, async (profile, tag) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.text !== "string") return Response.json({ error: "Send the cover letter text." }, { status: 400 });
    const result = await saveCoverLetterText(profile, tag, body.text);
    return Response.json(result, { status: result.ok ? 200 : statuses[result.reason] });
  });
}

export async function PATCH(request: Request, context: Context) {
  return withLetter(context, async (profile, tag) => {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return Response.json({ error: "Send cover letter metadata." }, { status: 400 });
    }
    if ("tag" in body && (typeof body.tag !== "string" || !isValidTag(body.tag))) {
      return Response.json({ reason: "invalid_tag" }, { status: 400 });
    }
    const patch = parseCoverLetterMetaPatch(body);
    if (!patch) return Response.json({ error: "Invalid cover letter metadata" }, { status: 400 });
    const result = body.tag === undefined
      ? await updateCoverLetterMeta(profile, tag, patch)
      : await renameCoverLetter(profile, tag, body.tag, patch);
    return Response.json(result, { status: result.ok ? 200 : statuses[result.reason] });
  });
}

export async function DELETE(request: Request, context: Context) {
  return withLetter(context, async (profile, tag) => {
    const force = new URL(request.url).searchParams.get("force") === "true";
    const result = await deleteCoverLetter(profile, tag, { force });
    return Response.json(result, { status: result.ok ? 200 : statuses[result.reason] });
  });
}

