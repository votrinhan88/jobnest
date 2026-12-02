export interface ClearedFork {
  tag: string;
  parent: string;
  identity?: string;
}

export interface TrashEntry {
  id: string;
  tags: string[];
  cleared: ClearedFork[];
  deletedAt: string;
  external?: Record<string, string>;
}
