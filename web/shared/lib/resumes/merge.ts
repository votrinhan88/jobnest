export interface MergeConflict {
  base: string[];
  ours: string[];
  theirs: string[];
  section?: string;
  line?: number;
}

export type MergeConflictKind = "text" | "section_delete" | "section_order";

export interface MergeConflictSlot extends MergeConflict {
  id: string;
  kind: MergeConflictKind;
}

export type MergeTemplatePart =
  | { type: "fixed"; text: string }
  | { type: "conflict"; slot: MergeConflictSlot };

export interface SectionPlacement {
  title: string;
  before?: string;
}

export interface SectionTemplateData {
  preamble: MergeTemplatePart[];
  sections: Record<string, MergeTemplatePart[]>;
  order: string[] | { slotId: string; fallback: string[] };
  extras: SectionPlacement[];
}

export interface MergeTemplate {
  mode: "line" | "section";
  moved: number;
  parts: MergeTemplatePart[];
  conflicts: MergeConflictSlot[];
  layout?: SectionTemplateData;
}

export type MergePickChoice = "fork" | "parent" | "both" | "custom";

export interface MergePick {
  id: string;
  pick: MergePickChoice;
  text?: string;
}

export type ApplyTemplateResult =
  | { ok: true; text: string; moved: number }
  | { ok: false; reason: "missing_pick" | "unknown_pick" | "duplicate_pick" | "invalid_pick" };

export type MergeResult =
  | { ok: true; text: string; moved: number }
  | { ok: false; conflicts: MergeConflict[] };

export const UNRESOLVED_MARKER_PREFIX = "<<<<<<< UNRESOLVED:";

export function hasUnresolvedMarker(text: string): boolean {
  return text.includes(UNRESOLVED_MARKER_PREFIX);
}

// Only level 1 and 2 headings start a section. Level 3 lines are roles inside a section, so a bullet can move between roles.
const SECTION_HEADING = /^#{1,2}\s/;

const MAX_LCS_CELLS = 25_000_000;

// Maps each base line index to its matching line index in `other`, from a longest common subsequence.
function matchLines(base: string[], other: string[]): Map<number, number> {
  const rows = base.length + 1;
  const cols = other.length + 1;
  if (rows * cols > MAX_LCS_CELLS) {
    throw new Error("Resume text is too large to merge.");
  }
  const table = new Uint32Array(rows * cols);
  for (let i = base.length - 1; i >= 0; i--) {
    for (let j = other.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        base[i] === other[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1]);
    }
  }
  const matches = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < base.length && j < other.length) {
    if (base[i] === other[j]) {
      matches.set(i, j);
      i++;
      j++;
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) i++;
    else j++;
  }
  return matches;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((line, i) => line === b[i]);

// The section is the nearest heading above the line, and it ends at the next heading.
function sectionOf(lines: string[], index: number) {
  let start = 0;
  let title = "";
  for (let k = 0; k < index; k++) {
    if (SECTION_HEADING.test(lines[k])) {
      start = k;
      title = lines[k];
    }
  }
  let end = lines.length;
  for (let k = index + 1; k < lines.length; k++) {
    if (SECTION_HEADING.test(lines[k])) {
      end = k;
      break;
    }
  }
  return { title, start, end };
}

function countInSection(lines: string[], section: { start: number; end: number }, text: string): number {
  let count = 0;
  for (let k = section.start; k < section.end; k++) if (lines[k] === text) count++;
  return count;
}

// Only exact text counts. A bullet the fork also edited has no exact copy, so it stays a conflict.
function findMovedCopy(
  baseLines: string[],
  oursLines: string[],
  oursMatched: Set<number>,
  baseIndex: number,
): number | undefined {
  const line = baseLines[baseIndex];
  const baseSection = sectionOf(baseLines, baseIndex);
  if (countInSection(baseLines, baseSection, line) !== 1) return undefined;

  const oursIndex = oursLines.indexOf(line);
  if (oursIndex === -1 || oursLines.lastIndexOf(line) !== oursIndex) return undefined;
  if (oursMatched.has(oursIndex)) return undefined;

  const oursSection = sectionOf(oursLines, oursIndex);
  if (oursSection.title !== baseSection.title) return undefined;
  if (countInSection(oursLines, oursSection, line) !== 1) return undefined;
  return oursIndex;
}

interface LineContext {
  section?: string;
  lineOffset: number;
}

type LineMerge = { ok: true; lines: string[]; moved: number } | { ok: false; conflicts: MergeConflict[] };

function lineMerge(baseLines: string[], oursLines: string[], theirsLines: string[], context: LineContext): LineMerge {
  const toOurs = matchLines(baseLines, oursLines);
  const toTheirs = matchLines(baseLines, theirsLines);
  const oursMatched = new Set(toOurs.values());

  const out: { line: string; fromOurs?: number }[] = [];
  const conflicts: MergeConflict[] = [];
  const replacements = new Map<number, string>();
  let baseAt = 0;
  let oursAt = 0;
  let theirsAt = 0;

  const conflict = (b: string[], o: string[], t: string[]) => {
    const section = context.section ?? sectionOf(baseLines, baseAt).title;
    conflicts.push({
      base: b,
      ours: o,
      theirs: t,
      ...(section ? { section } : {}),
      line: context.lineOffset + baseAt + 1,
    });
  };

  const flush = (baseEnd: number, oursEnd: number, theirsEnd: number) => {
    const b = baseLines.slice(baseAt, baseEnd);
    const o = oursLines.slice(oursAt, oursEnd);
    const t = theirsLines.slice(theirsAt, theirsEnd);
    if (same(o, b)) {
      for (const line of t) out.push({ line });
    } else if (same(t, b) || same(o, t)) {
      o.forEach((line, k) => out.push({ line, fromOurs: oursAt + k }));
    } else if (b.length === 0 && o.length > 0 && t.length > 0) {
      o.forEach((line, k) => out.push({ line, fromOurs: oursAt + k }));
      for (const line of t) out.push({ line });
    } else if (b.length === 1 && o.length === 0 && t.length === 1) {
      const oursIndex = findMovedCopy(baseLines, oursLines, oursMatched, baseAt);
      if (oursIndex === undefined) conflict(b, o, t);
      else replacements.set(oursIndex, t[0]);
    } else {
      conflict(b, o, t);
    }
  };

  for (let i = 0; i < baseLines.length; i++) {
    const o = toOurs.get(i);
    const t = toTheirs.get(i);
    if (o === undefined || t === undefined) continue;
    flush(i, o, t);
    out.push({ line: baseLines[i] });
    baseAt = i + 1;
    oursAt = o + 1;
    theirsAt = t + 1;
  }
  flush(baseLines.length, oursLines.length, theirsLines.length);

  if (conflicts.length > 0) return { ok: false, conflicts };
  const lines = out.map((entry) => {
    const replaced = entry.fromOurs === undefined ? undefined : replacements.get(entry.fromOurs);
    return replaced ?? entry.line;
  });
  return { ok: true, lines, moved: replacements.size };
}

const SECOND_LEVEL_HEADING = /^## /;

interface SplitText {
  preamble: string[];
  titles: string[];
  sections: Map<string, string[]>;
  starts: Map<string, number>;
}

function trimTrailingBlank(lines: string[]): string[] {
  let end = lines.length;
  while (end > 0 && lines[end - 1].trim() === "") end--;
  return lines.slice(0, end);
}

// A repeated title makes sections impossible to match, so the caller falls back to the line merge.
function splitSections(lines: string[]): SplitText | null {
  const first = lines.findIndex((line) => SECOND_LEVEL_HEADING.test(line));
  const headEnd = first === -1 ? lines.length : first;
  const result: SplitText = {
    preamble: trimTrailingBlank(lines.slice(0, headEnd)),
    titles: [],
    sections: new Map(),
    starts: new Map(),
  };
  let start = headEnd;
  while (start < lines.length) {
    let end = start + 1;
    while (end < lines.length && !SECOND_LEVEL_HEADING.test(lines[end])) end++;
    const title = lines[start];
    if (result.sections.has(title)) return null;
    result.titles.push(title);
    result.sections.set(title, trimTrailingBlank(lines.slice(start, end)));
    result.starts.set(title, start);
    start = end;
  }
  return result;
}

function chooseOrder(base: string[], ours: string[], theirs: string[]): string[] | { conflictAt: string } {
  if (same(ours, base)) return theirs;
  if (same(theirs, base)) return ours;
  if (same(ours, theirs)) return ours;
  return { conflictAt: ours.find((title, k) => title !== theirs[k]) as string };
}

function sectionMerge(baseLines: string[], oursLines: string[], theirsLines: string[]): MergeResult | null {
  const base = splitSections(baseLines);
  const ours = splitSections(oursLines);
  const theirs = splitSections(theirsLines);
  if (!base || !ours || !theirs) return null;

  const conflicts: MergeConflict[] = [];
  let moved = 0;
  const preamble = lineMerge(base.preamble, ours.preamble, theirs.preamble, { lineOffset: 0 });
  if (!preamble.ok) conflicts.push(...preamble.conflicts);

  const merged = new Map<string, string[]>();
  const sectionConflict = (title: string, b: string[], o: string[], t: string[], line?: number) =>
    conflicts.push({ base: b, ours: o, theirs: t, section: title, ...(line === undefined ? {} : { line }) });

  const common: string[] = [];
  for (const title of base.titles) {
    const b = base.sections.get(title) as string[];
    const o = ours.sections.get(title);
    const t = theirs.sections.get(title);
    const line = (base.starts.get(title) as number) + 1;
    if (o && t) {
      common.push(title);
      const result = lineMerge(b, o, t, { section: title, lineOffset: line - 1 });
      if (result.ok) {
        merged.set(title, result.lines);
        moved += result.moved;
      } else conflicts.push(...result.conflicts);
    } else if (o && !same(o, b)) sectionConflict(title, b, o, [], line);
    else if (t && !same(t, b)) sectionConflict(title, b, [], t, line);
  }

  const isNew = (title: string) => !base.sections.has(title);
  const addedByOurs = ours.titles.filter(isNew);
  const addedByTheirs = theirs.titles.filter((title) => isNew(title) && !ours.sections.has(title));
  for (const title of ours.titles.filter((title) => isNew(title) && theirs.sections.has(title))) {
    const o = ours.sections.get(title) as string[];
    const t = theirs.sections.get(title) as string[];
    if (!same(o, t)) sectionConflict(title, [], o, t);
  }
  for (const title of addedByOurs) merged.set(title, ours.sections.get(title) as string[]);
  for (const title of addedByTheirs) merged.set(title, theirs.sections.get(title) as string[]);

  const keep = new Set(common);
  const order = chooseOrder(
    base.titles.filter((title) => keep.has(title)),
    ours.titles.filter((title) => keep.has(title)),
    theirs.titles.filter((title) => keep.has(title)),
  );
  if (!Array.isArray(order)) sectionConflict(order.conflictAt, [], [], []);
  if (conflicts.length > 0 || !Array.isArray(order)) return { ok: false, conflicts };

  const sequence = [...order];
  const place = (side: SplitText, title: string) => {
    const index = side.titles.indexOf(title);
    const before = index > 0 ? side.titles[index - 1] : undefined;
    const at = before === undefined ? -1 : sequence.indexOf(before);
    if (at === -1) sequence.push(title);
    else sequence.splice(at + 1, 0, title);
  };
  for (const title of addedByOurs) place(ours, title);
  for (const title of addedByTheirs) place(theirs, title);

  const blocks: string[][] = [];
  if (preamble.ok) blocks.push(trimTrailingBlank(preamble.lines));
  for (const title of sequence) blocks.push(trimTrailingBlank(merged.get(title) as string[]));
  const text = blocks
    .filter((block) => block.length > 0)
    .map((block) => block.join("\n"))
    .join("\n\n");
  return { ok: true, text, moved };
}

const toLines = (text: string) => text.replace(/\r\n?/g, "\n").split("\n");

interface LinePartsResult {
  parts: MergeTemplatePart[];
  conflicts: MergeConflictSlot[];
  moved: number;
}

type OutChunk =
  | { type: "line"; line: string; fromOurs?: number }
  | { type: "conflict"; slot: MergeConflictSlot };

function lineMergeParts(
  baseLines: string[],
  oursLines: string[],
  theirsLines: string[],
  context: LineContext,
  nextId: () => string,
): LinePartsResult {
  const toOurs = matchLines(baseLines, oursLines);
  const toTheirs = matchLines(baseLines, theirsLines);
  const oursMatched = new Set(toOurs.values());

  const chunks: OutChunk[] = [];
  const conflicts: MergeConflictSlot[] = [];
  const replacements = new Map<number, string>();
  let baseAt = 0;
  let oursAt = 0;
  let theirsAt = 0;

  const pushConflict = (b: string[], o: string[], t: string[]) => {
    const section = context.section ?? sectionOf(baseLines, baseAt).title;
    const slot: MergeConflictSlot = {
      id: nextId(),
      kind: "text",
      base: b,
      ours: o,
      theirs: t,
      ...(section ? { section } : {}),
      line: context.lineOffset + baseAt + 1,
    };
    conflicts.push(slot);
    chunks.push({ type: "conflict", slot });
  };

  const flush = (baseEnd: number, oursEnd: number, theirsEnd: number) => {
    const b = baseLines.slice(baseAt, baseEnd);
    const o = oursLines.slice(oursAt, oursEnd);
    const t = theirsLines.slice(theirsAt, theirsEnd);
    if (same(o, b)) {
      for (const line of t) chunks.push({ type: "line", line });
    } else if (same(t, b) || same(o, t)) {
      o.forEach((line, k) => chunks.push({ type: "line", line, fromOurs: oursAt + k }));
    } else if (b.length === 0 && o.length > 0 && t.length > 0) {
      o.forEach((line, k) => chunks.push({ type: "line", line, fromOurs: oursAt + k }));
      for (const line of t) chunks.push({ type: "line", line });
    } else if (b.length === 1 && o.length === 0 && t.length === 1) {
      const oursIndex = findMovedCopy(baseLines, oursLines, oursMatched, baseAt);
      if (oursIndex === undefined) pushConflict(b, o, t);
      else replacements.set(oursIndex, t[0]);
    } else {
      pushConflict(b, o, t);
    }
  };

  for (let i = 0; i < baseLines.length; i++) {
    const o = toOurs.get(i);
    const t = toTheirs.get(i);
    if (o === undefined || t === undefined) continue;
    flush(i, o, t);
    chunks.push({ type: "line", line: baseLines[i] });
    baseAt = i + 1;
    oursAt = o + 1;
    theirsAt = t + 1;
  }
  flush(baseLines.length, oursLines.length, theirsLines.length);

  const parts: MergeTemplatePart[] = [];
  let fixedBuffer: string[] = [];
  const flushFixed = () => {
    if (fixedBuffer.length === 0) return;
    parts.push({ type: "fixed", text: fixedBuffer.join("\n") });
    fixedBuffer = [];
  };
  for (const chunk of chunks) {
    if (chunk.type === "conflict") {
      flushFixed();
      parts.push({ type: "conflict", slot: chunk.slot });
    } else {
      const replaced = chunk.fromOurs === undefined ? undefined : replacements.get(chunk.fromOurs);
      fixedBuffer.push(replaced ?? chunk.line);
    }
  }
  flushFixed();
  return { parts, conflicts, moved: replacements.size };
}

function prevTitle(titles: string[], title: string): string | undefined {
  const index = titles.indexOf(title);
  return index > 0 ? titles[index - 1] : undefined;
}

function buildSequence(order: string[], extras: SectionPlacement[]): string[] {
  const sequence = [...order];
  for (const extra of extras) {
    const at = extra.before === undefined ? -1 : sequence.indexOf(extra.before);
    if (at === -1) sequence.push(extra.title);
    else sequence.splice(at + 1, 0, extra.title);
  }
  return sequence;
}

function sectionMergeTemplate(baseLines: string[], oursLines: string[], theirsLines: string[]): MergeTemplate | null {
  const base = splitSections(baseLines);
  const ours = splitSections(oursLines);
  const theirs = splitSections(theirsLines);
  if (!base || !ours || !theirs) return null;

  let seq = 0;
  const nextId = () => `conflict-${++seq}`;

  const conflicts: MergeConflictSlot[] = [];
  let moved = 0;
  const preamble = lineMergeParts(base.preamble, ours.preamble, theirs.preamble, { lineOffset: 0 }, nextId);
  conflicts.push(...preamble.conflicts);
  moved += preamble.moved;

  const sections: Record<string, MergeTemplatePart[]> = {};
  const extras: SectionPlacement[] = [];
  const common: string[] = [];

  for (const title of base.titles) {
    const b = base.sections.get(title) as string[];
    const o = ours.sections.get(title);
    const t = theirs.sections.get(title);
    const line = (base.starts.get(title) as number) + 1;
    if (o && t) {
      common.push(title);
      const result = lineMergeParts(b, o, t, { section: title, lineOffset: line - 1 }, nextId);
      sections[title] = result.parts;
      conflicts.push(...result.conflicts);
      moved += result.moved;
    } else if (o && !same(o, b)) {
      const slot: MergeConflictSlot = {
        id: nextId(),
        kind: "section_delete",
        section: title,
        line,
        base: b,
        ours: o,
        theirs: [],
      };
      conflicts.push(slot);
      sections[title] = [{ type: "conflict", slot }];
      extras.push({ title, before: prevTitle(ours.titles, title) });
    } else if (t && !same(t, b)) {
      const slot: MergeConflictSlot = {
        id: nextId(),
        kind: "section_delete",
        section: title,
        line,
        base: b,
        ours: [],
        theirs: t,
      };
      conflicts.push(slot);
      sections[title] = [{ type: "conflict", slot }];
      extras.push({ title, before: prevTitle(theirs.titles, title) });
    }
  }

  const isNew = (title: string) => !base.sections.has(title);
  const addedByOurs = ours.titles.filter(isNew);
  const addedByTheirs = theirs.titles.filter((title) => isNew(title) && !ours.sections.has(title));
  for (const title of ours.titles.filter((title) => isNew(title) && theirs.sections.has(title))) {
    const o = ours.sections.get(title) as string[];
    const t = theirs.sections.get(title) as string[];
    if (!same(o, t)) {
      const slot: MergeConflictSlot = {
        id: nextId(),
        kind: "text",
        section: title,
        base: [],
        ours: o,
        theirs: t,
      };
      conflicts.push(slot);
      sections[title] = [{ type: "conflict", slot }];
    }
  }
  for (const title of addedByOurs) {
    if (!sections[title]) {
      const o = ours.sections.get(title) as string[];
      sections[title] = o.length > 0 ? [{ type: "fixed", text: o.join("\n") }] : [];
    }
    extras.push({ title, before: prevTitle(ours.titles, title) });
  }
  for (const title of addedByTheirs) {
    const t = theirs.sections.get(title) as string[];
    sections[title] = t.length > 0 ? [{ type: "fixed", text: t.join("\n") }] : [];
    extras.push({ title, before: prevTitle(theirs.titles, title) });
  }

  const keep = new Set(common);
  const baseOrder = base.titles.filter((title) => keep.has(title));
  const oursOrder = ours.titles.filter((title) => keep.has(title));
  const theirsOrder = theirs.titles.filter((title) => keep.has(title));
  const chosenOrder = chooseOrder(baseOrder, oursOrder, theirsOrder);

  let order: SectionTemplateData["order"];
  let orderSlot: MergeConflictSlot | undefined;
  if (Array.isArray(chosenOrder)) {
    order = chosenOrder;
  } else {
    orderSlot = {
      id: nextId(),
      kind: "section_order",
      section: chosenOrder.conflictAt,
      base: baseOrder,
      ours: oursOrder,
      theirs: theirsOrder,
    };
    conflicts.unshift(orderSlot);
    order = { slotId: orderSlot.id, fallback: oursOrder };
  }

  const previewSequence = buildSequence(Array.isArray(order) ? order : order.fallback, extras);
  const parts: MergeTemplatePart[] = [...preamble.parts];
  if (orderSlot) parts.push({ type: "conflict", slot: orderSlot });
  for (const title of previewSequence) {
    const sectionParts = sections[title];
    if (sectionParts) parts.push(...sectionParts);
  }

  return {
    mode: "section",
    moved,
    parts,
    conflicts,
    layout: { preamble: preamble.parts, sections, order, extras },
  };
}

export function buildMergeTemplate(base: string, ours: string, theirs: string): MergeTemplate {
  const baseLines = toLines(base);
  const oursLines = toLines(ours);
  const theirsLines = toLines(theirs);

  let seq = 0;
  const plain = lineMergeParts(baseLines, oursLines, theirsLines, { lineOffset: 0 }, () => `conflict-${++seq}`);
  if (plain.conflicts.length === 0) {
    return { mode: "line", moved: plain.moved, parts: plain.parts, conflicts: [] };
  }

  return (
    sectionMergeTemplate(baseLines, oursLines, theirsLines) ?? {
      mode: "line",
      moved: plain.moved,
      parts: plain.parts,
      conflicts: plain.conflicts,
    }
  );
}

function resolveTextSlotLines(slot: MergeConflictSlot, pick: MergePick): string[] {
  switch (pick.pick) {
    case "fork":
      return slot.ours;
    case "parent":
      return slot.theirs;
    case "both":
      return [...slot.ours, ...slot.theirs];
    case "custom":
      return pick.text === "" ? [] : toLines(pick.text ?? "");
  }
}

function resolveOrderSlot(slot: MergeConflictSlot, pick: MergePick): string[] | null {
  switch (pick.pick) {
    case "fork":
      return slot.ours;
    case "parent":
      return slot.theirs;
    case "both": {
      const seen = new Set(slot.ours);
      return [...slot.ours, ...slot.theirs.filter((title) => !seen.has(title))];
    }
    case "custom": {
      const lines = toLines(pick.text ?? "")
        .map((line) => line.trim())
        .filter((line) => line !== "");
      const expected = new Set(slot.base);
      if (lines.length !== expected.size) return null;
      const unique = new Set(lines);
      if (unique.size !== expected.size) return null;
      for (const line of lines) {
        if (!expected.has(line)) return null;
      }
      return lines;
    }
  }
}

function assembleParts(
  parts: MergeTemplatePart[],
  resolveSlot: (slot: MergeConflictSlot) => string[],
): string[] {
  const lines: string[] = [];
  for (const part of parts) {
    if (part.type === "fixed") {
      lines.push(...part.text.split("\n"));
    } else {
      lines.push(...resolveSlot(part.slot));
    }
  }
  return lines;
}

function isValidChoice(value: unknown): value is MergePickChoice {
  return value === "fork" || value === "parent" || value === "both" || value === "custom";
}

export function applyMergeTemplate(template: MergeTemplate, picks: MergePick[]): ApplyTemplateResult {
  const slotMap = new Map(template.conflicts.map((slot) => [slot.id, slot]));
  const pickMap = new Map<string, MergePick>();
  for (const item of picks) {
    if (!item || typeof item.id !== "string" || !slotMap.has(item.id)) {
      return { ok: false, reason: "unknown_pick" };
    }
    if (pickMap.has(item.id)) {
      return { ok: false, reason: "duplicate_pick" };
    }
    if (!isValidChoice(item.pick)) {
      return { ok: false, reason: "invalid_pick" };
    }
    if (item.pick === "custom" && typeof item.text !== "string") {
      return { ok: false, reason: "invalid_pick" };
    }
    pickMap.set(item.id, item);
  }
  if (pickMap.size !== slotMap.size) {
    return { ok: false, reason: "missing_pick" };
  }

  const resolveNonOrder = (slot: MergeConflictSlot) => resolveTextSlotLines(slot, pickMap.get(slot.id)!);

  if (template.mode === "line" || !template.layout) {
    const lines = assembleParts(template.parts, resolveNonOrder);
    return { ok: true, text: lines.join("\n"), moved: template.moved };
  }

  const { layout } = template;
  let order: string[];
  if (Array.isArray(layout.order)) {
    order = layout.order;
  } else {
    const orderSlot = slotMap.get(layout.order.slotId)!;
    const resolved = resolveOrderSlot(orderSlot, pickMap.get(orderSlot.id)!);
    if (!resolved) return { ok: false, reason: "invalid_pick" };
    order = resolved;
  }

  const sequence = buildSequence(order, layout.extras);
  const blocks: string[][] = [];
  const preambleLines = trimTrailingBlank(assembleParts(layout.preamble, resolveNonOrder));
  if (preambleLines.length > 0) blocks.push(preambleLines);
  for (const title of sequence) {
    const sectionLines = trimTrailingBlank(assembleParts(layout.sections[title] ?? [], resolveNonOrder));
    if (sectionLines.length > 0) blocks.push(sectionLines);
  }
  return {
    ok: true,
    text: blocks.map((block) => block.join("\n")).join("\n\n"),
    moved: template.moved,
  };
}

function markerFor(slot: MergeConflictSlot): string {
  const details: string[] = [];
  if (slot.kind === "section_order") details.push("Section order");
  else if (slot.section) details.push(slot.section);
  if (slot.line !== undefined) details.push(`line ${slot.line}`);
  const suffix = details.length > 0 ? ` (${details.join(", ")})` : "";
  return `${UNRESOLVED_MARKER_PREFIX} ${slot.id}${suffix} >>>>>>>`;
}

export function renderMergePreview(template: MergeTemplate, picks: MergePick[]): string {
  const slotMap = new Map(template.conflicts.map((slot) => [slot.id, slot]));
  const pickMap = new Map(picks.map((item) => [item.id, item]));

  const resolveNonOrder = (slot: MergeConflictSlot) => {
    const picked = pickMap.get(slot.id);
    if (!picked) return [markerFor(slot)];
    return resolveTextSlotLines(slot, picked);
  };

  if (template.mode === "line" || !template.layout) {
    return assembleParts(template.parts, resolveNonOrder).join("\n");
  }

  const { layout } = template;
  const blocks: string[][] = [];
  const preambleLines = trimTrailingBlank(assembleParts(layout.preamble, resolveNonOrder));
  if (preambleLines.length > 0) blocks.push(preambleLines);

  let order: string[];
  if (Array.isArray(layout.order)) {
    order = layout.order;
  } else {
    const orderSlot = slotMap.get(layout.order.slotId);
    const picked = orderSlot ? pickMap.get(orderSlot.id) : undefined;
    const resolved = orderSlot && picked ? resolveOrderSlot(orderSlot, picked) : null;
    if (resolved) {
      order = resolved;
    } else {
      order = layout.order.fallback;
      if (orderSlot) blocks.push([markerFor(orderSlot)]);
    }
  }

  const sequence = buildSequence(order, layout.extras);
  for (const title of sequence) {
    const sectionLines = trimTrailingBlank(assembleParts(layout.sections[title] ?? [], resolveNonOrder));
    if (sectionLines.length > 0) blocks.push(sectionLines);
  }
  return blocks.map((block) => block.join("\n")).join("\n\n");
}

export function mergeThreeWay(base: string, ours: string, theirs: string): MergeResult {
  const baseLines = toLines(base);
  const oursLines = toLines(ours);
  const theirsLines = toLines(theirs);

  const plain = lineMerge(baseLines, oursLines, theirsLines, { lineOffset: 0 });
  if (plain.ok) return { ok: true, text: plain.lines.join("\n"), moved: plain.moved };

  return sectionMerge(baseLines, oursLines, theirsLines) ?? { ok: false, conflicts: plain.conflicts };
}
