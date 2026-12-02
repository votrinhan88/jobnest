import "server-only";
import fs from "fs/promises";
import path from "path";
import { serializeFile, withPidLock } from "../file-ops";
import { resumeLibraryDir } from "../profile-paths";

export function withResumeMutation<T>(profile: string, task: () => Promise<T>): Promise<T> {
  const dir = resumeLibraryDir(profile);
  const lock = path.join(dir, ".mutation.lock");
  return serializeFile(lock, async () => {
    await fs.mkdir(dir, { recursive: true });
    return withPidLock(lock, task);
  });
}
