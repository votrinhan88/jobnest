import "server-only";
import fs from "fs/promises";
import { atomicWriteFile } from "./file-ops";
import { profileSettingsPath } from "./profile";

export async function readProfileSettings(profile: string): Promise<{ autosave: boolean }> {
  try {
    const data: unknown = JSON.parse(await fs.readFile(profileSettingsPath(profile), "utf-8"));
    if (typeof data === "object" && data !== null && "autosave" in data && typeof data.autosave === "boolean") {
      return { autosave: data.autosave };
    }
  } catch {}
  return { autosave: true };
}

export async function writeProfileSettings(profile: string, settings: { autosave: boolean }): Promise<void> {
  await atomicWriteFile(profileSettingsPath(profile), JSON.stringify(settings, null, 2));
}
