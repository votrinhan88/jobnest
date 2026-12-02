import "server-only";
import { execFile } from "child_process";
import { existsSync } from "fs";
import path from "path";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const VENV_PYTHON = path.join(REPO_ROOT, ".venv", "Scripts", "python.exe");
const TIMEOUT_MS = 30_000;

// Best effort: a failed or slow geocode leaves the row as the user typed it.
export function normalizeJob(csvPath: string, jobId: string): Promise<boolean> {
  const script = path.join(REPO_ROOT, "scripts", "normalize_job.py");
  const args = [script, `--save_path=${csvPath}`, `--job_id=${jobId}`];
  const [command, commandArgs] =
    process.platform === "win32" && existsSync(VENV_PYTHON)
      ? [VENV_PYTHON, args]
      : ["uv", ["run", "python", ...args]];
  return new Promise((resolve) => {
    execFile(command, commandArgs, { cwd: REPO_ROOT, timeout: TIMEOUT_MS, windowsHide: true }, (error) =>
      resolve(!error)
    );
  });
}
