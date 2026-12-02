import "server-only";
import fs from "fs/promises";
import path from "path";
import { atomicWriteFile } from "./file-ops";
import { analysisDir, analysisPath } from "./profile-paths";
import { parseAnalysisValue } from "./analysis";
import { withResumeMutation } from "./resumes/mutation-lock";
import { isValidTag } from "@/shared/lib/tag";
import type { SavedAnalysis } from "@/shared/types/analysis-store";

export type { SavedAnalysis } from "@/shared/types/analysis-store";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSaved(value: unknown): SavedAnalysis | null {
  if (!isObject(value)) return null;
  const { model, created_at, tag, resume_version, resume_hash, job_hash } = value;
  if (
    typeof model !== "string" ||
    typeof created_at !== "string" ||
    typeof tag !== "string" ||
    typeof resume_version !== "number" ||
    typeof resume_hash !== "string" ||
    typeof job_hash !== "string"
  ) {
    return null;
  }
  const analysis = parseAnalysisValue(value.analysis);
  if (!analysis) return null;
  return { model, created_at, tag, resume_version, resume_hash, job_hash, analysis };
}

export async function readAnalysis(
  profile: string,
  jobId: string,
  tag: string
): Promise<SavedAnalysis | null> {
  let file: string;
  try {
    file = analysisPath(profile, jobId, tag);
  } catch {
    return null;
  }
  try {
    const raw = await fs.readFile(file, "utf-8");
    return parseSaved(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeAnalysis(profile: string, jobId: string, tag: string, saved: SavedAnalysis): Promise<void> {
  return withResumeMutation(profile, () => writeAnalysisUnlocked(profile, jobId, tag, saved));
}

export async function writeAnalysisUnlocked(
  profile: string,
  jobId: string,
  tag: string,
  saved: SavedAnalysis
): Promise<void> {
  const file = analysisPath(profile, jobId, tag);
  await fs.mkdir(analysisDir(profile), { recursive: true });
  await atomicWriteFile(file, JSON.stringify(saved, null, 2));
}

// The suffix is matched in full so that tag "a" never picks up the files of tag "ba".
async function fileNamesForTag(profile: string, tag: string): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(analysisDir(profile));
  } catch {
    return [];
  }
  const suffix = `--${tag}.json`;
  return names.filter((name) => name.endsWith(suffix));
}

export async function analysisFilesForTags(profile: string, tags: string[]): Promise<string[]> {
  const dir = analysisDir(profile);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const suffixes = tags.map((tag) => `--${tag}.json`);
  return names.filter((name) => suffixes.some((suffix) => name.endsWith(suffix))).map((name) => path.join(dir, name));
}

export function renameAnalyses(profile: string, from: string, to: string): Promise<void> {
  return withResumeMutation(profile, () => renameAnalysesUnlocked(profile, from, to));
}

export async function renameAnalysesUnlocked(profile: string, from: string, to: string): Promise<void> {
  if (!isValidTag(from) || !isValidTag(to)) throw new Error("Invalid resume tag");
  if (from === to) return;
  const suffix = `--${from}.json`;
  for (const name of await fileNamesForTag(profile, from)) {
    const jobId = name.slice(0, -suffix.length);
    const saved = await readAnalysis(profile, jobId, from);
    if (!saved) continue;
    await writeAnalysisUnlocked(profile, jobId, to, { ...saved, tag: to });
    await fs.rm(path.join(analysisDir(profile), name), { force: true });
  }
}

export function deleteAnalyses(profile: string, tag: string): Promise<void> {
  return withResumeMutation(profile, () => deleteAnalysesUnlocked(profile, tag));
}

export async function deleteAnalysesUnlocked(profile: string, tag: string): Promise<void> {
  if (!isValidTag(tag)) return;
  for (const name of await fileNamesForTag(profile, tag)) {
    await fs.rm(path.join(analysisDir(profile), name), { force: true });
  }
}
