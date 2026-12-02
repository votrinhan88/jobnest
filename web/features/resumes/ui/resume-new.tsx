"use client";

import { type KeyboardEvent, useState } from "react";
import type { ResumeMeta } from "@/shared/types/resumes/meta-store";
import { RESUME_TEMPLATE } from "@/features/resumes/lib/template";
import { isValidTag } from "@/shared/lib/tag";
import { DocumentCreateActions, DocumentField } from "@/shared/ui/document-workspace";
import { useDocumentCreate } from "@/shared/ui/use-document-create";
import { documentErrorText } from "@/shared/ui/use-document-draft";
import { TogglePill } from "@/shared/ui/toggle-pill";

type Source = "template" | "fork" | "file";

const IMPORT_FAILED = "The resume could not be created.";

function defaultTag(existing: string[]): string {
  if (!existing.includes("resume")) return "resume";
  let n = 2;
  while (existing.includes(`resume-${n}`)) n++;
  return `resume-${n}`;
}

export function ResumeNew({
  resumes,
  initialTag = "",
  onCancel,
  onCreated,
}: {
  resumes: ResumeMeta[];
  initialTag?: string;
  onCancel: (() => void) | null;
  onCreated: (tag: string, edit: boolean) => Promise<void> | void;
}) {
  const tags = resumes.map((item) => item.tag);
  const [source, setSource] = useState<Source>("template");
  const [tag, setTag] = useState(() => initialTag || defaultTag(tags));
  const [file, setFile] = useState<File | null>(null);
  const [copyFrom, setCopyFrom] = useState(tags[0] ?? "");

  const exists = tags.includes(tag);
  const valid = isValidTag(tag);
  const ready = valid && !exists && (source !== "file" || file !== null) && (source !== "fork" || copyFrom !== "");
  const options: { value: Source; label: string }[] = [
    { value: "template", label: "Template" },
    ...(tags.length > 0 ? [{ value: "fork" as const, label: "Fork" }] : []),
    { value: "file", label: "Import" },
  ];

  function choose(next: Source) {
    setSource(next);
    clearError();
    if (next === "fork" && tag === defaultTag(tags)) setTag(`${copyFrom}-copy`);
  }

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === source);
    const next = options[(index + step + options.length) % options.length];
    choose(next.value);
    const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
    tabs[options.indexOf(next)]?.focus();
  }

  function chooseCopy(from: string) {
    setCopyFrom(from);
    setTag(`${from}-copy`);
  }

  async function readCopy(): Promise<string | null> {
    const res = await fetch(`/api/resumes/${encodeURIComponent(copyFrom)}`).catch(() => null);
    return res?.ok ? ((await res.json()) as { text: string | null }).text : null;
  }

  async function create() {
    const body = new FormData();
    body.set("tag", tag);
    if (source === "file" && file) {
      body.set("file", file);
    } else {
      const text =
        source === "template" ? RESUME_TEMPLATE : await readCopy();
      if (!text) return "The resume text could not be read.";
      body.set("text", text);
      if (source === "fork") body.set("parent", copyFrom);
    }

    const res = await fetch("/api/resumes", { method: "POST", body }).catch(() => null);
    if (!res?.ok) return documentErrorText(res, IMPORT_FAILED);
    await onCreated(tag, source !== "file");
    return null;
  }

  const { busy, error, clearError, submit } = useDocumentCreate(create, IMPORT_FAILED, ready);

  return (
    <form className="resume-card resume-new" onSubmit={submit}>
      <div className="resume-new-tabs" role="tablist" aria-label="Start from" onKeyDown={moveTab}>
        {options.map((option) => (
          <TogglePill
            key={option.value}
            type="button"
            role="tab"
            selected={source === option.value}
            tabIndex={source === option.value ? 0 : -1}
            variant="segment"
            className="resume-new-tab"
            onClick={() => choose(option.value)}
          >
            {option.label}
          </TogglePill>
        ))}
      </div>

      <div className="resume-new-slot">
      {source === "file" && (
        <DocumentField label="Resume file">
          <input type="file" accept=".pdf,.tex,.md,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </DocumentField>
      )}

      {source === "fork" && (
        <DocumentField label="Fork of">
          <select className="input input--sm" value={copyFrom} onChange={(e) => chooseCopy(e.target.value)}>
            {tags.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </DocumentField>
      )}
      </div>

      <DocumentField label="Tag">
        <input className="input input--sm" value={tag} onChange={(e) => setTag(e.target.value)} />
      </DocumentField>
      <p className="hint resume-new-note" role="status">
        {exists ? "Tag already exists." : tag !== "" && !valid ? "Use lowercase letters, numbers and hyphens." : ""}
      </p>

      <DocumentCreateActions disabled={!ready || busy} onCancel={onCancel} />
      <div className="resume-new-error">
        {error && <div role="alert" className="alert alert-error">{error}</div>}
      </div>
    </form>
  );
}
