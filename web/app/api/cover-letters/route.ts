import { createCoverLetter } from "@/server/cover-letters/library";
import { listCoverLetters } from "@/server/cover-letters/meta-store";
import { getActiveProfile } from "@/server/profile";
import { parseCoverLetterMetaPatch } from "@/shared/types/cover-letters/meta-store";

export async function GET(request: Request) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const jobId = new URL(request.url).searchParams.get("jobId") ?? undefined;
  return Response.json(await listCoverLetters(profile, jobId));
}

export async function POST(request: Request) {
  const profile = await getActiveProfile();
  if (!profile) return Response.json({ error: "No active profile" }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (typeof body?.tag !== "string" || typeof body.text !== "string") {
    return Response.json({ error: "Send a tag and text." }, { status: 400 });
  }
  const patch = parseCoverLetterMetaPatch(body);
  if (!patch) return Response.json({ error: "Invalid cover letter metadata" }, { status: 400 });
  const result = await createCoverLetter(profile, body.tag, body.text, patch);
  if (!result.ok) return Response.json(result, { status: result.reason === "exists" ? 409 : 400 });
  return Response.json(result, { status: 201 });
}

