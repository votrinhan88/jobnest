import "server-only";
import { normalizeMarkdown } from "@/shared/lib/normalize-markdown";

export function normalizeText(text: string): string {
  return normalizeMarkdown(text).trim();
}
