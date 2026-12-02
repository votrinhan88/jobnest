"use client";

import { useMemo, useState } from "react";

export function useDocumentFilter<Item>(items: Item[] | null, fields: (item: Item) => readonly (string | undefined)[]) {
  const [query, setQuery] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("q") ?? ""
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? items?.filter((item) => fields(item).some((value) => value?.toLowerCase().includes(needle))) ?? [] : items ?? [];
  }, [fields, items, query]);

  function changeQuery(value: string) {
    setQuery(value);
    const url = new URL(window.location.href);
    if (value.trim()) url.searchParams.set("q", value);
    else url.searchParams.delete("q");
    window.history.replaceState(null, "", url);
  }

  return { query, filtered, changeQuery };
}
