"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

export function useDocumentRefresh<Result>({
  endpoint, ready, paused = false, apply,
}: {
  endpoint: string;
  ready: boolean;
  paused?: boolean;
  apply: (result: Result, discard: boolean) => boolean | null;
}) {
  const [changed, setChanged] = useState(false);
  const observed = useRef<{ endpoint: string; etag: string | null; pending?: Result } | null>(null);
  const remember = useCallback((response: Response) => {
    observed.current = { endpoint, etag: response.headers?.get("ETag") ?? null };
    setChanged(false);
  }, [endpoint]);

  function reload() {
    const current = observed.current;
    if (current?.endpoint !== endpoint || current.pending === undefined || paused) return;
    if (apply(current.pending, true)) {
      observed.current = { endpoint, etag: current.etag };
      setChanged(false);
    }
  }

  const accept = useEffectEvent((result: Result) => paused ? null : apply(result, false));

  useEffect(() => {
    if (!ready || paused) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    let request: AbortController | undefined;
    const isVisible = () => document.visibilityState !== "hidden";

    async function check() {
      if (!isVisible() || request) return;
      const controller = new AbortController();
      request = controller;
      const previous = observed.current;
      const etag = previous?.endpoint === endpoint ? previous.etag : null;
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal,
          cache: "no-store",
          ...(etag ? { headers: { "If-None-Match": etag } } : {}),
        });
        if (!response.ok) return;
        const result = await response.json() as Result;
        if (controller.signal.aborted || !isVisible() || observed.current !== previous) return;
        const applied = accept(result);
        if (applied === null) return;
        observed.current = {
          endpoint,
          etag: response.headers?.get("ETag") ?? null,
          ...(applied ? {} : { pending: result }),
        };
        setChanged(!applied);
      } catch {
        // The next check retries a transient failure.
      } finally {
        if (request === controller) request = undefined;
      }
    }

    function stop() {
      clearInterval(timer);
      request?.abort();
      request = undefined;
    }

    function visibilityChanged() {
      stop();
      if (!isVisible()) return;
      timer = setInterval(check, 4000);
      void check();
    }

    if (isVisible()) timer = setInterval(check, 4000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      stop();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [endpoint, paused, ready]);

  return { changed, reload, remember };
}
