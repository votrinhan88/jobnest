import "server-only";
import { createHash } from "crypto";
import { MAX_TAG_LENGTH } from "@/shared/lib/tag";

export function snapshotTag(tag: string, version: number, alternate = 0): string {
  const suffix = `-v${version}`;
  if (!alternate && tag.length + suffix.length <= MAX_TAG_LENGTH) return tag + suffix;
  const hash = createHash("sha256").update(`${tag}:${alternate}`).digest("hex").slice(0, 12);
  const prefix = tag.slice(0, MAX_TAG_LENGTH - suffix.length - hash.length - 1).replace(/-+$/, "");
  return `${prefix}-${hash}${suffix}`;
}
