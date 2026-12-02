"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ResumeSheet } from "@/shared/ui/resume-sheet";

type SaveState = "saved" | "unsaved" | "saving" | "error";

const AUTOSAVE_DELAY_MS = 5000;

type Props = {
  tag: string;
  locked?: boolean;
  readOnly?: boolean;
  barSlot?: HTMLElement | null;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (version: number) => void;
  onSaveAction?: (save: () => void, enabled: boolean) => void;
  onStatus?: (status: string) => void;
};

async function errorText(res: Response | null, fallback: string): Promise<string> {
  const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
  return data?.error ?? fallback;
}

export function ResumeEditor({ tag, locked = false, readOnly = false, barSlot, onDirtyChange, onSaved, onSaveAction, onStatus }: Props) {
  const [loaded, setLoaded] = useState<{ tag: string; text: string | null } | null>(null);
  const [text, setText] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [modelState, setModelState] = useState<"checking" | "available" | "unavailable">("checking");
  const [convert, setConvert] = useState<"idle" | "confirm" | "running">("idle");
  const [autosave, setAutosave] = useState<boolean | "failed" | null>(null);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [lastSave, setLastSave] = useState<"manual" | "autosave">("manual");
  const textRef = useRef("");
  const saveInFlight = useRef(false);

  useEffect(() => {
    if (readOnly) return;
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
  }, [readOnly, settingsAttempt]);

  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    if (readOnly) return;
    let cancelled = false;
    fetch("/api/resume-convert")
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { available?: boolean }) : null;
        if (!cancelled) setModelState(body?.available === true ? "available" : "unavailable");
      })
      .catch(() => {
        if (!cancelled) setModelState("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [readOnly]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/resumes/${encodeURIComponent(tag)}`)
      .then(async (res) => {
        const body = res.ok ? ((await res.json()) as { text: string | null }) : null;
        if (cancelled) return;
        setLoaded({ tag, text: body?.text ?? null });
        setText(body?.text ?? "");
        setSaveState("saved");
        setLastSave("manual");
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setLoaded({ tag, text: null });
      });
    return () => {
      cancelled = true;
    };
  }, [tag, loadAttempt]);

  useEffect(() => {
    onDirtyChange?.(saveState === "unsaved" || saveState === "error" || saveState === "saving");
    return () => onDirtyChange?.(false);
  }, [saveState, onDirtyChange]);

  const save = useCallback(async (automatic = false) => {
    if (saveInFlight.current || (saveState !== "unsaved" && saveState !== "error")) return;
    saveInFlight.current = true;
    const sent = textRef.current;
    setLastSave(automatic ? "autosave" : "manual");
    setSaveState("saving");
    setError(null);
    const res = await fetch(`/api/resumes/${encodeURIComponent(tag)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: sent }),
    }).catch(() => null);
    if (!res?.ok) {
      saveInFlight.current = false;
      setSaveState("error");
      setError(await errorText(res, "The resume could not be saved."));
      return;
    }
    const data = (await res.json()) as { version: number };
    saveInFlight.current = false;
    // Text typed during the request is not on disk yet.
    setSaveState(textRef.current === sent ? "saved" : "unsaved");
    onSaved(data.version);
  }, [tag, onSaved, saveState]);

  useEffect(() => {
    onSaveAction?.(() => { void save(false); }, !readOnly && (saveState === "unsaved" || saveState === "error"));
  }, [onSaveAction, readOnly, save, saveState]);

  useEffect(() => {
    const value = readOnly ? "" : saveState === "error" ? "Save failed" : saveState === "unsaved" || saveState === "saving" ? "Unsaved" : lastSave === "autosave" ? "Autosaved" : "Saved";
    onStatus?.(value);
  }, [lastSave, onStatus, readOnly, saveState]);

  // The timer restarts on each keystroke and only runs for unsaved text, so a failed save is not retried until the text changes.
  useEffect(() => {
    if (readOnly || autosave !== true || locked || saveState !== "unsaved") return;
    const timer = setTimeout(() => void save(true), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [readOnly, autosave, locked, saveState, text, save]);

  useEffect(() => {
    // The browser would otherwise open its own save-page dialog.
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "s" || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      if (!readOnly && (saveState === "unsaved" || saveState === "error")) void save(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, save, saveState]);

  const current = loaded?.tag === tag ? loaded : null;
  const ready = current?.text != null;

  function retryLoad() {
    setLoaded(null);
    setLoadAttempt((attempt) => attempt + 1);
  }

  function retrySettings() {
    setAutosave(null);
    setSettingsAttempt((attempt) => attempt + 1);
  }

  function edit(value: string) {
    setText(value);
    setSaveState("unsaved");
  }

  async function convertWithModel() {
    setConvert("running");
    setError(null);
    const res = await fetch("/api/resume-convert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }).catch(() => null);
    setConvert("idle");
    if (!res?.ok) {
      setError(await errorText(res, "The model could not convert the resume."));
      return;
    }
    const data = (await res.json()) as { text: string };
    edit(data.text);
  }

  const controls = (
    <>
      <button type="button" className="btn btn-secondary btn-sm" disabled={!ready} onClick={() => window.print()}>
        Export
      </button>
      {!readOnly && modelState !== "unavailable" && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-reserved={modelState === "checking"}
          aria-hidden={modelState === "checking"}
          disabled={!ready || modelState !== "available" || convert !== "idle"}
          onClick={() => setConvert("confirm")}
        >
          Convert with model
        </button>
      )}
    </>
  );

  return (
    <div className="resume-editor">
      {barSlot ? createPortal(controls, barSlot) : <div className="resume-editor-bar">{controls}</div>}
      {!readOnly && (
        <div className="resume-editor-bar resume-convert-row" aria-live="polite">
          {convert === "confirm" && (
            <>
              <span className="fit-words">{`Convert resume? ${text.length} characters.`}</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={convertWithModel}>
                Send
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConvert("idle")}>
                Cancel
              </button>
            </>
          )}
          {convert === "running" && <span className="fit-words">Converting…</span>}
          {convert === "idle" && error && <div role="alert" className="resume-editor-error">{error}</div>}
          {convert === "idle" && !error && autosave === "failed" && (
            <>
              <span className="fit-words">Autosave unavailable</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={retrySettings}>Retry</button>
            </>
          )}
        </div>
      )}
      <div className="resume-editor-panes">
        {ready ? (
          <>
            <textarea
              aria-label="Resume text editor"
              className="input input--textarea resume-editor-input"
              value={text}
              readOnly={readOnly}
              onChange={readOnly ? undefined : (e) => edit(e.target.value)}
              spellCheck
            />
            <ResumeSheet text={text} />
          </>
        ) : (
          <>
            <div className="resume-editor-input resume-editor-placeholder">
              {current === null ? <p className="loading-row">Loading…</p> : (
                <>
                  <div role="alert" className="alert alert-error">The resume could not be opened.</div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={retryLoad}>Retry</button>
                </>
              )}
            </div>
            <div className="resume-sheet-frame" aria-hidden="true" />
          </>
        )}
      </div>
    </div>
  );
}
