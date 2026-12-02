export interface ResumeMeta {
  tag: string;
  ext: string;
  importedAt: string;
  version: number;
  textHash: string;
  edited?: boolean;
  editedAt?: string;
  parent?: string;
  snapshotOf?: string;
  snapshotId?: string;
  resumeId?: string;
  locked?: boolean;
  // Version that the last Lock froze. A save while version equals this value starts the next version.
  lockedVersion?: number;
}
