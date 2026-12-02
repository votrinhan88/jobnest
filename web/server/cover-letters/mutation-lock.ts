import "server-only";
import fs from "fs/promises";
import { serializeFile, withPidLock } from "../file-ops";
import { coverLetterMutationLockPath, coverLettersDir } from "../profile-paths";

export function withCoverLetterMutation<T>(profile: string, task: () => Promise<T>): Promise<T> {
  const lock = coverLetterMutationLockPath(profile);
  return serializeFile(lock, async () => {
    await fs.mkdir(coverLettersDir(profile), { recursive: true });
    return withPidLock(lock, task);
  });
}

