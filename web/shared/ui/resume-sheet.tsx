import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Briefcase, Code, GraduationCap, Globe, Mail, MapPin, Phone, type LucideIcon } from "lucide-react";
import {
  CONTACT_SEPARATOR,
  type ContactKind,
  contactKind,
  paginateUnits,
  parseInline,
  parseResume,
  resumeSegments,
  splitRow,
  type ResumeUnit,
} from "@/shared/lib/resumes/preview";

const CONTACT_ICON: Record<ContactKind, LucideIcon> = {
  mail: Mail,
  phone: Phone,
  location: MapPin,
  linkedin: Briefcase,
  github: Code,
  scholar: GraduationCap,
  web: Globe,
};

function ContactLine({ text }: { text: string }) {
  const items = text.split(CONTACT_SEPARATOR);
  return (
    <>
      {items.map((item, i) => {
        const kind = contactKind(item);
        const Icon = kind ? CONTACT_ICON[kind] : null;
        return (
          <span key={i} className="resume-contact-item">
            {i > 0 && <span className="resume-contact-sep">{"|"}</span>}
            {Icon && <Icon className="resume-contact-icon" data-kind={kind} aria-hidden="true" />}
            <Inline text={item.trim()} />
          </span>
        );
      })}
    </>
  );
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((span, i) => {
        if (span.href) {
          return (
            <a key={i} href={span.href} target="_blank" rel="noopener noreferrer" className="resume-link">
              {span.text}
            </a>
          );
        }
        if (span.bold) return <strong key={i}>{span.text}</strong>;
        if (span.italic) return <em key={i}>{span.text}</em>;
        if (span.code) return <code key={i}>{span.text}</code>;
        return span.text;
      })}
    </>
  );
}

function Line({ text }: { text: string }) {
  const [start, end] = splitRow(text);
  if (end === null) return <Inline text={start} />;
  return (
    <span className="resume-row">
      <span>
        <Inline text={start} />
      </span>
      <span className="resume-row-end">
        <Inline text={end} />
      </span>
    </span>
  );
}

// 210 mm in CSS pixels. The page is shrunk as a whole, so the text wraps exactly as it does on paper.
const PAGE_WIDTH_PX = 793.7;

// One unit is the smallest piece that stays on a page: a block element, or one bullet.
function Unit({
  unit,
  register,
}: {
  unit: ResumeUnit;
  register: (unit: ResumeUnit, node: HTMLDivElement | null) => void;
}) {
  const ref = (node: HTMLDivElement | null) => register(unit, node);
  if (unit.kind === "list-item") {
    const continuation = !unit.first;
    const classes = ["resume-block", "resume-block--list-item"];
    if (continuation) classes.push("resume-block--list-cont");
    return (
      <div ref={ref} className={classes.join(" ")}>
        <ul>
          <li>
            <Line text={unit.text} />
          </li>
        </ul>
      </div>
    );
  }
  const classes = ["resume-block", `resume-block--${unit.kind}`];
  if (unit.contact) classes.push("resume-block--contact");
  const Tag = unit.kind;
  return (
    <div ref={ref} className={classes.join(" ")}>
      <Tag>{unit.contact ? <ContactLine text={unit.text} /> : <Line text={unit.text} />}</Tag>
    </div>
  );
}

function samePages(a: ResumeUnit[][], b: ResumeUnit[][]): boolean {
  return (
    a.length === b.length &&
    a.every((page, i) => page.length === b[i].length && page.every((unit, j) => unit === b[i][j]))
  );
}

export function ResumeSheet({ text }: { text: string }) {
  const segments = useMemo(() => resumeSegments(parseResume(text)), [text]);
  const units = useMemo(() => segments.flat(), [segments]);
  const unitIndex = useMemo(() => new Map(units.map((unit, i) => [unit, i] as const)), [units]);
  const nodes = useRef(new Map<ResumeUnit, HTMLDivElement>());
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [layout, setLayout] = useState<{ segments: ResumeUnit[][]; pages: ResumeUnit[][] } | null>(null);
  const fallback = useMemo(() => paginateUnits(segments, []), [segments]);
  const pages = layout?.segments === segments ? layout.pages : fallback;

  const register = useCallback((unit: ResumeUnit, node: HTMLDivElement | null) => {
    if (node) nodes.current.set(unit, node);
    else nodes.current.delete(unit);
  }, []);

  const repaginate = useCallback(() => {
    const heights = units.map((unit) => nodes.current.get(unit)?.offsetHeight ?? 0);
    const next = paginateUnits(segments, heights);
    setLayout((prev) =>
      prev !== null && prev.segments === segments && samePages(prev.pages, next) ? prev : { segments, pages: next }
    );
  }, [segments, units]);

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
      <article aria-label="Resume preview" className="resume-pages" style={{ zoom: scale }}>
        {pages.map((page, pageIndex): ReactNode => (
          <section key={pageIndex} aria-label={`Page ${pageIndex + 1}`} className="resume-page">
            <div className="resume-sheet">
              {page.map((unit) => (
                <Unit key={unitIndex.get(unit)} unit={unit} register={register} />
              ))}
            </div>
          </section>
        ))}
      </article>
    </div>
  );
}
