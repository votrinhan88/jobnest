import { Fragment, type ComponentType, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PAGE_CONTENT_PX, paginateUnits, parseInline, parseResume, resumeSegments, splitRow, type ResumeUnit } from "@/shared/lib/resumes/preview";

export type DocumentUnitProps = {
  unit: ResumeUnit;
  register: (unit: ResumeUnit, node: HTMLDivElement | null) => void;
};

export function DocumentInline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((span, i) => {
        if (span.br) return <br key={i} />;
        let content: ReactNode = span.text;
        if (span.code) content = <code>{content}</code>;
        if (span.italic) content = <em>{content}</em>;
        if (span.bold) content = <strong>{content}</strong>;
        if (span.href) {
          return (
            <a key={i} href={span.href} target="_blank" rel="noopener noreferrer" className="document-link">
              {content}
            </a>
          );
        }
        return <Fragment key={i}>{content}</Fragment>;
      })}
    </>
  );
}

function DocumentLine({ text }: { text: string }) {
  const [start, end] = splitRow(text);
  if (end === null) return <DocumentInline text={start} />;
  return (
    <span className="document-line-row">
      <span>
        <DocumentInline text={start} />
      </span>
      <span className="document-line-end">
        <DocumentInline text={end} />
      </span>
    </span>
  );
}

export function DocumentUnit({ unit, register, className, content }: DocumentUnitProps & {
  className?: string;
  content?: ReactNode;
}) {
  const ref = (node: HTMLDivElement | null) => register(unit, node);
  const classes = className ? `document-block ${className}` : "document-block";
  if (unit.kind === "spacer") {
    return <div ref={ref} className={classes} aria-hidden="true"><div className="document-spacer" style={{ height: unit.height }} /></div>;
  }
  if (unit.kind === "hr") {
    return <div ref={ref} className={classes}><hr className="document-hr" /></div>;
  }
  const line = content ?? <DocumentLine text={unit.text} />;
  if (unit.kind === "list-item") {
    return <div ref={ref} className={classes}><ul className={unit.nested ? "document-sublist" : undefined}><li>{line}</li></ul></div>;
  }
  if (unit.kind === "ordered-list-item") {
    return <div ref={ref} className={classes}><ol start={unit.number}><li>{line}</li></ol></div>;
  }
  const Tag = unit.kind;
  return <div ref={ref} className={classes}><Tag>{line}</Tag></div>;
}

function useDocumentUnits(text: string, nodes: RefObject<Map<ResumeUnit, HTMLDivElement>>) {
  const segments = useMemo(() => resumeSegments(parseResume(text)), [text]);
  const units = useMemo(() => segments.flat(), [segments]);
  const register = useCallback((unit: ResumeUnit, node: HTMLDivElement | null) => {
    if (node) nodes.current.set(unit, node);
    else nodes.current.delete(unit);
  }, [nodes]);
  return { segments, units, register };
}

function measurePages(segments: ResumeUnit[][], units: ResumeUnit[], nodes: Map<ResumeUnit, HTMLDivElement>, pageHeight: number) {
  const heights = units.map((unit) => nodes.get(unit)?.offsetHeight ?? 0);
  return paginateUnits(segments, heights, pageHeight);
}

// 210 mm in CSS pixels. The page is shrunk as a whole, so the text wraps exactly as it does on paper.
const PAGE_WIDTH_PX = 793.7;

function samePages(a: ResumeUnit[][], b: ResumeUnit[][]): boolean {
  return (
    a.length === b.length &&
    a.every((page, i) => page.length === b[i].length && page.every((unit, j) => unit === b[i][j]))
  );
}

export function DocumentSheet({
  text, label, sheetClass, pageClass, pageHeight = PAGE_CONTENT_PX, Unit,
}: {
  text: string;
  label: string;
  sheetClass: string;
  pageClass?: string;
  pageHeight?: number;
  Unit: ComponentType<DocumentUnitProps>;
}) {
  const nodes = useRef(new Map<ResumeUnit, HTMLDivElement>());
  const { segments, units, register } = useDocumentUnits(text, nodes);
  const unitIndex = useMemo(() => new Map(units.map((unit, i) => [unit, i] as const)), [units]);
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [layout, setLayout] = useState<{ segments: ResumeUnit[][]; pages: ResumeUnit[][] } | null>(null);
  const fallback = useMemo(() => paginateUnits(segments, [], pageHeight), [segments, pageHeight]);
  const pages = layout?.segments === segments ? layout.pages : fallback;

  const repaginate = useCallback(() => {
    const next = measurePages(segments, units, nodes.current, pageHeight);
    setLayout((prev) =>
      prev !== null && prev.segments === segments && samePages(prev.pages, next) ? prev : { segments, pages: next }
    );
  }, [segments, units, pageHeight]);

  useLayoutEffect(() => {
    repaginate();
  }, [repaginate]);

  useEffect(() => {
    let cancelled = false;
    // The web fonts decide the line heights, so measure again after they load.
    document.fonts?.ready
      .then(() => {
        if (!cancelled) repaginate();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [repaginate]);

  useEffect(() => {
    const node = frame.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setScale(Math.min(1, node.clientWidth / PAGE_WIDTH_PX)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={frame} className="resume-sheet-frame">
      <article aria-label={label} className="resume-pages" style={{ zoom: scale }}>
        {pages.map((page, pageIndex) => (
          <section key={pageIndex} aria-label={`Page ${pageIndex + 1}`} className={pageClass ? `resume-page ${pageClass}` : "resume-page"}>
            <div className={`document-sheet document-sheet-type ${sheetClass}`}>
              {page.map((unit) => <Unit key={unitIndex.get(unit)} unit={unit} register={register} />)}
            </div>
          </section>
        ))}
      </article>
    </div>
  );
}
