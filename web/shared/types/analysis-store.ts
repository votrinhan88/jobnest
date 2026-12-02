import type { Analysis } from "@/shared/lib/analysis";

export interface SavedAnalysis {
  model: string;
  created_at: string;
  tag: string;
  resume_version: number;
  resume_hash: string;
  job_hash: string;
  analysis: Analysis;
}
