"use client";

import { type CSSProperties, type ReactNode, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { formatPostedDate } from "@/shared/lib/date-format";

export type DocumentColumn<Item> = {
  id: string;
  label: string;
  width: string;
  kind?: "title" | "graph";
  mobileLabel?: boolean;
  cell?: (item: Item) => ReactNode;
  sortValue?: (item: Item) => string | number;
};

export function documentTagColumn<Item extends { tag: string }>({
  width = "minmax(0, 1fr)", cell,
}: Pick<DocumentColumn<Item>, "cell"> & { width?: string } = {}): DocumentColumn<Item> {
  return { id: "tag", label: "Tag", width, kind: "title", sortValue: (item) => item.tag, cell };
}

export function documentDateColumn<Item>({
  getDate,
}: {
  getDate: (item: Item) => string;
}): DocumentColumn<Item> {
  const currentYear = new Date().getFullYear();
  return {
    id: "imported",
    label: "Imported",
    width: "5rem",
    sortValue: (item) => getDate(item),
    cell: (item) => {
      const iso = getDate(item);
      return (
        <time className="document-library-meta" dateTime={iso}>
          {formatPostedDate(iso.slice(0, 10), currentYear)}
        </time>
      );
    },
  };
}

export function documentVersionColumn<Item extends { version?: number }>(): DocumentColumn<Item> {
  return {
    id: "version", label: "Version", width: "3rem", sortValue: (item) => item.version ?? 0,
    cell: (item) => <span className="document-library-meta">{item.version === undefined ? "" : `v${item.version}`}</span>,
  };
}

type Sort = { id: string; direction: "asc" | "desc" };

function nextSort(current: Sort | null, id: string): Sort | null {
  if (current?.id !== id) return { id, direction: "asc" };
  return current.direction === "asc" ? { id, direction: "desc" } : null;
}

function compare(a: string | number, b: string | number) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function DocumentTable<Item extends { tag: string }>({
  label, items, columns, selectedTag, onSelect, overlay, rowHeight = 34,
}: {
  label: string;
  items: Item[];
  columns: DocumentColumn<Item>[];
  selectedTag?: string;
  onSelect: (tag: string) => void;
  overlay?: (items: Item[]) => ReactNode;
  rowHeight?: number;
}) {
  const [sort, setSort] = useState<Sort | null>(null);
  const sortValue = columns.find((column) => column.id === sort?.id)?.sortValue;
  const rows = sort && sortValue
    ? [...items].sort((a, b) => compare(sortValue(a), sortValue(b)) * (sort.direction === "asc" ? 1 : -1))
    : items;
  const tracks = columns.map((column) => column.width);

  return (
    <div role="group" aria-label={label} className="document-table-container">
      <div className="document-table-mobile-sort">
        <select aria-label="Sort by" className="input input--sm"
          value={sort ? `${sort.id}:${sort.direction}` : ""}
          onChange={(event) => {
            const [id, direction] = event.target.value.split(":");
            setSort(direction === "asc" || direction === "desc" ? { id, direction } : null);
          }}>
          <option value="">Default order</option>
          {columns.filter((column) => column.sortValue).flatMap((column) => [
            <option key={`${column.id}:asc`} value={`${column.id}:asc`}>{column.label} ↑</option>,
            <option key={`${column.id}:desc`} value={`${column.id}:desc`}>{column.label} ↓</option>,
          ])}
        </select>
      </div>
      <div role="table" aria-label={label} className="document-table" style={{
        "--document-columns": tracks.join(" "),
        "--document-row-height": `${rowHeight}px`,
      } as CSSProperties}>
        <div role="row" className="document-table-head">
          {columns.map((column) => {
            const direction = sort?.id === column.id ? sort.direction : null;
            return (
              <div key={column.id} role="columnheader" aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}
                data-kind={column.kind}>
                {column.sortValue ? (
                  <button type="button" className="document-table-sort" aria-label={`Sort by ${column.label}`}
                    onClick={() => setSort((current) => nextSort(current, column.id))}>
                    {column.label}
                    {direction === "asc" && <ArrowUp size={12} aria-hidden="true" />}
                    {direction === "desc" && <ArrowDown size={12} aria-hidden="true" />}
                  </button>
                ) : column.label}
              </div>
            );
          })}
        </div>
        <div role="rowgroup" className="document-table-body">
          {overlay && <div className="document-table-overlay" aria-hidden="true">{overlay(rows)}</div>}
          {rows.map((item) => {
            const selected = selectedTag === item.tag;
            return (
              <div key={item.tag} role="row"
                className={selected ? "document-library-row document-library-row--selected" : "document-library-row"}
                onClick={(event) => {
                  if (event.target instanceof Element && !event.target.closest("button, a")) onSelect(item.tag);
                }}>
                {columns.map((column) => {
                  const content = column.cell?.(item);
                  return (
                    <div key={column.id} role="cell" data-kind={column.kind}
                      data-empty={column.kind !== "title" && content == null ? "true" : undefined} className="document-table-cell">
                      {column.kind === "title" ? (
                        <button type="button" className="document-library-tag document-table-title" aria-label={item.tag}
                          aria-current={selected ? "true" : undefined} onClick={() => onSelect(item.tag)}>
                          {content ?? item.tag}
                        </button>
                      ) : (
                        <>
                          {column.kind !== "graph" && column.mobileLabel !== false && <span className="document-table-mobile-label" aria-hidden="true">{column.label}</span>}
                          {content}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
