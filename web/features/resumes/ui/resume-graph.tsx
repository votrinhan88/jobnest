"use client";

import { OutdatedDot } from "@/features/resumes/ui/outdated-dot";
import { useMemo } from "react";
import { formatPostedDate } from "@/shared/lib/date-format";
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
  const currentYear = new Date().getFullYear();
  const graph = useMemo(() => buildForkGraph(items), [items]);
  const byTag = new Map(items.map((item) => [item.tag, item]));
  const gaps = Math.max(graph.lanes - 1, 0);
  const laneWidth = gaps > 0 ? Math.min(LANE_WIDTH, (MAX_GRAPH_WIDTH - GUTTER * 2) / gaps) : LANE_WIDTH;
  const graphWidth = Math.max(MIN_GRAPH_WIDTH, GUTTER * 2 + gaps * laneWidth);
  const x = (lane: number) => GUTTER + lane * laneWidth;
  const y = (row: number) => row * ROW_HEIGHT + ROW_HEIGHT / 2;

  return (
    <div
      className="resume-graph"
      role="group"
      aria-label="Resume forks"
      style={{ "--graph-width": `${graphWidth}px`, "--row-height": `${ROW_HEIGHT}px` } as React.CSSProperties}
    >
      <div className="resume-graph-head" aria-hidden="true">
        <span>Graph</span>
        <span>Resume</span>
        <span>Imported</span>
        <span>Version</span>
      </div>
      <div className="resume-graph-body">
        <svg
          className="resume-graph-lanes"
          width={graphWidth}
          height={graph.rows * ROW_HEIGHT}
          aria-hidden="true"
        >
          {graph.edges.map((edge) => {
            const x0 = x(edge.fromLane);
            const y0 = y(edge.fromRow);
            const x1 = x(edge.toLane);
            const y1 = y(edge.toRow);
            const d =
              x0 === x1
                ? `M${x0},${y0} L${x1},${y1}`
                : `M${x0},${y0} L${x0},${y1 - ROW_HEIGHT * 0.6} C${x0},${y1 - ROW_HEIGHT * 0.1} ${x1},${y1 - ROW_HEIGHT * 0.5} ${x1},${y1}`;
            return (
              <path
                key={`${edge.from}>${edge.to}`}
                data-graph-edge
                className="resume-graph-edge"
                stroke={colour(edge.fromLane)}
                d={d}
              />
            );
          })}
          {graph.nodes.map((node) => (
            <circle
              key={node.tag}
              data-graph-dot
              className={`resume-graph-dot${node.tag === selectedTag ? " resume-graph-dot--selected" : ""}`}
              cx={x(node.lane)}
              cy={y(node.row)}
              r={node.tag === selectedTag ? DOT + 1.5 : DOT}
              fill={colour(node.lane)}
            />
          ))}
        </svg>
        {graph.nodes.map((node) => {
          const item = byTag.get(node.tag)!;
          const selected = node.tag === selectedTag;
          return (
            <button
              key={node.tag}
              type="button"
              aria-label={node.tag}
              aria-current={selected ? "true" : undefined}
              className={`resume-graph-row${selected ? " resume-graph-row--selected" : ""}`}
              onClick={() => onSelect(node.tag)}
            >
              <span />
              <span className="resume-graph-tag">
                {node.tag}
                {outdated?.has(node.tag) && <OutdatedDot labelled={false} />}
              </span>
              <time className="resume-graph-meta" dateTime={item.importedAt}>
                {formatPostedDate(item.importedAt.slice(0, 10), currentYear)}
              </time>
              <span className="resume-graph-meta">{item.version === undefined ? "" : `v${item.version}`}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
