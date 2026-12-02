export const PAGE_SIZE = 50;

export type PageItem = number | "start-gap" | "end-gap";

export function clampPage(requestedPage: number, pageCount: number): number {
  const safeCount = Math.max(1, pageCount);
  const safePage = Number.isFinite(requestedPage) ? requestedPage : 1;
  return Math.min(safeCount, Math.max(1, safePage));
}

export function pageRange(page: number, total: number, pageSize = PAGE_SIZE) {
  const safeTotal = Math.max(0, total);
  const pageCount = Math.max(1, Math.ceil(safeTotal / pageSize));
  const clamped = clampPage(page, pageCount);
  const start = (clamped - 1) * pageSize;
  return { page: clamped, pageCount, start, end: Math.min(start + pageSize, safeTotal) };
}

export function pageItems(page: number, pageCount: number): PageItem[] {
  const first = Math.max(2, Math.min(page - 1, pageCount - 2));
  const last = Math.min(pageCount - 1, Math.max(page + 1, 3));
  const items: PageItem[] = [1];
  if (first === 3) items.push(2);
  if (first > 3) items.push("start-gap");
  for (let number = first; number <= last; number++) items.push(number);
  if (last === pageCount - 2 && pageCount > 2) items.push(pageCount - 1);
  if (last < pageCount - 2) items.push("end-gap");
  if (pageCount > 1) items.push(pageCount);
  return items;
}
