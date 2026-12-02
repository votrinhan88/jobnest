"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FlowGraph } from "@/features/statistics/lib/sankey";
import { StatusIcon } from "@/shared/ui/status-icon";
import {
  CHART_WIDTH,
  MIN_CHART_WIDTH,
  bandPath,
  layoutSankey,
  tagHeightFor,
  tagWidth,
  type LayoutLink,
} from "@/features/statistics/lib/sankey-layout";

const LABEL_HEIGHT = 18;
const CHAR_WIDTH = 7;
const PENDING_OFFSET = 7;

function labelWidth(text: string): number {
  return text.length * CHAR_WIDTH + 12;
}

function stageClass(id: string): string {
  return id || "scrape";
}

const SKIP_T = 0.85;
const NEAR_T = 0.5;

function curvePoint(link: LayoutLink, t: number): { x: number; y: number } {
  const mid = (link.source.x1 + link.target.x0) / 2;
  const mt = 1 - t;
  const x =
    mt * mt * mt * link.source.x1 +
    3 * mt * mt * t * mid +
    3 * mt * t * t * mid +
    t * t * t * link.target.x0;
  const y = link.y0 + (3 * t * t - 2 * t * t * t) * (link.y1 - link.y0);
  return { x, y };
}

function countPositions(links: LayoutLink[]): { link: LayoutLink; x: number; y: number }[] {
  const placed: { link: LayoutLink; x: number; y: number }[] = [];
  const candidates = links.map((link) => {
    const t = link.target.column - link.source.column > 1 ? SKIP_T : NEAR_T;
    return { link, ...curvePoint(link, t) };
  });
  candidates.sort((a, b) => a.x - b.x || a.y - b.y);
  for (const candidate of candidates) {
    const width = labelWidth(String(candidate.link.value));
    let y = candidate.y;
    const clashes = () =>
      placed.some((other) => {
        const otherWidth = labelWidth(String(other.link.value));
        return (
          Math.abs(other.x - candidate.x) < (width + otherWidth) / 2 &&
          Math.abs(other.y - y) < LABEL_HEIGHT
        );
      });
    while (clashes()) y += LABEL_HEIGHT;
    placed.push({ link: candidate.link, x: candidate.x, y });
  }
  return placed;
}

function jobs(count: number): string {
  return `${count} ${count === 1 ? "job" : "jobs"}`;
}

function useFrameWidth() {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(CHART_WIDTH);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const apply = (measured: number) => {
      if (measured > 0) setWidth(Math.max(MIN_CHART_WIDTH, Math.floor(measured)));
    };
    apply(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) apply(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { frame, width };
}

export function SankeyChart({ graph }: { graph: FlowGraph }) {
  const { frame, width } = useFrameWidth();
  const height = Math.round((width * 3) / 4);
  const layout = useMemo(() => layoutSankey(graph, { width, height }), [graph, width, height]);
  const tagHeight = tagHeightFor(width);

  if (layout.nodes.length === 0) {
    return (
      <div ref={frame} className="sankey-frame">
        <p className="empty-state">No status changes recorded yet.</p>
      </div>
    );
  }

  return (
    <div ref={frame} className="sankey-frame" role="region" aria-label="Application flow">
      <svg
        className="sankey"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Application flow between stages"
      >
        <title>Application flow between stages</title>
        <g>
          {layout.links.map((link) => {
            const name = `${link.source.label} to ${link.target.label}: ${link.value}`;
            return (
              <path
                key={`${link.source.id}>${link.target.id}`}
                data-sankey-link
                className={`sankey-link sankey-link--${stageClass(link.target.id)}`}
                d={bandPath(link)}
                tabIndex={0}
                aria-label={name}
              >
                <title>{name}</title>
              </path>
            );
          })}
        </g>
        <g>
          {layout.nodes.map((node) => {
            const width = tagWidth(node.label);
            const tagX = node.labelAnchor === "middle" ? node.labelX - width / 2 : node.labelX;
            const tagY = node.labelY - tagHeight / 2;
            return (
              <g key={node.id} data-sankey-node>
                <rect
                  className={`sankey-node sankey-node--${stageClass(node.id)}`}
                  x={node.x0}
                  y={node.y0}
                  width={node.x1 - node.x0}
                  height={Math.max(1, node.y1 - node.y0)}
                  rx={2}
                />
                {node.id === "" ? (
                  <text
                    className="sankey-label"
                    x={node.x0 - 6}
                    y={(node.y0 + node.y1) / 2}
                    textAnchor="end"
                    dominantBaseline="middle"
                  >
                    {node.value}
                  </text>
                ) : null}
                {node.pending > 0 ? (
                  <text
                    data-sankey-pending
                    className="sankey-pending"
                    x={(node.x0 + node.x1) / 2}
                    y={node.y1 + PENDING_OFFSET}
                    textAnchor="middle"
                    dominantBaseline="central"
                  >
                    {`${node.pending} open`}
                  </text>
                ) : null}
                <foreignObject
                  x={tagX}
                  y={tagY}
                  width={width}
                  height={tagHeight}
                  style={{ pointerEvents: "none" }}
                  data-sankey-tag
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: node.labelAnchor === "middle" ? "center" : "flex-start",
                      height: "100%",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <span
                      className={`status-chip status-chip--${node.id || "none"} status-chip--with-icon`}
                    >
                      <StatusIcon status={node.id} />
                      {node.label}
                    </span>
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </g>
        <g>
          {countPositions(layout.links).map(({ link, x, y }) => {
            const width = labelWidth(String(link.value));
            return (
              <g key={`count-${link.source.id}>${link.target.id}`} data-sankey-count>
                <rect
                  className="sankey-count-bg"
                  x={x - width / 2}
                  y={y - LABEL_HEIGHT / 2}
                  width={width}
                  height={LABEL_HEIGHT}
                  rx={LABEL_HEIGHT / 2}
                />
                <text
                  className="sankey-count"
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {link.value}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      <ul className="sr-only" aria-label="Flow counts">
        {layout.links.map((link) => (
          <li key={`${link.source.id}>${link.target.id}`}>
            {`${link.source.label} to ${link.target.label}: ${jobs(link.value)}`}
          </li>
        ))}
        {layout.nodes
          .filter((node) => node.pending > 0)
          .map((node) => (
            <li key={`pending-${node.id}`}>{`${node.label} open: ${jobs(node.pending)}`}</li>
          ))}
      </ul>
    </div>
  );
}
