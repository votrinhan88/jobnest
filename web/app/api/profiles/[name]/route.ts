import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { stopBackfillForProfile } from "@/server/backfill";
import {
  listProfiles,
  profileFolderExists,
  renameProfileFolder,
  removeProfileFolder,
  getActiveProfile,
  isValidProfileName,
  PROFILE_COOKIE,
  PROFILE_COOKIE_OPTIONS,
} from "@/server/profile";
import { readConfig } from "@/server/config";
import { registerSchedule, unregisterSchedule } from "@/server/scheduler";
import { isScrapeRunning } from "@/server/scrape-runner";

const INVALID_NAME = "Profile name must be 1-64 characters: letters, digits, hyphens, underscores";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name: oldName } = await params;
  let newName: unknown;
  try {
    newName = (await request.json())?.name;
  } catch {
    newName = undefined;
  }

  if (!isValidProfileName(oldName) || typeof newName !== "string" || !isValidProfileName(newName)) {
    return Response.json({ error: INVALID_NAME }, { status: 422 });
  }

  const profiles = await listProfiles();
  if (!profiles.includes(oldName)) {
    return Response.json({ error: "Profile not found" }, { status: 404 });
  }

  if (newName === oldName) {
    return Response.json({ name: oldName, active: await getActiveProfile() });
  }

  if (
    profiles.includes(newName) ||
    (oldName.toLowerCase() !== newName.toLowerCase() && (await profileFolderExists(newName)))
  ) {
    return Response.json({ error: "Profile already exists" }, { status: 409 });
  }

  if (await isScrapeRunning(oldName)) {
    return Response.json({ error: "A scrape is running for this profile." }, { status: 409 });
  }

  await stopBackfillForProfile(oldName);

  try {
    await renameProfileFolder(oldName, newName);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
      return Response.json({ error: "Profile folder is in use" }, { status: 409 });
    }
    throw error;
  }

  unregisterSchedule(oldName);
  const { schedule } = await readConfig(newName);
  registerSchedule(newName, schedule);

  const cookieStore = await cookies();
  if (cookieStore.get(PROFILE_COOKIE)?.value === oldName) {
    cookieStore.set(PROFILE_COOKIE, newName, PROFILE_COOKIE_OPTIONS);
  }

  return Response.json({ name: newName, active: await getActiveProfile() });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params;
  const profiles = await listProfiles();
  if (!profiles.includes(name)) {
    return Response.json({ error: "Profile not found" }, { status: 404 });
  }

  if (await isScrapeRunning(name)) {
    return Response.json({ error: "A scrape is running for this profile." }, { status: 409 });
  }

  const active = await getActiveProfile();
  await stopBackfillForProfile(name);
  await removeProfileFolder(name);
  unregisterSchedule(name);

  let newActive: string | null = active;
  if (active === name) {
    const remaining = profiles.filter((p) => p !== name);
    newActive = remaining[0] ?? null;
    const cookieStore = await cookies();
    if (newActive) {
      cookieStore.set(PROFILE_COOKIE, newActive, PROFILE_COOKIE_OPTIONS);
    } else {
      cookieStore.delete(PROFILE_COOKIE);
    }
  }

  return Response.json({ name, newActive });
}
