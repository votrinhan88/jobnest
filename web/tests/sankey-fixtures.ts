import { createElement } from "react";
import { render } from "@testing-library/react";
import { expect, vi } from "vitest";
import { SankeyChart } from "@/features/statistics/ui/sankey-chart";
import type { JobStatus } from "@/server/csv";
import {
  OUTCOME_STAGES,
  PIPELINE_STAGES,
  buildSankey,
  type FlowEntry,
  type FlowGraph,
} from "@/features/statistics/lib/sankey";
import {
  CHART_WIDTH,
  bandPath,
  layoutSankey,
  type LayoutLink,
  type LayoutNode,
  type LayoutSize,
  type SankeyLayout,
} from "@/features/statistics/lib/sankey-layout";
import { allCss, rule } from "./css";

export const FIXED_CANVAS: LayoutSize = { width: 720, height: 320 };
export const CONTAINER_WIDTHS = [360, 768, 1280, 1920];
const OUTCOME_IDS: string[] = [...OUTCOME_STAGES];
export const MIN_LABEL_GAP = 18;
export const READABLE_BAND = 10;
export const MIN_TEXT_PX = 11;
export const EPSILON = 1e-6;

export function canvasAt(width: number): LayoutSize {
  return { width, height: Math.round((width * 3) / 4) };
}

export function path(id: string, ...stages: JobStatus[]): FlowEntry[] {
  return stages.slice(0, -1).map((from, i) => ({ job_id: id, from, to: stages[i + 1] }));
}

export function many(count: number, prefix: string, ...stages: JobStatus[]): FlowEntry[] {
  return Array.from({ length: count }, (_, i) => path(`${prefix}${i}`, ...stages)).flat();
}

export function bulkSkips(count: number): FlowEntry[] {
  return many(count, "s", "", "skipped");
}

export function linkMap(source: FlowEntry[] | FlowGraph): Record<string, number> {
  const graph = Array.isArray(source) ? buildSankey(source) : source;
  return Object.fromEntries(graph.links.map((l) => [`${l.source}>${l.target}`, l.value]));
}

export function pendingMap(source: FlowEntry[] | FlowGraph): Record<string, number> {
  const graph = Array.isArray(source) ? buildSankey(source) : source;
  return Object.fromEntries(graph.nodes.map((n) => [n.id, n.pending]));
}

export function jobCount(entries: FlowEntry[]): number {
  return new Set(entries.map((e) => e.job_id)).size;
}

export function placedJobs(graph: FlowGraph): number {
  const exits = graph.links
    .filter((l) => OUTCOME_IDS.includes(l.target))
    .reduce((sum, l) => sum + l.value, 0);
  return exits + graph.nodes.reduce((sum, n) => sum + n.pending, 0);
}

// Arrivals minus departures minus pending, for the stages that jobs only reach by a band.
export function flowGaps(graph: FlowGraph, entries: FlowEntry[]): Record<string, number> {
  const gaps: Record<string, number> = {};
  const firstSteps = new Map<string, FlowEntry>();
  for (const entry of entries) {
    if (!firstSteps.has(entry.job_id)) firstSteps.set(entry.job_id, entry);
  }
  const startingStages = new Set([...firstSteps.values()].map(({ from }) => from));
  for (const node of graph.nodes) {
    if (startingStages.has(node.id) || node.id === "" || OUTCOME_IDS.includes(node.id)) continue;
    const arriving = graph.links.filter((l) => l.target === node.id).reduce((s, l) => s + l.value, 0);
    if (arriving === 0) continue;
    const leaving = graph.links.filter((l) => l.source === node.id).reduce((s, l) => s + l.value, 0);
    gaps[node.id] = arriving - leaving - node.pending;
  }
  return gaps;
}

export const BUSY_ENTRIES: FlowEntry[] = [
  ...bulkSkips(97),
  ...path("a", "", "shortlisted", "applied", "interview", "offer", "accepted"),
  ...path("b", "", "shortlisted", "applied", "interview", "skipped"),
  ...path("c", "", "shortlisted", "interview", "rejected"),
  ...path("d", "", "shortlisted", "applied", "offer", "rejected"),
  ...path("e", "", "rejected"),
  ...path("f", "", "shortlisted", "applied"),
];

export function layoutOf(entries: FlowEntry[], size?: LayoutSize) {
  const graph = buildSankey(entries);
  const layout = layoutSankey(graph, size ?? canvasAt(CHART_WIDTH));
  return { graph, layout };
}

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function randomLog(rand: () => number): FlowEntry[] {
  const entries: FlowEntry[] = [];
  const jobs = 1 + Math.floor(rand() * 120);
  for (let j = 0; j < jobs; j++) {
    const stop = Math.floor(rand() * PIPELINE_STAGES.length);
    const stages: JobStatus[] = PIPELINE_STAGES.slice(0, stop + 1);
    if (rand() < 0.5) stages.push(OUTCOME_STAGES[Math.floor(rand() * OUTCOME_STAGES.length)]);
    entries.push(...path(`j${j}`, ...stages));
  }
  return entries;
}

const randomLogCache = new Map<string, FlowEntry[][]>();

export function randomLogs(count: number, seed: number): FlowEntry[][] {
  const key = `${count}:${seed}`;
  const cached = randomLogCache.get(key);
  if (cached) return cached;
  const rand = seeded(seed);
  const logs = Array.from({ length: count }, () => randomLog(rand));
  randomLogCache.set(key, logs);
  return logs;
}

// One job per forward move, so every possible band exists with a value of one.
export function tinyLinks(): FlowEntry[] {
  const targets: JobStatus[] = [...PIPELINE_STAGES.slice(1), ...OUTCOME_STAGES];
  const entries: FlowEntry[] = [];
  PIPELINE_STAGES.forEach((from, rank) => {
    for (const to of targets) {
      const forward = !PIPELINE_STAGES.includes(to) || PIPELINE_STAGES.indexOf(to) > rank;
      if (forward) entries.push({ job_id: `${from}>${to}`, from, to });
    }
  });
  return entries;
}

export function allOutcomes(): FlowEntry[] {
  return [
    ...path("a", "", "shortlisted", "applied", "interview", "offer", "accepted"),
    ...path("b", "", "shortlisted", "applied", "interview", "offer", "rejected"),
    ...path("c", "", "shortlisted", "applied", "interview", "skipped"),
    ...path("d", "", "accepted"),
    ...path("e", "", "rejected"),
    ...path("f", "", "skipped"),
    ...path("g", "", "shortlisted", "applied"),
  ];
}

interface BandSample {
  x: number;
  top: number;
  bottom: number;
}

function cubic(p: number[], t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p[0] + 3 * mt * mt * t * p[1] + 3 * mt * t * t * p[2] + t * t * t * p[3];
}

// Reads the outline from the SVG path the chart draws, so it shares no geometry code with the
// layout's own overlap search.
export function bandSamples(link: LayoutLink, count = 160): BandSample[] {
  const n = bandPath(link).match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g)!.map(Number);
  const topX = [n[0], n[2], n[4], n[6]];
  const topY = [n[1], n[3], n[5], n[7]];
  const bottomY = [n[15], n[13], n[11], n[9]];
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    return { x: cubic(topX, t), top: cubic(topY, t), bottom: cubic(bottomY, t) };
  });
}

interface Crossing {
  link: LayoutLink;
  node: LayoutNode;
}

export function findCrossings(layout: SankeyLayout): Crossing[] {
  const found: Crossing[] = [];
  for (const link of layout.links) {
    const samples = bandSamples(link);
    for (const node of layout.nodes) {
      if (node === link.source || node === link.target) continue;
      const hit = samples.some(
        (s) => s.x > node.x0 && s.x < node.x1 && s.bottom > node.y0 && s.top < node.y1
      );
      if (hit) found.push({ link, node });
    }
  }
  return found;
}

export function findNodeOverlaps(layout: SankeyLayout): [LayoutNode, LayoutNode][] {
  const found: [LayoutNode, LayoutNode][] = [];
  layout.nodes.forEach((a, i) => {
    for (const b of layout.nodes.slice(i + 1)) {
      const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
      if (!apart) found.push([a, b]);
    }
  });
  return found;
}

export function expectInsideCanvas(layout: SankeyLayout, width: number): void {
  for (const n of layout.nodes) {
    expect(n.x0, `${n.id} x0`).toBeGreaterThanOrEqual(-EPSILON);
    expect(n.x1, `${n.id} x1`).toBeLessThanOrEqual(width + EPSILON);
    expect(n.y0, `${n.id} y0`).toBeGreaterThanOrEqual(-EPSILON);
    expect(n.y1, `${n.id} y1`).toBeLessThanOrEqual(layout.height + EPSILON);
  }
  for (const link of layout.links) {
    const name = `${link.source.id}>${link.target.id}`;
    const samples = bandSamples(link);
    expect(Math.min(...samples.map((s) => s.x)), `${name} left`).toBeGreaterThanOrEqual(-EPSILON);
    expect(Math.max(...samples.map((s) => s.x)), `${name} right`).toBeLessThanOrEqual(width + EPSILON);
    expect(Math.min(...samples.map((s) => s.top)), `${name} top`).toBeGreaterThanOrEqual(-EPSILON);
    expect(Math.max(...samples.map((s) => s.bottom)), `${name} bottom`).toBeLessThanOrEqual(layout.height + EPSILON);
  }
}

export function fakeNode(
  id: string,
  column: number,
  box: { x0: number; y0: number; y1: number }
): LayoutNode {
  return {
    id: id as JobStatus,
    label: id,
    column,
    pending: 0,
    x0: box.x0,
    x1: box.x0 + 16,
    y0: box.y0,
    y1: box.y1,
    value: 1,
    labelX: box.x0 + 8,
    labelY: 24,
    labelAnchor: "middle",
  };
}

export function fakeLink(source: LayoutNode, target: LayoutNode, width: number): LayoutLink {
  const mid = (source.y0 + source.y1) / 2;
  return { source, target, value: 1, width, targetWidth: width, y0: mid, y1: (target.y0 + target.y1) / 2 };
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

export function tagRects(container: HTMLElement): Rect[] {
  return [...container.querySelectorAll("[data-sankey-tag]")].map((el) => ({
    x: Number(el.getAttribute("x")),
    y: Number(el.getAttribute("y")),
    width: Number(el.getAttribute("width")),
    height: Number(el.getAttribute("height")),
  }));
}

export function viewBoxSize(container: HTMLElement): { width: number; height: number } {
  const [, , width, height] = container.querySelector("svg")!.getAttribute("viewBox")!.split(" ").map(Number);
  return { width, height };
}

function pixels(value: string): number {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  const raw = ref ? allCss.match(new RegExp(`${ref[1]}:\\s*([\\d.]+)px`))![1] : value;
  return parseFloat(raw);
}

export function fontPx(selector: string): number {
  return pixels(rule(allCss, selector)["font-size"]);
}

// jsdom applies no stylesheet, so the cascade is read off the source: the class whose rule
// comes last wins.
export function resolvedFill(el: Element): string {
  let winner = { at: -1, fill: "" };
  for (const cls of el.classList) {
    const at = allCss.indexOf(`\n.${cls} {`);
    if (at <= winner.at) continue;
    const fill = rule(allCss, `.${cls}`).fill;
    if (fill) winner = { at, fill };
  }
  return winner.fill;
}

interface Crossing2 {
  a: LayoutLink;
  b: LayoutLink;
}

// Two bands cross when their order at the start of the span they share differs from their order
// at its end. Bands that end at the same stage may wobble past each other in between, because
// their curves have different spans.
export function findBandCrossings(layout: SankeyLayout): Crossing2[] {
  const found: Crossing2[] = [];
  const outlines = layout.links.map((link) => bandSamples(link, 400));
  const centre = (samples: BandSample[], x: number): number => {
    let i = 1;
    while (i < samples.length - 1 && samples[i].x < x) i++;
    const p = samples[i - 1];
    const q = samples[i];
    const f = q.x === p.x ? 0 : (x - p.x) / (q.x - p.x);
    const mid = (s: BandSample) => (s.top + s.bottom) / 2;
    return mid(p) + f * (mid(q) - mid(p));
  };
  layout.links.forEach((a, i) => {
    for (let j = i + 1; j < layout.links.length; j++) {
      const b = layout.links[j];
      const lo = Math.max(a.source.x1, b.source.x1);
      const hi = Math.min(a.target.x0, b.target.x0);
      if (hi <= lo) continue;
      const start = centre(outlines[i], lo) - centre(outlines[j], lo);
      const end = centre(outlines[i], hi) - centre(outlines[j], hi);
      if (Math.abs(start) > 0.05 && Math.abs(end) > 0.05 && start * end < 0) found.push({ a, b });
    }
  });
  return found;
}

const bandName = (link: LayoutLink) => `${link.source.id}>${link.target.id}`;

export function crossingNames(crossings: Crossing2[]): string[] {
  return crossings.map(({ a, b }) => `${bandName(a)} x ${bandName(b)}`);
}

// Renders the chart in a container of the given width by driving a stubbed ResizeObserver.
export function renderChartAt(graph: FlowGraph, width: number) {
  class StubObserver {
    constructor(private callback: ResizeObserverCallback) {}
    observe() {
      this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", StubObserver);
  try {
    return render(createElement(SankeyChart, { graph }));
  } finally {
    vi.unstubAllGlobals();
  }
}
