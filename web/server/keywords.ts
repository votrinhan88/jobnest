import "server-only";
import fs from "fs/promises";
import { atomicWriteFile } from "@/server/file-ops";
import { keywordsPath } from "@/server/profile";

function clean(lines: string[]): string[] {
  return lines.map((l) => l.trim()).filter(Boolean);
}

export async function readKeywords(profile: string): Promise<string[]> {
  const text = await fs.readFile(keywordsPath(profile), "utf-8");
  return clean(text.split(/\r?\n/));
}

export async function writeKeywords(profile: string, list: string[]): Promise<string[]> {
  const keywords = clean(list);
  await atomicWriteFile(keywordsPath(profile), keywords.map((k) => `${k}\n`).join(""));
  return keywords;
}
