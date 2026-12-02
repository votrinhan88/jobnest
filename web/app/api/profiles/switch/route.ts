import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { listProfiles } from "@/server/profile";
import { parseProfileName } from "@/features/profile/lib/profile-request";

const PROFILE_COOKIE = "active_profile";

export async function POST(request: NextRequest) {
  const name = await parseProfileName(request);
  if (name === null) return Response.json({ error: "Profile name must be text" }, { status: 400 });

  const profiles = await listProfiles();
  if (!profiles.includes(name)) {
    return Response.json({ error: "Profile not found" }, { status: 404 });
  }

  const cookieStore = await cookies();
  cookieStore.set(PROFILE_COOKIE, name, {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
  });

  return Response.json({ name });
}
