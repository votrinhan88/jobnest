import "server-only";
import fs from "fs/promises";
import { atomicWriteFile, serializeFile } from "./file-ops";
import { dismissedBoardsPath } from "./profile";
import { isBoardEntry } from "@/shared/lib/board-entry";

export async function readDismissedBoards(profile: string): Promise<string[]> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(dismissedBoardsPath(profile), "utf-8"));
    return Array.isArray(parsed) ? parsed.filter(isBoardEntry) : [];
  } catch {
    return [];
  }
}

export async function dismissBoard(profile: string, entry: string): Promise<string[]> {
  const file = dismissedBoardsPath(profile);
  return serializeFile(file, async () => {
    const current = await readDismissedBoards(profile);
    const next = current.includes(entry) ? current : [...current, entry];
    await atomicWriteFile(file, JSON.stringify(next, null, 2));
    return next;
  });
}
