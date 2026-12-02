import "server-only";
import path from "node:path";

export function repoRoot(): string {
  return process.env.JOBNEST_REPO_ROOT ?? path.resolve(process.cwd(), "..");
}
