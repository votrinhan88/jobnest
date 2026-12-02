"use client";

import { useEffect, useMemo, useState } from "react";
import type { Job } from "@/shared/types/csv";
import type { StatusLogEntry } from "@/shared/types/status-log";
import { buildSankey } from "@/features/statistics/lib/sankey";
import { SankeyChart } from "@/features/statistics/ui/sankey-chart";
import { barWidth, computeStatistics, type Statistics } from "@/features/statistics/lib/statistics";

export default function StatisticsPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [log, setLog] = useState<StatusLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noProfile, setNoProfile] = useState(false);

  const [logError, setLogError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setLoading(true);
      setError(null);
      setLogError(false);
      try {
        const res = await fetch("/api/jobs", { signal });
        if (res.status === 400) {
          setNoProfile(true);
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: Job[] = await res.json();
        setJobs(data);
        try {
          const logRes = await fetch("/api/jobs/log", { signal });
          if (!logRes.ok) throw new Error(`HTTP ${logRes.status}`);
          setLog((await logRes.json()) as StatusLogEntry[]);
        } catch {
          if (signal.aborted) return;
          setLogError(true);
        }
      } catch (e) {
        if (signal.aborted) return;
        setError(e instanceof Error ? e.message : "Failed to load statistics");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, []);

  const stats: Statistics = useMemo(() => computeStatistics(jobs), [jobs]);
  const flow = useMemo(() => buildSankey(log), [log]);
  const flowTotal = flow.links.reduce((sum, link) => sum + (link.source === "" ? link.value : 0), 0);

  if (noProfile) {
    return (
      <div className="page-content page-content--statistics">
        <header className="page-header">
          <h1 className="page-title">Statistics</h1>
        </header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">
            Create a profile
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="page-content page-content--statistics">
      <header className="page-header">
        <h1 className="page-title">Statistics</h1>
      </header>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p className="loading-row page-loading">Loading…</p>
      ) : jobs.length === 0 ? (
        <div className="empty-card">
          <p className="empty-card-text">No data yet.</p>
        </div>
      ) : (
        <>
          <SummaryCards stats={stats} />
          <section className="section flow-card">
            <header className="flow-header">
              <h2 className="section-title">Application flow</h2>
              {!logError && <p className="flow-value">{flowTotal} of {stats.total} jobs</p>}
            </header>
            {logError ? (
              <div className="alert alert-error">Could not load the status log.</div>
            ) : (
              <SankeyChart graph={flow} />
            )}
          </section>
          <section className="section">
            <h2 className="section-title">Jobs reviewed per week</h2>
            <Timeline stats={stats} />
          </section>
          <section className="section">
            <h2 className="section-title">Breakdown</h2>
            <div className="breakdown-grid">
              <TopList
                title="Top companies"
                items={stats.topCompanies}
                empty="No companies recorded."
              />
              <TopList
                title="Top locations"
                items={stats.topLocations}
                empty="No locations recorded."
              />
            </div>
          </section>
          <section className="section">
            <h2 className="section-title">Job characteristics</h2>
            <div className="statistics-facet-grid">
              <TopList
                title="Countries"
                items={stats.facets.countries}
                empty="No countries recorded."
              />
              <TopList
                title="Cities"
                items={stats.facets.cities}
                empty="No cities recorded."
              />
              <TopList
                title="Work modes"
                items={stats.facets.workModes}
                empty="No work modes recorded."
              />
              <TopList
                title="Seniority"
                items={stats.facets.seniorities}
                empty="No seniority values recorded."
              />
              <TopList
                title="Employment type"
                items={stats.facets.employmentTypes}
                empty="No employment types recorded."
              />
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function SummaryCards({ stats }: { stats: Statistics }) {
  const cards = [
    { label: "Total jobs", value: stats.total, tone: "neutral" },
    { label: "Not yet reviewed", value: stats.untriaged, tone: "neutral" },
    { label: "Active", value: stats.active, tone: "applied" },
    { label: "Remote", value: stats.remote, tone: "neutral" },
    { label: "Archived", value: stats.archived, tone: "skipped" },
  ];
  return (
    <div className="stat-grid">
      {cards.map((c) => (
        <div key={c.label} className={`stat-card stat-card--${c.tone}`}>
          <div className="stat-value">{c.value}</div>
          <div className="stat-label">{c.label}</div>
        </div>
      ))}
    </div>
  );
}

function Timeline({ stats }: { stats: Statistics }) {
  if (stats.timeline.length === 0) {
    return <p className="empty-state">No status changes recorded yet.</p>;
  }
  const max = Math.max(1, ...stats.timeline.map((t) => t.count));
  return (
    <div className="timeline">
      {stats.timeline.map((point) => (
        <div key={point.label} className="timeline-row">
          <span className="timeline-label">{point.label}</span>
          <div
            className="timeline-bar"
            aria-hidden="true"
            style={{ width: `${(point.count / max) * 100}%` }}
          />
          <span className="timeline-count">{point.count}</span>
        </div>
      ))}
    </div>
  );
}

function TopList({
  title,
  items,
  empty,
}: {
  title: string;
  items: { name: string; count: number }[];
  empty: string;
}) {
  const max = Math.max(0, ...items.map((item) => item.count));
  return (
    <div className="top-card">
      <h3 className="top-title">{title}</h3>
      {items.length === 0 ? (
        <p className="empty-state">{empty}</p>
      ) : (
        <ol className="top-list">
          {items.map((item) => (
            <li key={item.name} className="top-item">
              <span className="top-bar" aria-hidden="true" style={{ width: barWidth(item.count, max) }} />
              <span className="top-name" title={item.name}>
                {item.name}
              </span>
              <span className="top-count">{item.count}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
