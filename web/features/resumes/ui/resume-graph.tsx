"use client";

import { useMemo } from "react";
import {
  DocumentTable, documentDateColumn, documentTagColumn, documentVersionColumn,
  type DocumentColumn,
} from "@/shared/ui/document-table";
import { OutdatedDot } from "@/features/resumes/ui/outdated-dot";
import { buildForkGraph, type GraphInput } from "@/features/resumes/lib/graph";

const ROW_HEIGHT = 34;
const LANE_WIDTH = 15;
const MAX_GRAPH_WIDTH = 120;
const GUTTER = 12;
const MIN_GRAPH_WIDTH = 56;
const DOT = 4.5;
const LANE_COLOURS = [
  "var(--resume-lane-0)",
  "var(--resume-lane-1)",
  "var(--resume-lane-2)",
  "var(--resume-lane-3)",
  "var(--resume-lane-4)",
  "var(--resume-lane-5)",
];

const colour = (lane: number) => LANE_COLOURS[lane % LANE_COLOURS.length];

export function useResumeTableConfig<Item extends GraphInput>({
  items,
  selectedTag,
  outdated,
}: {
  items: Item[];
  selectedTag: string | undefined;
  outdated?: Set<string>;
}) {
  const graph = useMemo(() => buildForkGraph(items), [items]);
  const gaps = Math.max(graph.lanes - 1, 0);
  const laneWidth = gaps > 0 ? Math.min(LANE_WIDTH, (MAX_GRAPH_WIDTH - GUTTER * 2) / gaps) : LANE_WIDTH;
  const graphWidth = Math.max(MIN_GRAPH_WIDTH, GUTTER * 2 + gaps * laneWidth);
  const x = (lane: number) => GUTTER + lane * laneWidth;
  const y = (row: number) => row * ROW_HEIGHT + ROW_HEIGHT / 2;

  const columns: DocumentColumn<Item>[] = [
    { id: "graph", label: "Graph", width: `${graphWidth}px`, kind: "graph" },
    documentTagColumn({
      cell: (item) => <>{item.tag}{outdated?.has(item.tag) && <OutdatedDot labelled={false} />}</>,
    }),
    documentDateColumn({ getDate: (item) => item.importedAt }),
    documentVersionColumn(),
  ];

  function orderedItems(source: Item[]) {
    const byTag = new Map(source.map((item) => [item.tag, item]));
    return graph.nodes.map((node) => byTag.get(node.tag)).filter((item): item is Item => item !== undefined);
  }

  function overlay(rows: Item[]) {
    const rowByTag = new Map(rows.map((item, index) => [item.tag, index]));
    return (
      <svg className="resume-graph-lanes" width={graphWidth} height={rows.length * ROW_HEIGHT}>
        {graph.edges.map((edge) => {
          const x0 = x(edge.fromLane);
          const x1 = x(edge.toLane);
          const y0 = y(rowByTag.get(edge.from)!);
          const y1 = y(rowByTag.get(edge.to)!);
          const exit = Math.sign(y1 - y0) * ROW_HEIGHT;
          const d = x0 === x1
            ? `M${x0},${y0} L${x1},${y1}`
            : `M${x0},${y0} L${x0},${y1 - exit * 0.6} C${x0},${y1 - exit * 0.1} ${x1},${y1 - exit * 0.5} ${x1},${y1}`;
          return <path key={`${edge.from}>${edge.to}`} data-graph-edge className="resume-graph-edge" stroke={colour(edge.fromLane)} d={d} />;
        })}
        {graph.nodes.map((node) => (
          <circle key={node.tag} data-graph-dot
            className={`resume-graph-dot${node.tag === selectedTag ? " resume-graph-dot--selected" : ""}`}
            cx={x(node.lane)} cy={y(rowByTag.get(node.tag)!)}
            r={node.tag === selectedTag ? DOT + 1.5 : DOT} fill={colour(node.lane)} />
        ))}
      </svg>
    );
  }

  return { columns, orderedItems, overlay, rowHeight: ROW_HEIGHT };
}

export function ResumeGraph({
  items,
  selectedTag,
  onSelect,
  outdated,
}: {
  outdated?: Set<string>;
  items: GraphInput[];
  selectedTag: string | undefined;
  onSelect: (tag: string) => void;
}) {
  const { columns, orderedItems, overlay, rowHeight } = useResumeTableConfig({ items, selectedTag, outdated });
  return (
    <DocumentTable
      label="Resume forks"
      items={orderedItems(items)}
      columns={columns}
      selectedTag={selectedTag}
      onSelect={onSelect}
      overlay={overlay}
      rowHeight={rowHeight}
    />
  );
}
