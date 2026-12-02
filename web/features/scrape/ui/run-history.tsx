import { Disclosure } from "@/shared/ui/disclosure";
import { formatDate } from "@/shared/lib/date-format";
import { useEffect, useState } from "react";
import type { ScrapeStatus } from "@/shared/types/scrape-status";

function formatDuration(started: string | null, finished: string | null): string {
  if (!started || !finished) return "—";
  const ms = new Date(finished).getTime() - new Date(started).getTime();
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  return `${Math.floor(totalSec / 60)}m ${totalSec % 60}s`;
}

export function RunHistory() {
  const [history, setHistory] = useState<ScrapeStatus[]>([]);

  useEffect(() => {
    fetch("/api/scrape/history")
      .then((r) => r.ok ? r.json() : [])
      .then(setHistory)
      .catch(() => {});
  }, []);

  return (
    <div className="run-history-slot">
      {history.length > 0 && (
    <Disclosure title="Run history" meta={<span className="muted disclosure-meta">({history.length} runs)</span>}>
      <div style={{ overflowX: "auto" }}>
        <table className="history-table">
          <thead>
            <tr>
              <th>Started</th>
              <th>Duration</th>
              <th>New</th>
              <th>Total</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {history.map((run, i) => (
              <tr key={i}>
                <td className="mono history-ts">
                  {run.started_at ? formatDate(run.started_at, "dateTime") : "—"}
                </td>
                <td className="history-duration">
                  {formatDuration(run.started_at, run.finished_at)}
                </td>
                <td className="mono">{run.new_jobs ?? "—"}</td>
                <td className="mono">{run.total_jobs ?? "—"}</td>
                <td>
                  {run.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Disclosure>
      )}
    </div>
  );
}
