"use client";

import { useCallback, useState } from "react";
import type { CoverLetterMeta } from "@/shared/types/cover-letters/meta-store";
import { DocumentLibraryPage } from "@/shared/ui/document-library-page";
import { documentDateColumn, documentTagColumn, documentVersionColumn, type DocumentColumn } from "@/shared/ui/document-table";
import { useDocumentCollection } from "@/shared/ui/use-document-collection";
import { useDocumentFilter } from "@/shared/ui/use-document-filter";
import { CoverLetterEditor } from "@/features/cover-letters/ui/cover-letter-editor";
import { CoverLetterNew } from "@/features/cover-letters/ui/cover-letter-new";

const decodeLetters = (body: unknown) => body as CoverLetterMeta[];
const letterFields = (letter: CoverLetterMeta) => [letter.tag];

const columns: DocumentColumn<CoverLetterMeta>[] = [
  documentTagColumn(),
  documentDateColumn({ getDate: (letter) => letter.createdAt }),
  documentVersionColumn(),
];

export default function CoverLettersPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const [create, setCreate] = useState<{ jobId: string | null; prefill?: string } | null>();
  const [trashRevision, setTrashRevision] = useState(0);
  const applyInitialQuery = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get("newFor");
    setCreate((current) => current === undefined ? (jobId ? { jobId, prefill: params.get("prefill") ?? "" } : null) : current);
    setSelected((current) => current ?? params.get("tag"));
  }, []);
  const { items: letters, setItems: setLetters, load, failed, noProfile } = useDocumentCollection({
    endpoint: "/api/cover-letters", decode: decodeLetters, onLoaded: applyInitialQuery,
  });
  const filter = useDocumentFilter(letters, letterFields);

  const shown = filter.filtered.find((letter) => letter.tag === selected) ?? filter.filtered[0];

  return (
    <DocumentLibraryPage
      title="Cover letter"
      noProfile={noProfile}
      items={letters}
      filter={filter}
      loadError={failed ? "The cover letters could not be loaded." : undefined}
      creating={create != null}
      onCreate={() => setCreate({ jobId: null })}
      onCancelCreate={() => setCreate(null)}
      createTitle="New cover letter"
      renderCreate={(onCancel) => (
        <CoverLetterNew
          key={create?.jobId ?? "blank"}
          jobId={create?.jobId ?? null}
          initialTag={create?.prefill}
          onCancel={onCancel}
        />
      )}
      tableLabel="Cover letters"
      columns={columns}
      selectedTag={shown?.tag}
      onSelect={setSelected}
      trash={{
        endpoint: "/api/cover-letter-trash",
        revision: trashRevision,
        onRestored: load,
        errorMessage: "The cover letter could not be restored.",
      }}
      renderDetail={() => (shown ? (
        <CoverLetterEditor key={shown.tag} tag={shown.tag} library={{
          query: filter.query,
          onUpdated: (next) => {
            setLetters((current) => current?.map((letter) => letter.tag === shown.tag ? next : letter) ?? null);
            setSelected(next.tag);
          },
          onDeleted: () => {
            setLetters((current) => current?.filter((letter) => letter.tag !== shown.tag) ?? null);
            setSelected(null);
            setTrashRevision((revision) => revision + 1);
          },
        }} />
      ) : null)}
    />
  );
}
