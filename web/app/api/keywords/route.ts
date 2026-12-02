import type { NextRequest } from "next/server";
import { readKeywords, writeKeywords } from "@/server/keywords";
import { getActiveProfile } from "@/server/profile";

export async function GET() {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  try {
    return Response.json({ keywords: await readKeywords(profile) });
  } catch {
    return Response.json({ error: "No saved job titles for this profile" }, { status: 404 });
  }
}

export async function PUT(request: NextRequest) {
  const profile = await getActiveProfile();
  if (!profile) {
    return Response.json({ error: "No active profile" }, { status: 400 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "The request body must be valid JSON" }, { status: 400 });
  }
  const list = (body as { keywords?: unknown } | null)?.keywords;
  if (!Array.isArray(list) || !list.every((item) => typeof item === "string")) {
    return Response.json({ error: "keywords must be a list of strings" }, { status: 400 });
  }
  const keywords = await writeKeywords(profile, list);
  return Response.json({ keywords });
}
