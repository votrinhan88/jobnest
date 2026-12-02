import type { NextRequest } from "next/server";
import { listProfiles, createProfile, isValidProfileName, getActiveProfile } from "@/server/profile";
import { parseProfileName } from "@/features/profile/lib/profile-request";

export async function GET() {
  const [profiles, active] = await Promise.all([listProfiles(), getActiveProfile()]);
  return Response.json({ profiles, active });
}

export async function POST(request: NextRequest) {
  const name = await parseProfileName(request);
  if (name === null) return Response.json({ error: "Profile name must be text" }, { status: 400 });

  if (!isValidProfileName(name)) {
    return Response.json(
      { error: "Profile name must be 1-64 characters: letters, digits, hyphens, underscores" },
      { status: 422 }
    );
  }

  const existing = await listProfiles();
  if (existing.some((p) => p.toLowerCase() === name.toLowerCase())) {
    return Response.json({ error: "Profile already exists" }, { status: 409 });
  }

  await createProfile(name);
  return Response.json({ name }, { status: 201 });
}
