import { useCallback, useEffect, useRef, useState } from "react";
import type { ScrapeStatus } from "@/shared/types/scrape-status";

function emptyStatus(): ScrapeStatus {
  return {
    status: "idle",
    started_at: null,
    finished_at: null,
    new_jobs: null,
    total_jobs: null,
    error: null,
    pid: null,
    source_runs: [],
  };
}

export function useScrapeRun() {
  const [status, setStatus] = useState<ScrapeStatus | null>(null);
  const [noProfile, setNoProfile] = useState(false);
  const [running, setRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const cancelling = useRef(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [log, setLog] = useState("");
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const logPollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const mounted = useRef(true);

  const fetchLog = useCallback(async () => {
    try {
      const res = await fetch("/api/scrape/log");
      if (res.ok && mounted.current) setLog(await res.text());
    } catch {
      // A later poll can recover from a transient network error.
    }
  }, []);

  const stopLogPolling = useCallback(() => {
    if (logPollTimer.current) {
      clearInterval(logPollTimer.current);
      logPollTimer.current = null;
    }
  }, []);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = null;
    stopLogPolling();
  }, [stopLogPolling]);

  const startPolling = useCallback(() => {
    if (!mounted.current || pollTimer.current) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/scrape/status");
        if (!res.ok || !mounted.current) return;
        const st: ScrapeStatus = await res.json();
        if (!mounted.current || pollTimer.current !== timer) return;
        setStatus(st);
        if (st.status !== "running") {
          stopPolling();
          setRunning(false);
          void fetchLog();
        }
      } catch {
        // Ignore transient polling failures.
      }
    }, 5000);
    pollTimer.current = timer;

    if (logPollTimer.current) return;
    logPollTimer.current = setInterval(() => { void fetchLog(); }, 1000);
  }, [fetchLog, stopPolling]);

  useEffect(() => {
    mounted.current = true;
    async function load() {
      try {
        const res = await fetch("/api/scrape/status");
        if (!mounted.current) return;
        if (res.status === 400) {
          setNoProfile(true);
          return;
        }
        if (res.ok) {
          const st: ScrapeStatus = await res.json();
          if (!mounted.current) return;
          setStatus(st);
          if (st.status === "running") startPolling();
        }
        void fetchLog();
      } catch {
        // Ignore transient initial status load failure.
      }
    }

    void load();
    return () => {
      mounted.current = false;
      stopPolling();
    };
  }, [fetchLog, startPolling, stopPolling]);

  async function run() {
    setRunError(null);
    setRunning(true);
    try {
      const res = await fetch("/api/scrape/run", { method: "POST" });
      if (!mounted.current) return;
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (!mounted.current) return;
        setRunError(data.error ?? "Failed to start scrape");
        setRunning(false);
        return;
      }
    } catch {
      if (mounted.current) {
        setRunError("Failed to start scrape");
        setRunning(false);
      }
      return;
    }
    if (!mounted.current) return;
    setStatus((s) => ({
      ...(s ?? emptyStatus()),
      status: "running",
      started_at: new Date().toISOString(),
    }));
    startPolling();
  }

  async function cancel() {
    if (status?.status !== "running" || cancelling.current) return;
    cancelling.current = true;
    setIsCancelling(true);
    setRunError(null);
    try {
      const res = await fetch("/api/scrape/cancel", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (mounted.current) setRunError(data.error ?? "Failed to cancel scrape");
        return;
      }
      if (!mounted.current) return;
      stopPolling();
      setRunning(false);
      setStatus((previous) => ({
        ...(previous ?? emptyStatus()),
        status: "cancelled",
        finished_at: new Date().toISOString(),
        pid: null,
      }));
      void fetchLog();
    } catch {
      if (mounted.current) setRunError("Failed to cancel scrape");
    } finally {
      cancelling.current = false;
      if (mounted.current) setIsCancelling(false);
    }
  }

  return {
    status,
    log,
    runError,
    noProfile,
    isRunning: running || isCancelling || status?.status === "running",
    isCancelling,
    run,
    cancel,
  };
}
