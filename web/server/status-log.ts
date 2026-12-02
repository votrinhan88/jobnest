import "server-only";
import fs from "fs/promises";
import { atomicWriteFile, serializeFile } from "@/server/file-ops";
import type { JobStatus } from "@/server/csv";
import { isStatus } from "@/shared/lib/status";
import { statusLogPath } from "@/server/profile-paths";
import type { StatusLogEntry } from "@/shared/types/status-log";

export type { StatusLogEntry } from "@/shared/types/status-log";

export interface StatusMove {
  job_id: string;
  from?: JobStatus;
  to: JobStatus;
  at: string;
}

const RANK: Record<string, number> = {
  "": 0,
  shortlisted: 1,
  applied: 2,
  interview: 3,
  offer: 4,
  accepted: 5,
  rejected: 5,
  skipped: 5,
};

// The saved history of one job holds forward steps only. A move forward appends a step. A
// move back cuts the steps after the last arrival at that stage, so the job's history ends
// where it now stands. The backward move itself is never written.
export function applyMove(history: StatusLogEntry[], move: StatusMove): StatusLogEntry[] {
  const current = history.at(-1)?.to ?? move.from ?? "";
  const step = { job_id: move.job_id, from: current, to: move.to, at: move.at };
  if (move.to === current) {
    // A job the log has never seen still needs one step so the log agrees with the board.
    return history.length > 0 || move.to === "" ? history : [{ ...step, from: "" }];
  }
  if (RANK[move.to] >= RANK[current]) return [...history, step];
  if (move.to === "") return [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].to === move.to) return history.slice(0, i + 1);
  }
  return [{ ...step, from: "" }];
}

// Replays a job's history from the start, so an existing log is rewritten to forward steps only.
export function compactHistory(entries: StatusLogEntry[]): StatusLogEntry[] {
  let history: StatusLogEntry[] = [];
  for (const entry of entries) {
    history = applyMove(history, { job_id: entry.job_id, to: entry.to, at: entry.at });
  }
  return history;
}

// A job's first step keeps its own `from` because a job the log had never seen may enter mid-pipeline.
export function compactLog(entries: StatusLogEntry[]): StatusLogEntry[] {
  const byJob = new Map<string, StatusLogEntry[]>();
  for (const entry of entries) {
    const steps = byJob.get(entry.job_id);
    if (steps) steps.push(entry);
    else byJob.set(entry.job_id, [entry]);
  }
  return [...byJob.values()].flatMap((steps) => {
    let history: StatusLogEntry[] = [];
    steps.forEach((entry, index) => {
      history = applyMove(history, {
        job_id: entry.job_id,
        ...(index === 0 ? { from: entry.from } : {}),
        to: entry.to,
        at: entry.at,
      });
    });
    return history;
  });
}

export async function recordStatusChange(profile: string, move: StatusMove): Promise<void> {
  const file = statusLogPath(profile);
  await serializeFile(file, async () => {
    const all = await readStatusLog(profile);
    const others = all.filter((entry) => entry.job_id !== move.job_id);
    const mine = all.filter((entry) => entry.job_id === move.job_id);
    const next = applyMove(mine, move);
    await writeStatusLog(profile, [...others, ...next]);
  });
}

async function writeStatusLog(profile: string, entries: StatusLogEntry[]): Promise<void> {
  const file = statusLogPath(profile);
  const content = entries.map((e) => JSON.stringify(e) + "\n").join("");
  await atomicWriteFile(file, content);
}

function isEntry(value: unknown): value is StatusLogEntry {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.job_id === "string" &&
    isStatus(v.from) &&
    isStatus(v.to) &&
    typeof v.at === "string"
  );
}

export async function readStatusLog(profile: string): Promise<StatusLogEntry[]> {
  let content: string;
  try {
    content = await fs.readFile(statusLogPath(profile), "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const entries: StatusLogEntry[] = [];
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (isEntry(parsed)) entries.push(parsed);
    } catch {
      continue;
    }
  }
  return compactLog(entries);
}
