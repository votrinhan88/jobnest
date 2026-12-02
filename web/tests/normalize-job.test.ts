import { expect, it, vi } from "vitest";
import { normalizeJob } from "@/server/normalize-job";

const { execFile } = vi.hoisted(() => ({
  execFile: vi.fn((_command, _args, _options, callback: (error: Error | null) => void) => callback(null)),
}));

vi.mock("child_process", () => ({ execFile }));

it("passes dash-prefixed job IDs as single argument values", async () => {
  await expect(normalizeJob("folder with spaces/jobs.csv", "-job-id")).resolves.toBe(true);
  expect(execFile.mock.calls[0][1].slice(-2)).toEqual([
    "--save_path=folder with spaces/jobs.csv",
    "--job_id=-job-id",
  ]);
});
