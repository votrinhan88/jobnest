"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { isValidTag } from "@/shared/lib/tag";
import { DocumentCreateActions, DocumentField } from "@/shared/ui/document-workspace";
import { useDocumentCreate } from "@/shared/ui/use-document-create";
import { STANDARD_STARTER_TEXT } from "@/features/cover-letters/lib/templates";

const CREATE_FAILED = "The cover letter could not be created.";
const CREATE_ERRORS: Record<string, string> = {
  exists: "That tag is already in use.",
  invalid_tag: "Use lowercase letters, digits and hyphens.",
};

export function CoverLetterNew({
  jobId,
  initialTag = "",
  onCancel,
}: {
  jobId: string | null;
  initialTag?: string;
  onCancel: (() => void) | null;
}) {
  const router = useRouter();
  const [tag, setTag] = useState(initialTag);

  async function create() {
    if (!isValidTag(tag)) return CREATE_ERRORS.invalid_tag;
    const body: Record<string, string> = { tag, text: STANDARD_STARTER_TEXT, format: "standard" };
    if (jobId) body.jobId = jobId;
    const res = await fetch("/api/cover-letters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (res?.ok) {
      router.push(`/cover-letters/${tag}`);
      return null;
    }
    const data = (await res?.json().catch(() => ({}))) as { reason?: string } | undefined;
    return CREATE_ERRORS[data?.reason ?? ""] ?? CREATE_FAILED;
  }

  const { busy, error, submit } = useDocumentCreate(create, CREATE_FAILED);

  return (
    <form className="resume-card" onSubmit={submit}>
      <DocumentField label="Tag">
        <input className="input" value={tag} onChange={(e) => setTag(e.target.value)} autoFocus />
      </DocumentField>
      {error && (
        <div role="alert" className="alert alert-error">
          {error}
        </div>
      )}
      <DocumentCreateActions disabled={busy} onCancel={onCancel} />
    </form>
  );
}
