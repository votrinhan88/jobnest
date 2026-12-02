"use client";

import { useParams } from "next/navigation";
import { CoverLetterEditor } from "@/features/cover-letters/ui/cover-letter-editor";

import { DocumentPage, DocumentWorkspace } from "@/shared/ui/document-workspace";

export default function CoverLetterPage() {
  const { tag } = useParams<{ tag: string }>();
  return (
    <DocumentPage title="Cover letter" editing>
      <DocumentWorkspace editing>
        <CoverLetterEditor key={tag} tag={tag} />
      </DocumentWorkspace>
    </DocumentPage>
  );
}
