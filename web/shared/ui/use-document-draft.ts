"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type SaveState = "saved" | "unsaved" | "saving" | "error";

export async function documentErrorText(response: Response | null, fallback: string) {
  const data = (await response?.json().catch(() => null)) as { error?: string } | null | undefined;
  return data?.error ?? fallback;
}

export function useDocumentDraft<Result>({
  endpoint, readOnly, locked, active = true, paused = false, saveError, onSaved,
}: {
  endpoint: string;
  readOnly: boolean;
  locked: boolean;
  active?: boolean;
  paused?: boolean;
  saveError: string;
  onSaved: (result: Result) => void;
}) {
  const [text, setText] = useState("");
  const [state, setState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [lastSave, setLastSave] = useState<"manual" | "autosave">("manual");
  const [autosave, setAutosave] = useState<boolean | "failed" | null>(null);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const textRef = useRef("");
  const savedText = useRef("");
  const saveInFlight = useRef(false);

  useEffect(() => {
    if (!active || readOnly) return;
    const controller = new AbortController();
    async function loadAutosave() {
      const options = { signal: controller.signal };
      try {
        const profiles = await fetch("/api/profiles", options);
        const profile = profiles.ok ? await profiles.json() as { active?: string } : null;
        if (!profile?.active) throw new Error("Missing profile");
        const settings = await fetch(`/api/profile-settings?profile=${encodeURIComponent(profile.active)}`, options);
        const body = settings.ok ? await settings.json() as { autosave?: boolean } : null;
        if (!controller.signal.aborted) setAutosave(typeof body?.autosave === "boolean" ? body.autosave : "failed");
      } catch {
        if (!controller.signal.aborted) setAutosave("failed");
      }
    }
    void loadAutosave();
    return () => controller.abort();
  }, [active, readOnly, settingsAttempt]);

  const reset = useCallback((value: string) => {
    textRef.current = value;
    savedText.current = value;
    setText(value);
    setState("saved");
    setLastSave("manual");
    setError(null);
  }, []);

  function edit(value: string) {
    textRef.current = value;
    setText(value);
    if (!saveInFlight.current) setState("unsaved");
  }

  function retrySettings() {
    setAutosave(null);
    setSettingsAttempt((attempt) => attempt + 1);
  }

  const canSave = active && !paused && !readOnly && (state === "unsaved" || state === "error");
  const save = useCallback(async (automatic = false) => {
    if (!canSave || saveInFlight.current) return;
    saveInFlight.current = true;
    const sent = textRef.current;
    setLastSave(automatic ? "autosave" : "manual");
    setState("saving");
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: sent }),
      }).catch(() => null);
      if (!response?.ok) {
        setError(await documentErrorText(response, saveError));
        setState("error");
        return;
      }
      const data = (await response.json()) as Result;
      savedText.current = sent;
      setState(textRef.current === sent ? "saved" : "unsaved");
      onSaved(data);
    } catch {
      setError(saveError);
      setState("error");
    } finally {
      saveInFlight.current = false;
    }
  }, [canSave, endpoint, onSaved, saveError]);

  useEffect(() => {
    if (autosave !== true || locked || state !== "unsaved" || !canSave) return;
    const timer = setTimeout(() => void save(true), 5000);
    return () => clearTimeout(timer);
  }, [autosave, canSave, locked, save, state, text]);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "s" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      void save();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, save]);

  const status = readOnly ? "" : state === "error" ? "Save failed" : state !== "saved" ? "Unsaved" : lastSave === "autosave" ? "Autosaved" : "Saved";
  const dirty = state !== "saved";
  function refreshText(value: string, discard: boolean, normalize: (text: string) => string): boolean | null {
    if (saveInFlight.current) return null;
    if (!discard) {
      if (value === savedText.current || value === normalize(savedText.current)) return true;
      if (dirty || textRef.current !== savedText.current) return false;
    }
    reset(value);
    return true;
  }

  return { text, edit, reset, refreshText, save, canSave, status, dirty, saving: state === "saving", error, setError, autosave, retrySettings };
}
