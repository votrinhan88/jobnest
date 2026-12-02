export type FinishedCard =
  | { kind: "scrape-finished"; status: "done" }
  | { kind: "scrape-finished"; status: "error"; reason: string }
  | { kind: "descriptions-filled"; count: number };

export type FinishedNotification = FinishedCard & { id: string };
export type Notification =
  | FinishedNotification
  | { id: "live-scrape"; kind: "live-scrape"; sources: string[]; newJobs: number; percent: number }
  | { id: "live-backfill"; kind: "live-backfill"; left: number; waitSeconds: number | null; percent: number };
