import "server-only";
import { readCoverLetter } from "@/server/cover-letters/library";
import { coverLetterFilename } from "@/shared/lib/cover-letter-filename";

export async function exportCoverLetter(profile: string, tag: string, version?: number) {
  const letter = await readCoverLetter(profile, tag, version);
  if (!letter) return null;
  return { tag, version: letter.version, text: letter.text, filename: `${coverLetterFilename(tag)}.md` };
}
