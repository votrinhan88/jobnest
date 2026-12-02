"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ResumeSheet } from "@/shared/ui/resume-sheet";
import { TogglePill } from "@/shared/ui/toggle-pill";
import {
  hasUnresolvedMarker,
  renderMergePreview,
  type MergeConflictSlot,
  type MergePick,
  type MergePickChoice,
  type MergeTemplate,
} from "@/shared/lib/resumes/merge";

interface MergePayload {
  tag: string;
  forkFromVersion?: number;
  forkVersion: number;
  baseTag: string;
  parentTag: string;
  forkHash: string;
  template: MergeTemplate;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ready"; data: MergePayload }
  | { kind: "blocked"; reason: string; message: string };

interface SlotResolution {
  pick: MergePickChoice;
  text: string;
}

type ContentMode = "diff" | "document";

function textForChoice(slot: MergeConflictSlot, choice: Exclude<MergePickChoice, "custom">): string {
  if (choice === "fork") return slot.ours.join("\n");
  if (choice === "parent") return slot.theirs.join("\n");
  return [...slot.ours, ...slot.theirs].join("\n");
}

function defaultMessageForReason(reason: string): string {
  switch (reason) {
    case "locked":
      return "Locked. Cannot change.";
    case "no_parent":
      return "This resume has no parent.";
    case "no_conflicts":
      return "No conflicts to resolve.";
    case "not_found":
      return "Resume not found.";
    default:
      return "Merge could not be loaded.";
  }
}

function pickButtonsFor(slot: MergeConflictSlot): { choice: Exclude<MergePickChoice, "custom">; label: string }[] {
  if (slot.kind === "section_delete") {
    if (slot.ours.length > 0) {
      return [
        { choice: "fork", label: "Keep section" },
        { choice: "parent", label: "Delete section" },
      ];
    }
    return [
      { choice: "parent", label: "Keep section" },
      { choice: "fork", label: "Delete section" },
    ];
  }
  if (slot.kind === "section_order") {
    return [
      { choice: "fork", label: "Old fork" },
      { choice: "parent", label: "New parent" },
    ];
  }
  return [
    { choice: "fork", label: "Old fork" },
    { choice: "parent", label: "New parent" },
    { choice: "both", label: "Both" },
  ];
}

export function MergeResolver({ tag }: { tag: string }) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>(() =>
    tag ? { kind: "loading" } : { kind: "blocked", reason: "missing_tag", message: "No resume tag selected." }
  );
  const [content, setContent] = useState<ContentMode>("diff");
  const [picksById, setPicksById] = useState<Record<string, SlotResolution>>({});
  const [documentText, setDocumentText] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [applyError, setApplyError] = useState<{ message: string; stale: boolean } | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const leavingRef = useRef(false);

  const backHref = tag ? `/resume?tag=${encodeURIComponent(tag)}` : "/resume";

  const reload = useCallback(() => {
    if (!tag) {
      setState({ kind: "blocked", reason: "missing_tag", message: "No resume tag selected." });
      return;
    }
    setState({ kind: "loading" });
    setPicksById({});
    setDocumentText(null);
    setConfirmCancel(false);
    setApplyError(null);
    setReloadCount((n) => n + 1);
  }, [tag]);

  useEffect(() => {
    if (!tag) return;
    let cancelled = false;
    async function fetchMerge() {
      const res = await fetch(`/api/resumes/${encodeURIComponent(tag)}/merge`).catch(() => null);
      if (cancelled) return;
      if (!res) {
        setState({ kind: "blocked", reason: "network", message: "Merge could not be loaded." });
        return;
      }
      const body = (await res.json().catch(() => null)) as (MergePayload & { error?: string; reason?: string }) | null;
      if (cancelled) return;
      if (!res.ok || !body?.template) {
        const reason = body?.reason ?? "error";
        const message = typeof body?.error === "string" ? body.error : defaultMessageForReason(reason);
        setState({ kind: "blocked", reason, message });
        return;
      }
      setState({ kind: "ready", data: body });
    }
    void fetchMerge();
    return () => {
      cancelled = true;
    };
  }, [tag, reloadCount]);

  const hasUnsaved = Object.keys(picksById).length > 0 || documentText !== null;

  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved]);

  const conflicts = useMemo(() => (state.kind === "ready" ? state.data.template.conflicts : []), [state]);

  const pickList: MergePick[] = useMemo(
    () =>
      conflicts
        .filter((slot) => picksById[slot.id] !== undefined)
        .map((slot) => {
          const entry = picksById[slot.id];
          return entry.pick === "custom" ? { id: slot.id, pick: "custom", text: entry.text } : { id: slot.id, pick: entry.pick };
        }),
    [conflicts, picksById]
  );

  const previewText = useMemo(() => {
    if (state.kind !== "ready") return "";
    return renderMergePreview(state.data.template, pickList);
  }, [state, pickList]);

  const wholeDocValue = documentText ?? previewText;
  const wholeDocHasMarkers = hasUnresolvedMarker(wholeDocValue);
  const resolvedCount = documentText !== null && !wholeDocHasMarkers && documentText.trim() !== ""
    ? conflicts.length
    : pickList.length;
  const allResolved =
    documentText !== null
      ? !wholeDocHasMarkers && documentText.trim() !== ""
      : conflicts.length > 0 && pickList.length === conflicts.length;

  function choosePick(slot: MergeConflictSlot, choice: Exclude<MergePickChoice, "custom">) {
    setDocumentText(null);
    setApplyError(null);
    setPicksById((prev) => ({
      ...prev,
      [slot.id]: { pick: choice, text: textForChoice(slot, choice) },
    }));
  }

  function editSlotResult(slot: MergeConflictSlot, value: string) {
    setDocumentText(null);
    setApplyError(null);
    setPicksById((prev) => ({
      ...prev,
      [slot.id]: { pick: "custom", text: value },
    }));
  }

  function leaveToResume() {
    leavingRef.current = true;
    router.push(backHref);
  }

  async function apply() {
    if (state.kind !== "ready" || !allResolved || submitting) return;
    setSubmitting(true);
    setApplyError(null);
    const payload =
      documentText !== null
        ? { forkHash: state.data.forkHash, parentTag: state.data.parentTag, document: documentText }
        : { forkHash: state.data.forkHash, parentTag: state.data.parentTag, picks: pickList };

    const res = await fetch(`/api/resumes/${encodeURIComponent(state.data.tag)}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);

    setSubmitting(false);
    if (!res?.ok) {
      const failure = (await res?.json().catch(() => null)) as { error?: string; reason?: string } | null;
      const stale = res?.status === 409 && failure?.reason === "stale";
      setApplyError({
        message: typeof failure?.error === "string" ? failure.error : "Apply failed.",
        stale,
      });
      return;
    }

    leaveToResume();
  }

  if (state.kind === "loading") {
    return (
      <div className="page-content page-content--full">
        <p className="loading-row">Loading…</p>
      </div>
    );
  }

  if (state.kind === "blocked") {
    return (
      <div className="page-content page-content--large">
        <header className="page-header">
          <h1 className="page-title">{tag ? `Merge ${tag}` : "Merge"}</h1>
        </header>
        <div className="empty-card">
          <p className="empty-card-text">{state.message}</p>
          <div className="resume-actions">
            <Link href={backHref} className="btn btn-secondary">
              Back to Resume
            </Link>
            {state.reason === "network" && (
              <button type="button" className="btn btn-primary" onClick={reload}>
                Retry
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const { data } = state;

  return (
    <div className={content === "document" ? "page-content page-content--full resume-merge-page resume-merge-page--result" : "page-content page-content--full resume-merge-page"}>
      <header className="resume-merge-head">
        <div className="resume-merge-title-group">
          <button
            type="button"
            className="btn btn-secondary resume-back"
            aria-label="Back"
            onClick={() => {
              if (hasUnsaved) setConfirmCancel(true);
              else leaveToResume();
            }}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <h1 className="page-title">{`Merge ${data.tag}`}</h1>
          <div className="resume-merge-versions muted mono" role="group" aria-label="Merge version transitions">
            <span>
              {`Fork: ${data.tag}${data.forkFromVersion === undefined ? "" : ` v${data.forkFromVersion} →`} v${data.forkVersion}`}
            </span>
            <span>{`Base: ${data.baseTag} → ${data.parentTag}`}</span>
          </div>
        </div>

        <div className="resume-merge-controls">
          <div className="resume-merge-toggles" role="group" aria-label="Content">
            <TogglePill
              type="button"
              pressed={content === "diff"}
              onClick={() => setContent("diff")}
            >
              Diff-only
            </TogglePill>
            <TogglePill
              type="button"
              pressed={content === "document"}
              onClick={() => setContent("document")}
            >
              Result
            </TogglePill>
          </div>

          <span className="count-badge">{`${resolvedCount} of ${conflicts.length}`}</span>

          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={confirmCancel}
            onClick={() => setConfirmCancel(!confirmCancel)}
          >
            Cancel
          </button>
          {confirmCancel && (
            <div className="resume-merge-confirm" role="group" aria-label="Confirm cancel">
              <span className="delete-confirm-label">Discard changes?</span>
              <button type="button" className="btn btn-sm btn-danger" onClick={leaveToResume}>
                Discard
              </button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setConfirmCancel(false)}>
                Keep
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary resume-merge-apply"
            disabled={!allResolved || submitting}
            onClick={() => void apply()}
          >
            {submitting ? "Applying…" : "Apply"}
          </button>
        </div>
      </header>

      {applyError && (
        <div role="alert" className="alert alert-error resume-merge-alert">
          <span>{applyError.message}</span>
          {applyError.stale && (
            <button type="button" className="btn btn-sm btn-secondary" onClick={reload}>
              Reload
            </button>
          )}
        </div>
      )}

      {content === "document" ? (
        <>
          {documentText !== null && wholeDocHasMarkers && (
            <div role="alert" className="alert alert-error">
              Unresolved markers remain.
            </div>
          )}
          <section className="resume-editor-panes resume-merge-panes">
            <textarea
              className="input mono resume-merge-document"
              aria-label="Merged document"
              value={wholeDocValue}
              onChange={(event) => {
                setApplyError(null);
                setDocumentText(event.target.value);
              }}
            />
            <ResumeSheet text={wholeDocValue} />
          </section>
        </>
) : (
        <ul
          className="resume-conflicts"
          aria-label="Conflicts"
        >
          {conflicts.map((slot, index) => {
            const resolution = picksById[slot.id];
            const buttons = pickButtonsFor(slot);
            return (
              <li key={slot.id} className="resume-conflict resume-merge-card">
                <div className="resume-merge-card-head">
                  <div className="resume-merge-meta">
                    <span className="resume-item-tag">{`Conflict ${index + 1}`}</span>
                    {slot.section !== undefined && (
                      <span>
                        <span className="muted">Section </span>
                        <span className="mono">{slot.section}</span>
                      </span>
                    )}
                    {slot.line !== undefined && (
                      <span>
                        <span className="muted">Line </span>
                        <span className="mono">{slot.line}</span>
                      </span>
                    )}
                    {slot.kind === "section_delete" && <span className="muted">Section delete</span>}
                    {slot.kind === "section_order" && <span className="muted">Section order</span>}
                  </div>
                  <div className="resume-actions" role="group" aria-label={`Choices for conflict ${index + 1}`}>
                    {buttons.map((button) => (
                      <TogglePill
                        key={button.choice}
                        pressed={resolution?.pick === button.choice}
                        onClick={() => choosePick(slot, button.choice)}
                      >
                        {button.label}
                      </TogglePill>
                    ))}
                  </div>
                </div>

                <div className="resume-merge-grid">
                  {(
                    [
                      ["Old parent", slot.base],
                      ["Old fork", slot.ours],
                      ["New parent", slot.theirs],
                    ] as const
                  ).map(([label, lines]) => (
                    <div key={label} className="resume-merge-pane">
                      <span className="muted">{label}</span>
                      <pre className="mono">{lines.join("\n")}</pre>
                    </div>
                  ))}
                  <div className="resume-merge-pane resume-merge-pane--result">
                    <label htmlFor={`merge-result-${slot.id}`} className="muted">
                      New fork
                    </label>
                    <textarea
                      id={`merge-result-${slot.id}`}
                      aria-label={`New fork for conflict ${index + 1}`}
                      className="input mono resume-merge-result"
                      rows={Math.max(3, slot.ours.length, slot.theirs.length, slot.base.length)}
                      value={resolution?.text ?? ""}
                      onChange={(event) => editSlotResult(slot, event.target.value)}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
