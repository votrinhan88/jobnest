import "server-only";
import { repoRoot } from "@/server/repo-root";
import { execFile } from "child_process";
import { existsSync } from "fs";
import path from "path";

const TIMEOUT_MS = 30_000;

// Best effort: a failed or slow geocode leaves the row as the user typed it.
export function normalizeJob(csvPath: string, jobId: string): Promise<boolean> {
  const root = repoRoot();
  const venvPython = path.join(root, ".venv", "Scripts", "python.exe");
  const script = path.join(root, "scripts", "normalize_job.py");
  const args = [script, `--save_path=${csvPath}`, `--job_id=${jobId}`];
  const [command, commandArgs] =
    process.platform === "win32" && existsSync(venvPython)
      ? [venvPython, args]
      : ["uv", ["run", "python", ...args]];
  return new Promise((resolve) => {
    execFile(command, commandArgs, { cwd: root, timeout: TIMEOUT_MS, windowsHide: true }, (error) =>
      resolve(!error)
    );
  });
}
