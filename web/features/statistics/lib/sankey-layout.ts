import type { FlowGraph, FlowNode, FlowStage } from "@/features/statistics/lib/sankey";

export interface LayoutSize {
  width: number;
  height: number;
}

export interface LayoutNode extends FlowNode {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  value: number;
  labelX: number;
  labelY: number;
  labelAnchor: "middle" | "start";
}

export interface LayoutLink {
  source: LayoutNode;
  target: LayoutNode;
  value: number;
  width: number;
  targetWidth: number;
  y0: number;
  y1: number;
}

export interface SankeyLayout {
  nodes: LayoutNode[];
  links: LayoutLink[];
  height: number;
}

export interface BandOverlap {
  link: LayoutLink;
  node: LayoutNode;
  push: number;
}

export type PassSide = "above" | "below" | "free" | "unavoidable";

export interface PassConflict {
  link: string;
  stage: FlowStage;
}

// Geometry is authored at this width and scaled by width / CHART_WIDTH. Text never scales.
export const CHART_WIDTH = 840;
export const MIN_CHART_WIDTH = 280;

const NODE_WIDTH = 16;
const MARGIN_X = 48;
const MARGIN_BOTTOM = 12;
const HEADER_PAD = 11;
const MAX_UNIT = 28;
const NODE_GAP = 12;
const TAG_GAP = 2;
const TAG_CLEARANCE = 6;
const LABEL_OFFSET = 8;
const CLEARANCE = 6;
const TAG_HEIGHT = 26;
const MIN_TAG_HEIGHT = 22;
const COUNT_CHAR_WIDTH = 8;
const CURVE_SAMPLES = 80;
const MAX_PASSES = 60;
const MAX_SQUEEZES = 60;
const MIN_TIGHT = 0.1;
const SQUEEZE_FACTOR = 0.9;
const PROGRESS_SHARE = 0.35;
const DROP_SHARE = 0.35;
const DROPS = new Set<string>(["rejected", "skipped"]);
const TAG_CHAR_WIDTH = 8;
const TAG_CHROME = 36;
const EXIT_RANK: Record<string, number> = { accepted: 0, rejected: 1, skipped: 2 };
const EXIT_CURVE = 0.2;

export function tagWidth(label: string): number {
  return label.length * TAG_CHAR_WIDTH + TAG_CHROME;
}

export function tagHeightFor(width: number): number {
  const scaled = Math.round((TAG_HEIGHT * width) / CHART_WIDTH);
  return Math.min(TAG_HEIGHT, Math.max(MIN_TAG_HEIGHT, scaled));
}

const isDrop = (id: string) => DROPS.has(id);

function metrics(width: number) {
  const scale = width / CHART_WIDTH;
  const scaled = (value: number, floor: number) => Math.max(floor, Math.round(value * scale));
  return {
    nodeWidth: scaled(NODE_WIDTH, 6),
    marginX: scaled(MARGIN_X, 8),
    marginBottom: scaled(MARGIN_BOTTOM, 4),
    headerPad: scaled(HEADER_PAD, 4),
    nodeGap: scaled(NODE_GAP, 4),
    labelOffset: scaled(LABEL_OFFSET, 4),
    clearance: scaled(CLEARANCE, 3),
    maxUnit: MAX_UNIT * scale,
    tagHeight: tagHeightFor(width),
  };
}

// A node is as tall as the sum of its arriving band ends (sqrt of each count), or of its
// leaving ends when nothing arrives, or sqrt of its pending jobs when it has no band at all.
function nodeWeights(graph: FlowGraph) {
  const weight = (count: number) => Math.sqrt(count);
  const inWeight = new Map<string, number>();
  const outWeight = new Map<string, number>();
  for (const link of graph.links) {
    outWeight.set(link.source, (outWeight.get(link.source) ?? 0) + weight(link.value));
    inWeight.set(link.target, (inWeight.get(link.target) ?? 0) + weight(link.value));
  }
  const nodeWeight = new Map<string, number>(
    graph.nodes.map((node) => {
      const arriving = inWeight.get(node.id) ?? 0;
      const leaving = outWeight.get(node.id) ?? 0;
      return [node.id, arriving > 0 ? arriving : leaving > 0 ? leaving : weight(node.pending)];
    })
  );
  return { weight, inWeight, outWeight, nodeWeight };
}

function columnLoads(graph: FlowGraph, nodeWeight: Map<string, number>, nodeGap: number) {
  const columns = new Map<number, FlowNode[]>();
  for (const node of graph.nodes) {
    const column = columns.get(node.column) ?? [];
    column.push(node);
    columns.set(node.column, column);
  }
  const loads = [...columns.values()].map((members) => {
    const progress = members.filter((n) => !isDrop(n.id));
    const drops = members.filter((n) => isDrop(n.id));
    return {
      progressTotal: progress.reduce((sum, n) => sum + nodeWeight.get(n.id)!, 0),
      dropTotal: drops.reduce((sum, n) => sum + nodeWeight.get(n.id)!, 0),
      progressGaps: Math.max(0, progress.length - 1) * nodeGap,
      dropGaps: Math.max(0, drops.length - 1) * nodeGap,
    };
  });
  return { columns, loads };
}

// The ranks of every exit a stage can reach, through its own bands and its descendants'.
function reachableRanks(graph: FlowGraph): Map<string, Set<number>> {
  const reach = new Map<string, Set<number>>(graph.nodes.map((n) => [n.id, new Set<number>()]));
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of graph.links) {
      const into = reach.get(link.source);
      if (!into) continue;
      const rank = EXIT_RANK[link.target];
      const add = rank !== undefined ? [rank] : [...(reach.get(link.target) ?? [])];
      for (const r of add) {
        if (!into.has(r)) {
          into.add(r);
          changed = true;
        }
      }
    }
  }
  return reach;
}

function passSide(rank: number, ranks: Set<number>, drop: boolean): PassSide {
  if (ranks.size === 0) return "free";
  const lo = Math.min(...ranks);
  const hi = Math.max(...ranks);
  if (rank < lo) return "above";
  if (rank > hi) return "below";
  if (lo === hi) return "free";
  if (rank === hi) return "below";
  if (rank === lo) return drop ? "unavoidable" : "above";
  return "unavoidable";
}

interface PassPlan {
  linkIndex: number;
  link: string;
  stage: FlowStage;
  side: PassSide;
  above: boolean;
}

// A band to an exit passes every stage between its two columns. Exits are ranked Accepted,
// Rejected, Skipped from the top. It passes above a stage when no exit that stage reaches is
// higher than its own, and below when none is lower. A band strictly between the stage's exits
// must cross one of them. A band to Rejected or Skipped that shares its exit with the highest of
// them could pass above the stage, but that would sink the stage below the exits, so it passes
// below and crosses the stage's lower exits. Both cases are listed as conflicts.
function passPlans(graph: FlowGraph): PassPlan[] {
  const reach = reachableRanks(graph);
  const columnOf = new Map(graph.nodes.map((n) => [n.id, n.column]));
  const plans: PassPlan[] = [];
  graph.links.forEach((link, linkIndex) => {
    const rank = EXIT_RANK[link.target];
    if (rank === undefined) return;
    const from = columnOf.get(link.source)!;
    const to = columnOf.get(link.target)!;
    for (const node of graph.nodes) {
      if (node.column <= from || node.column >= to || isDrop(node.id)) continue;
      const ranks = reach.get(node.id)!;
      const side = passSide(rank, ranks, isDrop(link.target));
      const above = side === "above" || (side === "free" && !isDrop(link.target));
      plans.push({ linkIndex, link: `${link.source}>${link.target}`, stage: node.id, side, above });
    }
  });
  return plans;
}

export function unavoidableConflicts(graph: FlowGraph): PassConflict[] {
  return passPlans(graph)
    .filter((plan) => plan.side === "unavoidable")
    .map(({ link, stage }) => ({ link, stage }));
}

function assignRows(items: { center: number; width: number }[]): number[] {
  const order = items.map((_, i) => i).sort((a, b) => items[a].center - items[b].center);
  const rows = new Array<number>(items.length).fill(0);
  const rights: number[] = [];
  for (const index of order) {
    const left = items[index].center - items[index].width / 2;
    let row = 0;
    while (rights[row] !== undefined && left < rights[row] + TAG_CLEARANCE) row++;
    rows[index] = row;
    rights[row] = items[index].center + items[index].width / 2;
  }
  return rows;
}

// The canvas is always the size it is given. Progress stages stack from the top, inside the
// upper share of the plot area. Drops (Rejected, Skipped) stack from the bottom, inside the
// lower share. A stage that a band crosses is pushed down until the band passes above it, and a
// stage that a band must pass above is pushed the same way. When the pushed stages run out of
// height, the band unit shrinks and the layout is rebuilt.
export function layoutSankey(graph: FlowGraph, size: LayoutSize): SankeyLayout {
  const height = size.height;
  if (graph.nodes.length === 0) return { nodes: [], links: [], height };

  const m = metrics(size.width);
  const { weight, outWeight, nodeWeight } = nodeWeights(graph);
  const outCount = new Map<string, number>();
  const inCount = new Map<string, number>();
  for (const link of graph.links) {
    outCount.set(link.source, (outCount.get(link.source) ?? 0) + link.value);
    inCount.set(link.target, (inCount.get(link.target) ?? 0) + link.value);
  }
  const valueOf = (node: FlowNode) =>
    Math.max(inCount.get(node.id) ?? 0, outCount.get(node.id) ?? 0) || node.pending;
  // The leaving ends are scaled by the same factor so that together they fill the node.
  const leavingScale = (id: string) => {
    const out = outWeight.get(id) ?? 0;
    return out > 0 ? nodeWeight.get(id)! / out : 1;
  };

  const { columns, loads } = columnLoads(graph, nodeWeight, m.nodeGap);
  const maxColumn = Math.max(...graph.nodes.map((n) => n.column));
  const hasStack = [...columns.values()].some((members) => members.length > 1);

  const scrape = graph.nodes.find((n) => n.id === "");
  const marginLeft = scrape
    ? Math.max(m.marginX, 8 + String(valueOf(scrape)).length * COUNT_CHAR_WIDTH)
    : m.marginX;
  const stackedReserve = hasStack
    ? Math.max(
        ...[...columns.values()]
          .filter((members) => members.length > 1)
          .flatMap((members) => members.map((n) => tagWidth(n.label)))
      ) + m.labelOffset
    : 0;
  const spanX = size.width - marginLeft - m.marginX - m.nodeWidth - stackedReserve;
  const stepX = maxColumn > 0 ? Math.max(0, spanX / maxColumn) : 0;
  const columnX = (column: number) =>
    maxColumn > 0 ? marginLeft + column * stepX : (size.width - m.nodeWidth) / 2;

  const headerNodes = graph.nodes.filter((n) => (columns.get(n.column)?.length ?? 0) <= 1);
  const headerCenter = (node: FlowNode) => {
    const half = tagWidth(node.label) / 2;
    const center = columnX(node.column) + m.nodeWidth / 2;
    return Math.min(size.width - half, Math.max(half, center));
  };
  const headerRows = assignRows(
    headerNodes.map((node) => ({ center: headerCenter(node), width: tagWidth(node.label) }))
  );
  const rowOf = new Map(headerNodes.map((node, i) => [node.id, headerRows[i]]));
  const rowCount = Math.max(1, ...headerRows.map((row) => row + 1));
  const marginTop = m.headerPad * 2 + rowCount * m.tagHeight + (rowCount - 1) * TAG_GAP;
  const headerY = (row: number) => m.headerPad + row * (m.tagHeight + TAG_GAP) + m.tagHeight / 2;

  const plot = Math.max(0, height - marginTop - m.marginBottom);
  const topCapacity = plot * PROGRESS_SHARE;
  const bottomCapacity = plot * DROP_SHARE;

  let floorUnit = 1;
  for (const link of graph.links) {
    floorUnit = Math.max(floorUnit, 1 / (weight(link.value) * leavingScale(link.source)));
  }
  let fitUnit = m.maxUnit;
  for (const load of loads) {
    if (load.progressTotal > 0) {
      fitUnit = Math.min(fitUnit, Math.max(0, topCapacity - load.progressGaps) / load.progressTotal);
    }
    if (load.dropTotal > 0) {
      fitUnit = Math.min(fitUnit, Math.max(0, bottomCapacity - load.dropGaps) / load.dropTotal);
    }
  }
  const startUnit = Math.max(floorUnit, fitUnit);

  const plans = passPlans(graph);
  const aboveOf = new Map(plans.map((plan) => [`${plan.linkIndex}:${plan.stage}`, plan.above]));
  const passesAbove = (linkIndex: number, stage: string) => aboveOf.get(`${linkIndex}:${stage}`) ?? true;

  // A band that passes a stage on top leaves above the bands that end at that stage and arrives
  // above the bands that start there, so what is above at the origin stays above at the
  // destination. Bands to exits keep the exit order, and a band that skips a stage goes over it.
  type Ordered = { index: number; source: LayoutNode; target: LayoutNode };
  const leavingOrder = (a: Ordered, b: Ordered) => {
    const ra = EXIT_RANK[a.target.id];
    const rb = EXIT_RANK[b.target.id];
    if (ra !== undefined && rb !== undefined) return ra - rb || a.index - b.index;
    if (ra !== undefined) return passesAbove(a.index, b.target.id) ? -1 : 1;
    if (rb !== undefined) return passesAbove(b.index, a.target.id) ? 1 : -1;
    return b.target.column - a.target.column || a.index - b.index;
  };
  const arrivingOrder = (a: Ordered, b: Ordered) => {
    if (a.source.column === b.source.column) return a.index - b.index;
    const [far, near] = a.source.column < b.source.column ? [a, b] : [b, a];
    const farFirst = passesAbove(far.index, near.source.id);
    return (far === a ? 1 : -1) * (farFirst ? -1 : 1);
  };

  const build = (offsets: Map<string, number>, unit: number, tight: number): SankeyLayout => {
    const gap = Math.max(1, m.nodeGap * tight);
    const nodes: LayoutNode[] = [];
    for (const [column, members] of columns) {
      const stacked = members.length > 1;
      const x0 = columnX(column);

      const tops = new Map<string, number>();
      let dropCursor = height - m.marginBottom;
      for (const node of [...members].reverse().filter((n) => isDrop(n.id))) {
        const nodeHeight = nodeWeight.get(node.id)! * unit;
        const top = dropCursor - nodeHeight;
        tops.set(node.id, top);
        dropCursor = top - gap;
      }
      let progressCursor = marginTop;
      for (const node of members.filter((n) => !isDrop(n.id))) {
        const top = progressCursor + (offsets.get(node.id) ?? 0);
        tops.set(node.id, top);
        progressCursor = top + nodeWeight.get(node.id)! * unit + gap;
      }

      const stackedLabelYs = new Map<string, number>();
      if (stacked) {
        let maxLabelY = height - m.tagHeight / 2;
        for (const node of [...members].reverse()) {
          const center = tops.get(node.id)! + (nodeWeight.get(node.id)! * unit) / 2;
          const labelY = Math.min(center, maxLabelY);
          stackedLabelYs.set(node.id, labelY);
          maxLabelY = labelY - m.tagHeight - TAG_GAP;
        }
      }

      for (const node of members) {
        const nodeHeight = nodeWeight.get(node.id)! * unit;
        const top = tops.get(node.id)!;
        nodes.push({
          id: node.id,
          label: node.label,
          column: node.column,
          pending: node.pending,
          x0,
          x1: x0 + m.nodeWidth,
          y0: top,
          y1: top + nodeHeight,
          value: valueOf(node),
          labelX: stacked ? x0 + m.nodeWidth + m.labelOffset : headerCenter(node),
          labelY: stackedLabelYs.get(node.id) ?? headerY(rowOf.get(node.id) ?? 0),
          labelAnchor: stacked ? "start" : "middle",
        });
      }
    }

    const byId = new Map<string, LayoutNode>(nodes.map((n) => [n.id, n]));
    const drafts = graph.links.map((link, index) => ({
      source: byId.get(link.source)!,
      target: byId.get(link.target)!,
      value: link.value,
      width: weight(link.value) * leavingScale(link.source) * unit,
      targetWidth: weight(link.value) * unit,
      index,
      y0: 0,
      y1: 0,
    }));

    type Draft = (typeof drafts)[number];
    const leaving = new Map<string, Draft[]>();
    const arriving = new Map<string, Draft[]>();
    for (const d of drafts) {
      leaving.set(d.source.id, [...(leaving.get(d.source.id) ?? []), d]);
      arriving.set(d.target.id, [...(arriving.get(d.target.id) ?? []), d]);
    }

    // Bands stack from the top of a node in their order, leaving and arriving alike.
    const place = () => {
      for (const [id, group] of leaving) {
        let top = byId.get(id)!.y0;
        for (const d of group) {
          d.y0 = top + d.width / 2;
          top += d.width;
        }
      }
      for (const [id, group] of arriving) {
        let top = byId.get(id)!.y0;
        for (const d of group) {
          d.y1 = top + d.targetWidth / 2;
          top += d.targetWidth;
        }
      }
    };

    for (const group of leaving.values()) group.sort(leavingOrder);
    for (const group of arriving.values()) group.sort(arrivingOrder);
    place();

    const links: LayoutLink[] = drafts.map(({ source, target, value, width, targetWidth, y0, y1 }) => ({
      source,
      target,
      value,
      width,
      targetWidth,
      y0,
      y1,
    }));
    return { nodes, links, height };
  };

  type Sides = Map<string, "above" | "below">;
  const sideKey = (linkIndex: number, nodeId: string) => `${linkIndex}:${nodeId}`;

  // Stages that a band must pass below are left alone first. Whatever a band still touches after
  // that is pushed down, so no band ever runs through a stage.
  const settle = (unit: number, tight: number, sides: Sides): SankeyLayout => {
    const clearance = Math.max(1, m.clearance * tight);
    const offsets = new Map<string, number>();
    let layout = build(offsets, unit, tight);
    for (const strict of [false, true]) {
      for (let pass = 0; pass < MAX_PASSES; pass++) {
        const pushes = new Map<string, number>();
        const note = (id: string, push: number) => pushes.set(id, Math.max(pushes.get(id) ?? 0, push));
        for (const o of findBandOverlaps(layout, clearance)) {
          if (isDrop(o.node.id)) continue;
          const side = sides.get(sideKey(layout.links.indexOf(o.link), o.node.id));
          if (side !== "below" || strict) note(o.node.id, o.push);
        }
        for (const [key, side] of sides) {
          if (side !== "above") continue;
          const colon = key.indexOf(":");
          const link = layout.links[Number(key.slice(0, colon))];
          const node = layout.nodes.find((n) => n.id === key.slice(colon + 1))!;
          const push = pushBelow(link, node, clearance);
          if (push > 0) note(node.id, push);
        }
        if (pushes.size === 0) break;
        for (const [id, push] of pushes) {
          offsets.set(id, Math.min(height, (offsets.get(id) ?? 0) + push));
        }
        layout = build(offsets, unit, tight);
      }
    }
    return layout;
  };

  const sides: Sides = new Map(
    plans.map((plan) => [
      sideKey(plan.linkIndex, plan.stage),
      plan.above ? ("above" as const) : ("below" as const),
    ])
  );

  const lowest = (layout: SankeyLayout) => Math.max(...layout.nodes.map((n) => n.y1)) + m.marginBottom;
  let unit = startUnit;
  let tight = 1;
  let layout = settle(unit, tight, sides);
  for (let squeeze = 0; squeeze < MAX_SQUEEZES; squeeze++) {
    if (lowest(layout) <= height + 1e-6) break;
    if (unit > floorUnit) unit = Math.max(floorUnit, unit * SQUEEZE_FACTOR);
    else if (tight > MIN_TIGHT) tight *= SQUEEZE_FACTOR;
    else break;
    layout = settle(unit, tight, sides);
  }
  return layout;
}

// Bands into an exit change height early and then run level, which keeps them clear of the
// stages they pass; every other band changes height evenly between its two ends.
function controlX(link: LayoutLink): number {
  const share = EXIT_RANK[link.target.id] !== undefined ? EXIT_CURVE : 0.5;
  return link.source.x1 + share * (link.target.x0 - link.source.x1);
}

function bandPoint(link: LayoutLink, t: number): { x: number; y: number } {
  const x1 = link.source.x1;
  const x0 = link.target.x0;
  const mid = controlX(link);
  const mt = 1 - t;
  const x = mt * mt * mt * x1 + 3 * mt * mt * t * mid + 3 * mt * t * t * mid + t * t * t * x0;
  const y = link.y0 + (3 * t * t - 2 * t * t * t) * (link.y1 - link.y0);
  return { x, y };
}

export function bandPath(link: LayoutLink): string {
  const x0 = link.source.x1;
  const x1 = link.target.x0;
  const mid = controlX(link);
  const topStart = link.y0 - link.width / 2;
  const topEnd = link.y1 - link.targetWidth / 2;
  const bottomStart = link.y0 + link.width / 2;
  const bottomEnd = link.y1 + link.targetWidth / 2;
  return (
    `M${x0},${topStart} C${mid},${topStart} ${mid},${topEnd} ${x1},${topEnd} ` +
    `L${x1},${bottomEnd} C${mid},${bottomEnd} ${mid},${bottomStart} ${x0},${bottomStart} Z`
  );
}

export function bandWidth(link: LayoutLink, t: number): number {
  return link.width + (3 * t * t - 2 * t * t * t) * (link.targetWidth - link.width);
}

// How far a node must move down for the band to pass above it, over the band's span in x.
function pushBelow(link: LayoutLink, node: LayoutNode, clearance: number): number {
  let push = 0;
  for (let i = 0; i <= CURVE_SAMPLES; i++) {
    const p = bandPoint(link, i / CURVE_SAMPLES);
    if (p.x < node.x0 - 0.5 || p.x > node.x1 + 0.5) continue;
    const bottom = p.y + bandWidth(link, i / CURVE_SAMPLES) / 2;
    push = Math.max(push, bottom - (node.y0 - clearance));
  }
  return push;
}

// A node strictly between a band's two columns must lie clear of the band wherever they
// overlap in x. The push is how far the node must move down to clear it.
export function findBandOverlaps(layout: SankeyLayout, clearance = CLEARANCE): BandOverlap[] {
  const overlaps: BandOverlap[] = [];
  for (const link of layout.links) {
    const lo = Math.min(link.source.column, link.target.column);
    const hi = Math.max(link.source.column, link.target.column);
    for (const node of layout.nodes) {
      if (node.column <= lo || node.column >= hi) continue;
      let push = 0;
      for (let i = 0; i <= CURVE_SAMPLES; i++) {
        const p = bandPoint(link, i / CURVE_SAMPLES);
        if (p.x < node.x0 - 0.5 || p.x > node.x1 + 0.5) continue;
        const half = bandWidth(link, i / CURVE_SAMPLES) / 2;
        const bottom = p.y + half;
        const top = p.y - half;
        if (bottom > node.y0 - clearance && top < node.y1 + clearance) {
          push = Math.max(push, bottom - (node.y0 - clearance));
        }
      }
      if (push > 0) overlaps.push({ link, node, push });
    }
  }
  return overlaps;
}
