"use client";

import { useEffect, useRef, useState } from "react";
import type { DiscoveredBoard } from "@/features/scrape/lib/board-discovery";
import { ScheduleSelect } from "@/features/scrape/ui/schedule-select";
import { JobspyUpdateNotice } from "@/features/scrape/ui/jobspy-update-notice";
import { SourceRunsTable } from "@/features/scrape/ui/source-runs-table";
import { SaveIcon, LoadIcon } from "@/features/scrape/ui/icons";
import { LinesInput, LineCount, parseLines } from "@/features/scrape/ui/lines-input";
import { RunHistory } from "@/features/scrape/ui/run-history";
import { LogSpoiler, ScrapeProgress, StatusBanner } from "@/features/scrape/ui/run-output";
import { PROVIDERS, SITES } from "@/features/scrape/lib/scrape-options";
import { SuggestedBoards } from "@/features/scrape/ui/suggested-boards";
import { SAVE_TEXT, useScrapeConfig } from "@/features/scrape/ui/use-scrape-config";
import { useScrapeRun } from "@/features/scrape/ui/use-scrape-run";

type BackfillView = { status: string; left: number; wait_s: number };

export default function ScrapePage() {
  const { config, noProfile: noConfigProfile, loadError, retryLoad, saveState, update: updateConfig, flush: flushConfig } = useScrapeConfig();
  const { status, log, runError, noProfile: noRunProfile, isRunning, isCancelling, run: runScrape, cancel } = useScrapeRun();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [keywordsNotif, setKeywordsNotif] = useState<string | null>(null);
  const keywordsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [jobText, setJobText] = useState("");
  const [backfillState, setBackfillState] = useState<BackfillView | null>(null);
  const jobTextInitialized = useRef(false);
  const noProfile = noConfigProfile || noRunProfile;

  useEffect(() => {
    if (config && !jobTextInitialized.current) {
      setJobText(config.job.join("\n"));
      jobTextInitialized.current = true;
    }
  }, [config]);

  useEffect(() => {
    if (!config?.backfill_descriptions) return;
    let active = true;
    const refresh = () => fetch("/api/backfill").then((res) => res.ok ? res.json() : null).then((state) => { if (active && state) setBackfillState(state); }).catch(() => undefined);
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [config?.backfill_descriptions]);

  useEffect(() => () => clearTimeout(keywordsTimer.current), []);

  function notifyKeywords(message: string) {
    clearTimeout(keywordsTimer.current);
    setKeywordsNotif(message);
    keywordsTimer.current = setTimeout(() => setKeywordsNotif(null), 3000);
  }

  async function handleRun() {
    if (await flushConfig()) await runScrape();
  }

  async function saveKeywords() {
    if (!config) return;
    const job = parseLines(jobText);
    const res = await fetch("/api/keywords", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keywords: job }),
    });
    if (!res.ok) {
      notifyKeywords("Could not save job titles");
      return;
    }
    const { keywords } = await res.json();
    notifyKeywords(`${keywords.length} job title${keywords.length === 1 ? "" : "s"} saved`);
  }

  async function loadKeywords() {
    const res = await fetch("/api/keywords");
    if (res.status === 404) {
      notifyKeywords("No saved job titles");
      return;
    }
    if (!res.ok) {
      notifyKeywords("Could not load job titles");
      return;
    }
    const { keywords } = await res.json();
    jobTextInitialized.current = true;
    updateConfig({ job: keywords });
    setJobText(keywords.join("\n"));
    flushConfig();
    notifyKeywords(`${keywords.length} job title${keywords.length === 1 ? "" : "s"} loaded`);
  }

  if (noProfile) {
    return (
      <div className="page-content page-content--medium">
        <header className="page-header">
          <h1 className="page-title">Scrape</h1>
        </header>
        <div className="empty-card">
          <p className="empty-card-text">No active profile.</p>
          <a href="/profile" className="btn btn-primary">Create a profile</a>
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="page-content page-content--medium">
        {loadError ? (
          <div className="alert alert-error" role="alert">
            Could not load scrape settings
            <button type="button" className="link-btn" onClick={retryLoad}>Retry</button>
          </div>
        ) : <p className="loading-row page-loading">Loading…</p>}
      </div>
    );
  }

  const runLabel = isRunning ? "Running…" : "Run scrape";
  const advancedCount = [config.title_exclude, config.exclude_companies, config.companies].filter(
    (list) => list.length > 0
  ).length;

  function addBoard(board: DiscoveredBoard) {
    if (!config) return;
    updateConfig({ companies: [...config.companies, `${board.entry}:${board.name}`] });
    flushConfig();
  }

  return (
    <div className="page-content page-content--medium">
      <header className="page-header page-header--row">
        <div>
          <h1 className="page-title">Scrape</h1>
        </div>
      </header>

      <fieldset className="settings-frame" role="group" aria-label="Scrape settings">
        <div className="settings-head">
          <h2 className="settings-title">Scrape settings</h2>
          <span role="status" className={`save-state save-state--${saveState}`}>
            {SAVE_TEXT[saveState]}
            {saveState === "error" && (
              <button type="button" className="link-btn" onClick={flushConfig}>
                Retry
              </button>
            )}
          </span>
          <div className="scrape-actions">
            <div className="scrape-cancel-slot">
              {status?.status === "running" && (
                <button
                  className="btn btn-secondary"
                  type="button"
                  aria-label="Cancel scrape"
                  onClick={cancel}
                  disabled={isCancelling}
                >
                  Cancel
                </button>
              )}
            </div>
            <button
              className="btn btn-primary scrape-run-btn"
              type="button"
              onClick={handleRun}
              disabled={isRunning}
              aria-busy={isRunning}
            >
              {isRunning && <span className="spinner" aria-hidden="true" />}
              {runLabel}
            </button>
          </div>
        </div>
        <div className="form-grid settings-grid">
        <div className="form-field form-field--full">
          <label className="form-label">Job sites</label>
          <div className="checkbox-group">
            {SITES.map((site) => (
              <label
                key={site.id}
                className={`checkbox-label${site.unavailable ? " checkbox-label--unavailable" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={config.site_name.includes(site.id)}
                  disabled={!!site.unavailable}
                  onChange={(e) => {
                    if (site.unavailable) return;
                    const next = e.target.checked
                      ? [...config.site_name, site.id]
                      : config.site_name.filter((s) => s !== site.id);
                    updateConfig({ site_name: next });
                  }}
                />
                {site.label}
              </label>
            ))}
          </div>
        </div>

        <div className="form-field settings-textarea-field">
          <div className="form-field-head">
            <label className="form-label" htmlFor="job-titles">Job titles</label>
            <button
              type="button"
              className="icon-btn"
              aria-label="Save job titles"
              onClick={saveKeywords}
            >
              <SaveIcon />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Load job titles"
              onClick={loadKeywords}
            >
              <LoadIcon />
            </button>
          </div>
          <textarea
            id="job-titles"
            className="input input--textarea"
            rows={5}
            value={jobText}
            onChange={(e) => {
              jobTextInitialized.current = true;
              setJobText(e.target.value);
            }}
            onBlur={() => {
              const job = parseLines(jobText);
              setJobText(job.join("\n"));
              updateConfig({ job });
              flushConfig();
            }}
            placeholder={"AI Engineer\nML Engineer\nData Scientist"}
          />
          <LineCount lines={parseLines(jobText)} feedback={keywordsNotif} />
        </div>
        <LinesInput
          label="Locations"
          className="settings-textarea-field"
          rows={3}
          showCount
          values={config.location}
          onChange={(v) => updateConfig({ location: v })}
          onFlush={flushConfig}
          placeholder={"Australia\nVietnam\nRemote"}
        />

        <div className="form-field">
          <label className="form-label" htmlFor="results-wanted">Results per search</label>
          <input
            id="results-wanted"
            className="input input--sm"
            type="number"
            min={1}
            max={100}
            value={config.results_wanted}
            onChange={(e) =>
              updateConfig({ results_wanted: parseInt(e.target.value) || 20 })
            }
          />
        </div>

        <div className="form-field">
          <label className="form-label">Schedule</label>
          <ScheduleSelect
            value={config.schedule}
            onChange={(v) => updateConfig({ schedule: v })}
          />
        </div>
        <div className="form-field">
          <label className="checkbox-label">
            <input type="checkbox" checked={config.backfill_descriptions} onChange={(e) => updateConfig({ backfill_descriptions: e.target.checked })} />
            Fill descriptions after scrape
          </label>
        </div>
        </div>

        <div className="settings-advanced">
          <button
            type="button"
            role="switch"
            aria-checked={showAdvanced}
            className="switch-row"
            onClick={() => setShowAdvanced((v) => !v)}
          >
            <span className="switch-track" aria-hidden="true">
              <span className="switch-knob" />
            </span>
            Advanced settings
            <span className="muted" style={{ fontWeight: 400 }}>
              {advancedCount} configured
            </span>
          </button>
          <div role="group" aria-label="Advanced settings" hidden={!showAdvanced}>
          <div className="form-grid advanced-grid">
        <div className="form-field form-field--full">
          <label className="form-label">ATS crawlers</label>
          <div className="checkbox-group">
            {PROVIDERS.map((provider) => (
              <label key={provider.id} className="checkbox-label">
                <input
                  type="checkbox"
                  checked={config.providers.includes(provider.id)}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...config.providers, provider.id]
                      : config.providers.filter((p) => p !== provider.id);
                    updateConfig({ providers: next });
                  }}
                />
                {provider.label}
              </label>
            ))}
          </div>
        </div>

        <LinesInput
          label="Exclude titles containing"
          values={config.title_exclude}
          onChange={(v) => updateConfig({ title_exclude: v })}
          onFlush={flushConfig}
          placeholder={"Senior\nManager\nDirector"}
        />
        <LinesInput
          label="Exclude companies"
          values={config.exclude_companies}
          onChange={(v) => updateConfig({ exclude_companies: v })}
          onFlush={flushConfig}
          placeholder={"Acme Corp\nRecruitment Agency"}
        />
        <LinesInput
          label="Company boards"
          values={config.companies}
          onChange={(v) => updateConfig({ companies: v })}
          onFlush={flushConfig}
          placeholder={"greenhouse:gitlab:GitLab\nlever:acme:Acme\nashby:ramp:Ramp\nworkday:nvidia.wd5/NVIDIAExternalCareerSite:NVIDIA"}
        />
          </div>
          <SuggestedBoards onAdd={addBoard} />
          </div>
        </div>
      </fieldset>

      <section className="scrape-output" role="region" aria-label="Scrape output">
        {config.backfill_descriptions && backfillState && ["running", "waiting", "paused"].includes(backfillState.status) && (backfillState.status === "paused" ? <p>Backfill: paused</p> : <p>Backfill: {backfillState.left} left, next in {formatBackfillWait(backfillState.wait_s)}</p>)}
        <StatusBanner status={status} />
        {runError && <div className="alert alert-error" role="alert">{runError}</div>}
        {isRunning && <ScrapeProgress log={log} isRunning={isRunning} />}
        {status && status.status !== "running" && <SourceRunsTable runs={status.source_runs} />}
        <LogSpoiler log={log} isRunning={isRunning} />
        <RunHistory />
      </section>
      <JobspyUpdateNotice />
    </div>
  );
}

function formatBackfillWait(seconds: number): string {
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)} h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)} min`;
  return `${seconds} s`;
}
