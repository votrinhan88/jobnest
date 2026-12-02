import { printDocument } from "@/shared/lib/print-document";

import { coverLetterFilename } from "@/shared/lib/cover-letter-filename";

export function printCoverLetter(tag: string): void {
  printDocument(coverLetterFilename(tag));
}
