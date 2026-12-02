import "server-only";
import fs from "fs/promises";
import { atomicWriteFile, serializeFile, withPidLock } from "./file-ops";
import { jobsCsvPath } from "./profile-paths";
import { assertJobHeader } from "@/shared/lib/jobs-schema";
import type { Job } from "@/shared/types/csv";

export type { Job, JobStatus } from "@/shared/types/csv";

export async function readJobsCsv(profile: string) {
  return fs.readFile(jobsCsvPath(profile));
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let rowHasContent = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const endRow = () => {
    row.push(field);
    const blank = row.length === 1 && row[0] === "" && !rowHasContent;
    if (!blank) rows.push(row);
    row = [];
    field = "";
    rowHasContent = false;
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
      } else if (ch === '"') {
        inQuotes = false;
        i++;
      } else {
        field += ch;
        i++;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      rowHasContent = true;
      i++;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      rowHasContent = true;
      i++;
    } else if (ch === "\r" || ch === "\n") {
      endRow();
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
    } else {
      field += ch;
      rowHasContent = true;
      i++;
    }
  }
  if (rowHasContent || field !== "") endRow();
  return rows;
}

function toCsvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export async function readJobs(csvPath: string): Promise<Job[]> {
  let content: string;
  try {
    content = await fs.readFile(csvPath, "utf-8");
  } catch {
    return [];
  }

  const [headers, ...records] = parseCsv(content);
  if (!headers) return [];
  assertJobHeader(headers);
  return records.map((values) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = values[i] ?? "";
    });
    return obj as Job;
  });
}

function columnUnion(jobs: Job[]): string[] {
  const seen = new Set<string>();
  for (const job of jobs) {
    for (const key of Object.keys(job)) seen.add(key);
  }
  return [...seen];
}

export async function writeJobs(csvPath: string, jobs: Job[]): Promise<void> {
  if (jobs.length === 0) return;
  const headers = columnUnion(jobs);
  const lines = [
    headers.map(toCsvField).join(","),
    ...jobs.map((job) => headers.map((h) => toCsvField(job[h] ?? "")).join(",")),
  ];
  await atomicWriteFile(csvPath, lines.join("\n") + "\n");
}

export function withCsvLock<T>(csvPath: string, action: () => Promise<T>): Promise<T> {
  return serializeFile(csvPath, () => withPidLock(`${csvPath}.write.lock`, action));
}

export async function updateJob(
  csvPath: string,
  jobId: string,
  patch: Partial<Pick<Job, "status" | "status_updated_at">>
): Promise<{ before: Job; after: Job } | null> {
  return serializeFile(csvPath, async () => {
    try {
      await fs.access(csvPath);
    } catch {
      return null;
    }
    return withPidLock(`${csvPath}.write.lock`, async () => {
      const jobs = await readJobs(csvPath);
      const idx = jobs.findIndex((j) => j.job_id === jobId);
      if (idx === -1) return null;
      const before = jobs[idx];
      jobs[idx] = { ...before, ...patch };
      await writeJobs(csvPath, jobs);
      return { before, after: jobs[idx] };
    });
  });
}
