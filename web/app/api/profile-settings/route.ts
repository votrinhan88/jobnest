import { NextRequest } from "next/server";
import { isValidProfileName, listProfiles } from "@/server/profile";
import { readProfileSettings, writeProfileSettings } from "@/server/profile-settings";

async function profileFrom(request: NextRequest): Promise<string | null> {
  const profile = request.nextUrl.searchParams.get("profile");
  if (!profile || !isValidProfileName(profile) || !(await listProfiles()).includes(profile)) return null;
  return profile;
}

export async function GET(request: NextRequest) {
  const profile = await profileFrom(request);
  if (!profile) return Response.json({ error: "Invalid profile" }, { status: 400 });
  return Response.json(await readProfileSettings(profile));
}

export async function PUT(request: NextRequest) {
  const profile = await profileFrom(request);
  if (!profile) return Response.json({ error: "Invalid profile" }, { status: 400 });
  let body: unknown;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request body" }, { status: 400 }); }
  if (typeof body !== "object" || body === null || !("autosave" in body) || typeof body.autosave !== "boolean") {
    return Response.json({ error: "Invalid request body" }, { status: 400 });
  }
  await writeProfileSettings(profile, { autosave: body.autosave });
  return Response.json({ autosave: body.autosave });
}
