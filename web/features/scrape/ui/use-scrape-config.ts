import { useCallback, useEffect, useRef, useState } from "react";
import type { ScrapeConfig } from "@/shared/types/config";

export type SaveState = "saved" | "unsaved" | "saving" | "error";

export const SAVE_TEXT: Record<SaveState, string> = {
  saved: "All changes saved",
  unsaved: "Unsaved changes",
  saving: "Saving changes…",
  error: "Could not save changes.",
};

export function useScrapeConfig() {
  const [config, setConfig] = useState<ScrapeConfig | null>(null);
  const [noProfile, setNoProfile] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [loadError, setLoadError] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const configRef = useRef<ScrapeConfig | null>(null);
  const saveQueue = useRef<Promise<boolean>>(Promise.resolve(true));
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    };
  }, []);

  const load = useCallback(() => fetch("/api/scrape/config")
    .then(async (res) => {
      if (!mounted.current) return;
      if (res.status === 400) {
        setNoProfile(true);
        return;
      }
      if (!res.ok) throw new Error("Could not load scrape settings");
      const data = await res.json() as ScrapeConfig;
      if (!mounted.current) return;
      const loaded = { ...data, backfill_descriptions: data.backfill_descriptions ?? true };
      configRef.current = loaded;
      setConfig(loaded);
    })
    .catch(() => { if (mounted.current) setLoadError(true); }), []);

  useEffect(() => { void load(); }, [load]);

  function retryLoad() {
    setLoadError(false);
    void load();
  }

  async function saveNow(cfg: ScrapeConfig): Promise<boolean> {
    if (mounted.current) setSaveState("saving");
    try {
      const res = await fetch("/api/scrape/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cfg),
      });
      if (mounted.current) setSaveState(res.ok ? "saved" : "error");
      return res.ok;
    } catch {
      if (mounted.current) setSaveState("error");
      return false;
    }
  }

  function save(cfg: ScrapeConfig): Promise<boolean> {
    const pending = saveQueue.current.catch(() => false).then(() => saveNow(cfg));
    saveQueue.current = pending;
    return pending;
  }

  function update(patch: Partial<ScrapeConfig>) {
    const base = configRef.current;
    if (!base) return;
    const next = { ...base, ...patch };
    setConfig(next);
    setSaveState("unsaved");
    configRef.current = next;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      if (mounted.current) void save(next);
    }, 800);
  }

  function flush(): Promise<boolean> {
    if (!configRef.current) return Promise.resolve(false);
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    return save(configRef.current);
  }

  return { config, noProfile, loadError, retryLoad, saveState, update, flush };
}
