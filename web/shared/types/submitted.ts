export interface SubmittedEntry {
  tag: string;
  version: number;
  textHash: string;
  at: string;
  snapshotId?: string;
}

export type SubmittedState = {
  submitted: SubmittedEntry | null;
  changed: boolean;
  available?: boolean;
  resumeTag?: string;
};
