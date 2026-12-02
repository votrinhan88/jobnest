import "server-only";
import { cookies } from "next/headers";
import { isValidProfileName, listProfiles } from "./profile-paths";

export * from "./profile-paths";

export const PROFILE_COOKIE = "active_profile";
export const PROFILE_COOKIE_OPTIONS = { httpOnly: true, path: "/", sameSite: "lax" } as const;

// Server components cannot set cookies, so a stale or bad cookie is ignored here, not cleared.
export async function getActiveProfile(): Promise<string | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(PROFILE_COOKIE)?.value;
  const profiles = await listProfiles();
  if (value && isValidProfileName(value) && profiles.includes(value)) return value;
  return profiles[0] ?? null;
}
