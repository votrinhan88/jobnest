export type ResumeBlock =
  | { kind: "h1" | "h2" | "h3" | "p"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "pagebreak" };

// A line of the resume after lists are split into one unit per bullet and breaks are removed.
export type ResumeUnit =
  | { kind: "h1" | "h2" | "h3" | "p"; text: string; contact?: boolean }
  | { kind: "list-item"; text: string; first: boolean };

export const PAGE_BREAK = "\\pagebreak";

const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^[-*]\s+(.*)$/;

// A small reader for the Markdown a resume needs. It returns data, not HTML, so the page never injects raw markup.
export function parseResume(text: string): ResumeBlock[] {
  const blocks: ResumeBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) blocks.push({ kind: "p", text: paragraph.join("\n") });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length > 0) blocks.push({ kind: "list", items: list });
    list = [];
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    if (line === "") {
      flushParagraph();
      flushList();
    } else if (line === PAGE_BREAK) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "pagebreak" });
    } else if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ kind: `h${heading[1].length}` as "h1" | "h2" | "h3", text: heading[2] });
    } else if (bullet) {
      flushParagraph();
      list.push(bullet[1]);
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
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

export type Span = { text: string; bold?: boolean; italic?: boolean; code?: boolean; href?: string };

// A star opens or closes emphasis only next to a letter, so "5 * 3" stays text. Code is read first, so its content stays literal.
const INLINE = /`([^`\n]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\*\*(\S(?:.*?\S)?)\*\*|\*(\S(?:.*?\S)?)\*/g;
const SAFE_ADDRESS = /^(https?:\/\/|mailto:)/i;

export function parseInline(text: string): Span[] {
  const spans: Span[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) spans.push({ text: text.slice(last, match.index) });
    if (match[1] !== undefined) {
      spans.push({ text: match[1], code: true });
    } else if (match[2] !== undefined) {
      spans.push(SAFE_ADDRESS.test(match[3]) ? { text: match[2], href: match[3] } : { text: match[2] });
    } else if (match[4] !== undefined) {
      spans.push({ text: match[4], bold: true });
    } else {
      spans.push({ text: match[5], italic: true });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) spans.push({ text: text.slice(last) });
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
