export type CoverLetterFormat = "standard" | "selection-criteria";

export interface CoverLetterVersionEntry {
  version: number;
  textHash: string;
  lockedAt: string;
}

export interface CoverLetterMeta {
  tag: string;
  format: CoverLetterFormat;
  company?: string;
  roleTitle?: string;
  refCode?: string;
  jobId?: string;
  resumeTag?: string;
  version: number;
  lockedVersion?: number;
  textHash: string;
  createdAt: string;
  updatedAt: string;
  versions: CoverLetterVersionEntry[];
}

export const coverLetterOptionalFields = ["company", "roleTitle", "refCode", "jobId", "resumeTag"] as const;

export type CoverLetterMetaPatch = Partial<
  { format: CoverLetterFormat } & Record<(typeof coverLetterOptionalFields)[number], string | null>
>;

export function parseCoverLetterMetaPatch(body: Record<string, unknown>): CoverLetterMetaPatch | null {
  const patch: CoverLetterMetaPatch = {};
  if ("format" in body) {
    if (body.format !== "standard" && body.format !== "selection-criteria") return null;
    patch.format = body.format;
  }
  for (const field of coverLetterOptionalFields) {
    if (!(field in body)) continue;
    const value = body[field];
    if (value !== null && typeof value !== "string") return null;
    patch[field] = value;
  }
  return patch;
}

