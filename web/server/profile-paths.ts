import "server-only";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { atomicWriteFile, renameWithRetry } from "./file-ops";
import { isValidTag, isWindowsReservedName } from "@/shared/lib/tag";

// The data folder is runtime user data, not app source. The ignore hint stops the
// bundler from tracing the whole project into the server build because of this path.
export function dataDir(): string {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.JOBNEST_DATA_DIR || path.join(process.cwd(), "..", "data")
  );
}

export async function listProfiles(): Promise<string[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(dataDir());
  } catch {
    return [];
  }
  const results: string[] = [];
  for (const entry of entries) {
    // Folders with other names cannot be reached safely through the path helpers.
    if (!isValidProfileName(entry)) continue;
    try {
      profilePath(entry);
    } catch {
      continue;
    }
    const stat = await fs.stat(path.join(dataDir(), entry));
    if (stat.isDirectory()) results.push(entry);
  }
  return results.sort();
}

function profilePath(profile: string, ...parts: string[]): string {
  if (!isValidProfileName(profile)) {
    throw new Error(`Invalid profile name: ${JSON.stringify(profile)}`);
  }
  const root = path.resolve(dataDir());
  const result = path.resolve(root, profile, ...parts);
  if (!result.startsWith(root + path.sep)) {
    throw new Error(`Path is outside the data directory: ${result}`);
  }
  try {
    const realRoot = fsSync.realpathSync(root);
    const realProfile = fsSync.realpathSync(path.join(root, profile));
    if (realProfile !== realRoot && !realProfile.startsWith(realRoot + path.sep)) {
      throw new Error(`Path is outside the data directory: ${realProfile}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return result;
}

export function profileDir(profile: string): string {
  return profilePath(profile);
}

export async function profileFolderExists(profile: string): Promise<boolean> {
  const dir = profileDir(profile);
  try {
    await fs.access(dir);
    return true;
  } catch {
    return false;
  }
}

export async function renameProfileFolder(oldName: string, newName: string): Promise<void> {
  await renameWithRetry(profileDir(oldName), profileDir(newName));
}

export async function removeProfileFolder(profile: string): Promise<void> {
  await fs.rm(profileDir(profile), { recursive: true, force: true });
}

export function jobsCsvPath(profile: string): string {
  return profilePath(profile, "jobs.csv");
}

export function scrapeConfigPath(profile: string): string {
  return profilePath(profile, "scrape_config.json");
}

export function keywordsPath(profile: string): string {
  return profilePath(profile, "keywords.txt");
}

export function dismissedBoardsPath(profile: string): string {
  return profilePath(profile, "dismissed_boards.json");
}

export function scrapeStatusPath(profile: string): string {
  return profilePath(profile, "scrape_status.json");
}

export function scrapeRunPath(profile: string): string {
  return profilePath(profile, "scrape_run.json");
}

export function scrapeLogPath(profile: string): string {
  return profilePath(profile, "scrape.log");
}

export function scrapeHistoryPath(profile: string): string {
  return profilePath(profile, "scrape_history.json");
}

export function backfillStatePath(profile: string): string {
  return profilePath(profile, "backfill_state.json");
}

export function backfillLogPath(profile: string): string {
  return profilePath(profile, "backfill.log");
}

export function notificationsPath(profile: string): string {
  return profilePath(profile, "notifications.json");
}

export function statusLogPath(profile: string): string {
  return profilePath(profile, "status_log.jsonl");
}

export function cvPath(profile: string, ext: "pdf" | "md" = "pdf"): string {
  return profilePath(profile, `cv.${ext}`);
}

export function submittedPath(profile: string): string {
  return profilePath(profile, "submitted.json");
}

export function submittedCoverLettersPath(profile: string): string {
  return coverLetterStoragePath(profilePath(profile, "submitted_cover_letters.json"));
}

export function coverLetterStoragePath(target: string): string {
  const stat = fsSync.lstatSync(target, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) throw new Error(`Symbolic link in cover-letter storage: ${target}`);
  return target;
}

export function coverLettersDir(profile: string): string {
  return coverLetterStoragePath(profilePath(profile, "cover-letters"));
}

export function coverLetterItemDir(profile: string, tag: string): string {
  if (!isValidTag(tag)) throw new Error(`Invalid cover letter tag: ${JSON.stringify(tag)}`);
  return coverLetterStoragePath(path.join(coverLettersDir(profile), tag));
}

export function coverLetterVersionsDir(profile: string, tag: string): string {
  return coverLetterStoragePath(path.join(coverLetterItemDir(profile, tag), "versions"));
}

export function coverLetterVersionPath(profile: string, tag: string, version: number): string {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error("Invalid cover letter version");
  return coverLetterStoragePath(path.join(coverLetterVersionsDir(profile, tag), `v${version}.md`));
}

export function coverLetterMutationLockPath(profile: string): string {
  return coverLetterStoragePath(path.join(coverLettersDir(profile), ".mutation.lock"));
}

export function profileSettingsPath(profile: string): string {
  return profilePath(profile, "settings.json");
}

export function resumeLibraryDir(profile: string): string {
  return profilePath(profile, "resume-library");
}

export function resumeLibraryItemDir(profile: string, tag: string): string {
  if (!isValidTag(tag)) {
    throw new Error(`Invalid resume tag: ${JSON.stringify(tag)}`);
  }
  return profilePath(profile, "resume-library", tag);
}

export async function createProfile(name: string): Promise<void> {
  const dir = profileDir(name);
  await fs.mkdir(dir, { recursive: true });
  const configPath = scrapeConfigPath(name);
  try {
    await fs.access(configPath);
  } catch {
    const defaults = {
      job: [],
      location: [],
      results_wanted: 20,
      site_name: ["linkedin", "indeed"],
      workers: 4,
      title_exclude: [],
      exclude_companies: [],
    };
    await atomicWriteFile(configPath, JSON.stringify(defaults, null, 2));
  }
}

export function isValidProfileName(name: string): boolean {
  return /^[a-zA-Z0-9_-]{1,64}$/.test(name) && !isWindowsReservedName(name);
}
