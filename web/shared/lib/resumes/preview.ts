export type ResumeBlock =
  | { kind: "h1" | "h2" | "h3" | "h4" | "p" | "blockquote"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "sublist"; items: string[] }
  | { kind: "ordered-list"; items: { number: number; text: string }[] }
  | { kind: "spacer"; height: string }
  | { kind: "hr" }
  | { kind: "pagebreak" };

// A line of the resume after lists are split into one unit per bullet and breaks are removed.
export type ResumeUnit =
  | { kind: "h1" | "h2" | "h3" | "h4" | "p" | "blockquote"; text: string; contact?: boolean }
  | { kind: "list-item"; text: string; first: boolean; nested?: boolean }
  | { kind: "ordered-list-item"; number: number; text: string; first: boolean }
  | { kind: "spacer"; height: string }
  | { kind: "hr" };

export const PAGE_BREAK = "\\pagebreak";

const HEADING = /^(#{1,4})\s+(.*)$/;
const HR = /^(?:---+|\*\*\*+)$/;
const BULLET = /^[-*]\s+(.*)$/;
const ORDERED = /^(\d+)\.\s+(.*)$/;
const BLOCKQUOTE = /^>\s?(.*)$/;
const INDENTED = /^(?: {2,}|\t)/;
const VSPACE = /^\\vspace(?:\{(\d+(?:\.\d+)?)(pt|mm|px)\})?$/;
const DEFAULT_VSPACE = "10pt";
const MAX_VSPACE = 200;

function parseVspace(line: string): string | null {
  const match = VSPACE.exec(line);
  if (!match) return null;
  if (!match[1]) return DEFAULT_VSPACE;
  const value = Number(match[1]);
  if (!(value > 0 && value <= MAX_VSPACE)) return null;
  return `${match[1]}${match[2]}`;
}

function normalizeLine(raw: string): string {
  const withoutCr = raw.replace(/\r$/, "");
  const trimmed = withoutCr.trim();
  if (trimmed === "") return "";
  return / {2,}$/.test(withoutCr) ? `${trimmed}  ` : trimmed;
}

// A small reader for the Markdown a resume needs. It returns data, not HTML, so the page never injects raw markup.
export function parseResume(text: string): ResumeBlock[] {
  const blocks: ResumeBlock[] = [];
  let paragraph: string[] = [];
  let blockquote: string[] = [];
  let list: string[] = [];
  let sublist: string[] = [];
  let ordered: { number: number; text: string }[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push({ kind: "p", text: paragraph.join("\n") });
    paragraph = [];
  };
  const flushBlockquote = () => {
    if (blockquote.length > 0) blocks.push({ kind: "blockquote", text: blockquote.join("\n") });
    blockquote = [];
  };
  const flushList = () => {
    if (list.length > 0) blocks.push({ kind: "list", items: list });
    list = [];
  };
  const flushSublist = () => {
    if (sublist.length > 0) blocks.push({ kind: "sublist", items: sublist });
    sublist = [];
  };
  const flushOrdered = () => {
    if (ordered.length > 0) blocks.push({ kind: "ordered-list", items: ordered });
    ordered = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushBlockquote();
    flushList();
    flushSublist();
    flushOrdered();
  };

  for (const raw of text.split("\n")) {
    const withoutCr = raw.replace(/\r$/, "");
    const line = withoutCr.trim();
    const vspace = parseVspace(line);
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const orderedItem = ORDERED.exec(line);
    const quote = BLOCKQUOTE.exec(line);
    if (line === "") {
      flushAll();
    } else if (line === PAGE_BREAK) {
      flushAll();
      blocks.push({ kind: "pagebreak" });
    } else if (vspace !== null) {
      flushAll();
      blocks.push({ kind: "spacer", height: vspace });
    } else if (HR.test(line)) {
      flushAll();
      blocks.push({ kind: "hr" });
    } else if (heading) {
      flushAll();
      blocks.push({ kind: `h${heading[1].length}` as "h1" | "h2" | "h3" | "h4", text: heading[2] });
    } else if (bullet && INDENTED.test(withoutCr)) {
      flushParagraph();
      flushBlockquote();
      flushList();
      flushOrdered();
      sublist.push(bullet[1]);
    } else if (bullet) {
      flushParagraph();
      flushBlockquote();
      flushSublist();
      flushOrdered();
      list.push(bullet[1]);
    } else if (orderedItem) {
      flushParagraph();
      flushBlockquote();
      flushList();
      flushSublist();
      ordered.push({ number: Number(orderedItem[1]), text: orderedItem[2] });
    } else if (quote) {
      flushParagraph();
      flushList();
      flushSublist();
      flushOrdered();
      blockquote.push(normalizeLine(withoutCr.trimStart().replace(/^>\s?/, "")));
    } else {
      flushBlockquote();
      flushList();
      flushSublist();
      flushOrdered();
      paragraph.push(normalizeLine(withoutCr));
    }
  }
  flushAll();
  return blocks;
}

// A page holds this many CSS pixels of content: A4 height minus the 15.24 mm margins top and bottom.
export const PAGE_CONTENT_PX = ((297 - 2 * 15.24) / 25.4) * 96;

// A cover letter page keeps 20 mm margins top and bottom.
export const LETTER_CONTENT_PX = ((297 - 40) / 25.4) * 96;

export function resumeSegments(blocks: ResumeBlock[]): ResumeUnit[][] {
  const segments: ResumeUnit[][] = [];
  let current: ResumeUnit[] = [];
  let previous: ResumeBlock["kind"] | null = null;

  const flush = () => {
    if (current.length > 0) segments.push(current);
    current = [];
  };

  for (const block of blocks) {
    if (block.kind === "pagebreak") {
      flush();
      previous = null;
    } else if (block.kind === "list") {
      block.items.forEach((text, i) => current.push({ kind: "list-item", text, first: i === 0 }));
      previous = "list";
    } else if (block.kind === "sublist") {
      block.items.forEach((text, i) => current.push({ kind: "list-item", text, first: i === 0, nested: true }));
      previous = "sublist";
    } else if (block.kind === "ordered-list") {
      block.items.forEach(({ number, text }, i) =>
        current.push({ kind: "ordered-list-item", number, text, first: i === 0 })
      );
      previous = "ordered-list";
    } else if (block.kind === "spacer") {
      current.push({ kind: "spacer", height: block.height });
      previous = "spacer";
    } else if (block.kind === "hr") {
      current.push({ kind: "hr" });
      previous = "hr";
    } else {
      const contact = block.kind === "p" && previous === "h1";
      current.push(contact ? { kind: block.kind, text: block.text, contact } : { kind: block.kind, text: block.text });
      previous = block.kind;
    }
  }
  flush();
  return segments.length > 0 ? segments : [[]];
}

// Packs whole units into pages. Heights are measured once at the page width, so the preview and the PDF split the same way.
export function paginateUnits(
  segments: ResumeUnit[][],
  heights: number[],
  pageHeight: number = PAGE_CONTENT_PX
): ResumeUnit[][] {
  const pages: ResumeUnit[][] = [];
  let index = 0;

  for (const segment of segments) {
    let page: ResumeUnit[] = [];
    let used = 0;
    for (const unit of segment) {
      const height = Number.isFinite(heights[index]) ? heights[index] : 0;
      index += 1;
      if (page.length > 0 && used + height > pageHeight) {
        pages.push(page);
        page = [];
        used = 0;
      }
      page.push(unit);
      used += height;
    }
    pages.push(page);
  }
  return pages.length > 0 ? pages : [[]];
}

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string; br?: boolean };

// Code is read first so its content stays literal; escapes run before breaks and emphasis so "\\" stays a literal backslash.
const INLINE =
  /`([^`\n]+)`|\\([\\*_`[\]#>-])|(?:\\| {2,})\n|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*(\S(?:.*?\S)?)\*\*|\*(\S(?:.*?\S)?)\*/g;
const SAFE_ADDRESS = /^(https?:\/\/|mailto:)/i;

function isPlain(span: Span): boolean {
  return !span.bold && !span.italic && !span.code && !span.href && !span.br;
}

function pushSpan(spans: Span[], span: Span): void {
  const prev = spans[spans.length - 1];
  if (prev && isPlain(prev) && isPlain(span)) {
    prev.text += span.text;
  } else {
    spans.push(span);
  }
}

export function parseInline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) pushSpan(spans, { text: text.slice(last, match.index) });
    if (match[1] !== undefined) {
      pushSpan(spans, { text: match[1], code: true });
    } else if (match[2] !== undefined) {
      pushSpan(spans, { text: match[2] });
    } else if (match[3] !== undefined) {
      const href = SAFE_ADDRESS.test(match[4]) ? match[4] : undefined;
      for (const span of parseInline(match[3])) {
        pushSpan(spans, href ? { ...span, href } : span);
      }
    } else if (match[5] !== undefined || match[6] !== undefined) {
      const emphasis = match[5] !== undefined ? "bold" : "italic";
      for (const span of parseInline(match[5] ?? match[6])) {
        pushSpan(spans, { ...span, [emphasis]: true });
      }
    } else {
      pushSpan(spans, { text: "", br: true });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) pushSpan(spans, { text: text.slice(last) });
  return spans.length > 0 ? spans : [{ text }];
}

const ROW_SEPARATOR = " :: ";

// The part after the separator sits at the right edge of the line, as dates do on a printed resume.
export function splitRow(line: string): [string, string | null] {
  const at = line.indexOf(ROW_SEPARATOR);
  if (at === -1) return [line, null];
  return [line.slice(0, at).trim(), line.slice(at + ROW_SEPARATOR.length).trim()];
}

export type ContactKind = "mail" | "phone" | "location" | "linkedin" | "github" | "scholar" | "web";

const EMAIL = /^\S+@\S+\.\S+$/;
// A place reads as "City, Region" or "City, Country". Anything else gets no icon rather than a guess.
const PLACE = /^[\p{L}][\p{L}\s.'-]*,\s*[\p{L}][\p{L}\s.'-]*$/u;
const PHONE = /^\+?[\d\s().-]{7,}$/;

// Names the icon for one item of the contact line, by its link target or by the shape of its text.
// A link to an unknown site gets the generic web icon. Plain text that fits no shape gets none.
export function contactKind(item: string): ContactKind | null {
  const [span] = parseInline(item.trim());
  const href = span?.href;
  if (href) {
    if (/^mailto:/i.test(href)) return "mail";
    if (/linkedin\.com/i.test(href)) return "linkedin";
    if (/github\.com/i.test(href)) return "github";
    if (/scholar\.google\./i.test(href)) return "scholar";
    return "web";
  }
  const text = item.trim();
  if (EMAIL.test(text)) return "mail";
  if (PHONE.test(text)) return "phone";
  return PLACE.test(text) ? "location" : null;
}

export const CONTACT_SEPARATOR = " | ";
