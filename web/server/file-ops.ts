import "server-only";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";

const globalForFileOps = globalThis as typeof globalThis & {
  __jobnestFileQueues?: Map<string, Promise<unknown>>;
};
const fileQueues = (globalForFileOps.__jobnestFileQueues ??= new Map<string, Promise<unknown>>());
const CORRUPT_LOCK_GRACE_MS = 5_000;

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user, so it still counts as alive.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

// Windows can refuse a rename for a moment while another process holds the file.
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

export async function atomicWriteFile(
  targetPath: string,
  content: string | Uint8Array,
  encoding: BufferEncoding = "utf-8"
): Promise<void> {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${randomUUID()}.tmp`);
  try {
    if (typeof content === "string") {
      await fs.writeFile(tmpPath, content, encoding);
    } else {
      await fs.writeFile(tmpPath, content);
    }
    await renameWithRetry(tmpPath, targetPath);
  } finally {
    await fs.rm(tmpPath, { force: true }).catch(() => {});
  }
}

export async function serializeFile<T>(file: string, action: () => Promise<T>): Promise<T> {
  const key = path.resolve(file);
  const previous = fileQueues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(action);
  fileQueues.set(key, next);
  try {
    return await next;
  } finally {
    if (fileQueues.get(key) === next) fileQueues.delete(key);
  }
}

export async function tryReclaimStaleLock(lockPath: string, graceMs = CORRUPT_LOCK_GRACE_MS): Promise<boolean> {
  const recoverPath = `${lockPath}.recover`;
  let recoverHandle: fs.FileHandle | null = null;
  try {
    recoverHandle = await fs.open(recoverPath, "wx");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      try {
        const stat = await fs.stat(recoverPath);
        if (Date.now() - stat.mtimeMs >= graceMs) {
          await fs.rm(recoverPath, { force: true }).catch(() => {});
        }
      } catch {}
    }
    return false;
  }

  try {
    let raw: string;
    try {
      raw = (await fs.readFile(lockPath, "utf-8")).trim();
    } catch (readErr) {
      return (readErr as NodeJS.ErrnoException).code === "ENOENT";
    }
    const [owner, token] = raw.split(" ");
    const pid = Number(owner);
    if (Number.isInteger(pid) && pid > 0) {
      if (isProcessAlive(pid)) return false;
      if (token && lockPath.endsWith(".write.lock")) {
        const lease = lockPath.replace(/\.write\.lock$/, ".scrape.lock");
        const leaseRaw = await fs.readFile(lease, "utf-8").catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        });
        const [leaseOwner, leaseToken] = leaseRaw.trim().split(" ");
        if (leaseToken === token && isProcessAlive(Number(leaseOwner))) return false;
        const current = await fs.readFile(lockPath, "utf-8").catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        });
        if (current.trim() !== raw) return false;
      }
      await fs.rm(lockPath, { force: true });
      return true;
    }
    const stat = await fs.stat(lockPath).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs >= graceMs) {
      await fs.rm(lockPath, { force: true });
      return true;
    }
    return false;
  } finally {
    await recoverHandle.close().catch(() => {});
    await fs.rm(recoverPath, { force: true }).catch(() => {});
  }
}

export async function withPidLock<T>(
  lockPath: string,
  action: () => Promise<T>,
  timeoutMs = 10_000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    let handle: fs.FileHandle | null = null;
    try {
      handle = await fs.open(lockPath, "wx");
      await handle.writeFile(String(process.pid), "utf-8");
      await handle.close();
      handle = null;
      break;
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => {});
        await fs.rm(lockPath, { force: true }).catch(() => {});
      }
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (await tryReclaimStaleLock(lockPath)) continue;
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    return await action();
  } finally {
    await fs.rm(lockPath, { force: true }).catch(() => {});
  }
}
