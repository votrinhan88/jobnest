import { LETTER_CONTENT_PX } from "@/shared/lib/resumes/preview";
import { DocumentSheet, DocumentUnit } from "@/shared/ui/document-sheet";

export function CoverLetterSheet({ text }: { text: string }) {
  return (
    <DocumentSheet text={text} label="Cover letter preview" sheetClass="letter-sheet" pageClass="letter-page"
      pageHeight={LETTER_CONTENT_PX}
      Unit={DocumentUnit} />
  );
}
