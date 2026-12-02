export interface GraphInput {
  tag: string;
  parent?: string;
  importedAt: string;
  version?: number;
}

export interface GraphNode {
  tag: string;
  row: number;
  lane: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  fromRow: number;
  fromLane: number;
  toRow: number;
  toLane: number;
}

export interface ForkGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  lanes: number;
  rows: number;
}

// Keep the most recently updated branch on the root's leftmost lane so it reads as one straight line.
function layoutTree(items: GraphInput[]): ForkGraph {
  const byTag = new Map(items.map((item) => [item.tag, item]));
  const parentOf = (item: GraphInput): GraphInput | undefined => {
    const parent = item.parent && item.parent !== item.tag ? byTag.get(item.parent) : undefined;
    return parent;
  };
  const waiting = new Map<string, number>();
  for (const item of items) waiting.set(item.tag, 0);
  for (const item of items) {
    const parent = parentOf(item);
    if (parent) waiting.set(parent.tag, waiting.get(parent.tag)! + 1);
  }

  const newestFirst = (a: GraphInput, b: GraphInput) => b.importedAt.localeCompare(a.importedAt) || a.tag.localeCompare(b.tag);
  const remaining = new Set(items.map((item) => item.tag));
  const order: GraphInput[] = [];
  while (remaining.size > 0) {
    const left = [...remaining].map((tag) => byTag.get(tag)!).sort(newestFirst);
    // A parent cycle leaves no resume ready, so the newest one goes next.
    const next = left.find((item) => waiting.get(item.tag) === 0) ?? left[0];
    remaining.delete(next.tag);
    order.push(next);
    const parent = parentOf(next);
    if (parent) waiting.set(parent.tag, waiting.get(parent.tag)! - 1);
  }

  const rowOf = new Map(order.map((item, row) => [item.tag, row]));
  const children = order.map((): number[] => []);
  const parentRows = order.map((item, row) => {
    const parent = parentOf(item);
    const parentRow = parent && rowOf.get(parent.tag);
    if (parentRow === undefined || parentRow <= row) return undefined;
    children[parentRow].push(row);
    return parentRow;
  });

  const latest = order.map((item) => item.importedAt);
  const chainTop = order.map((_, row) => row);
  children.forEach((forks, row) => {
    forks.sort((a, b) => latest[b].localeCompare(latest[a]) || a - b);
    const first = forks[0];
    if (first === undefined) return;
    if (latest[first].localeCompare(latest[row]) > 0) latest[row] = latest[first];
    chainTop[row] = chainTop[first];
  });

  const nodes = new Array<GraphNode>(order.length);
  const laneIntervals: { top: number; bottom: number }[][] = [];
  const place = (row: number, lane: number) => {
    nodes[row] = { tag: order[row].tag, row, lane };
  };
  for (let row = order.length - 1; row >= 0; row--) {
    if (parentRows[row] === undefined) {
      place(row, 0);
      (laneIntervals[0] ??= []).push({ top: chainTop[row], bottom: row });
    }
    const [first, ...sideForks] = children[row];
    if (first === undefined) continue;
    place(first, nodes[row].lane);
    for (const fork of sideForks) {
      // Reserve the whole straight chain so a later fork cannot force a bend in it.
      const top = chainTop[fork];
      let lane = 0;
      while (laneIntervals[lane]?.some((interval) => interval.top <= row && interval.bottom >= top)) {
        lane++;
      }
      (laneIntervals[lane] ??= []).push({ top, bottom: row });
      place(fork, lane);
    }
  }

  const edges: GraphEdge[] = [];
  parentRows.forEach((parentRow, row) => {
    if (parentRow === undefined) return;
    const a = nodes[row];
    const b = nodes[parentRow];
    edges.push({ from: a.tag, to: b.tag, fromRow: a.row, fromLane: a.lane, toRow: b.row, toLane: b.lane });
  });

  return { nodes, edges, lanes: laneIntervals.length, rows: order.length };
}

// A resume has at most one parent, so the resumes form separate trees. Each tree is one block of rows
// with its own lanes, and the tree holding the newest resume comes first.
export function buildForkGraph(items: GraphInput[]): ForkGraph {
  const byTag = new Map(items.map((item) => [item.tag, item]));
  const group = new Map<string, string>(items.map((item) => [item.tag, item.tag]));
  const find = (tag: string): string => {
    while (group.get(tag) !== tag) tag = group.get(tag)!;
    return tag;
  };
  for (const item of items) {
    if (item.parent && item.parent !== item.tag && byTag.has(item.parent)) {
      group.set(find(item.tag), find(item.parent));
    }
  }
  const trees = new Map<string, GraphInput[]>();
  for (const item of items) trees.set(find(item.tag), [...(trees.get(find(item.tag)) ?? []), item]);
  const newest = (tree: GraphInput[]) => tree.map((i) => i.importedAt).sort().at(-1)!;
  const ordered = [...trees.values()].sort((a, b) => newest(b).localeCompare(newest(a)) || a[0].tag.localeCompare(b[0].tag));

  const result: ForkGraph = { nodes: [], edges: [], lanes: 0, rows: 0 };
  for (const tree of ordered) {
    const part = layoutTree(tree);
    const offset = result.rows;
    result.nodes.push(...part.nodes.map((n) => ({ ...n, row: n.row + offset })));
    result.edges.push(
      ...part.edges.map((e) => ({ ...e, fromRow: e.fromRow + offset, toRow: e.toRow + offset }))
    );
    result.lanes = Math.max(result.lanes, part.lanes);
    result.rows += part.rows;
  }
  return result;
}
