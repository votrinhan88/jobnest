"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function useDocumentCollection<Item>({
  endpoint, decode, onLoaded,
}: {
  endpoint: string;
  decode: (body: unknown) => Item[];
  onLoaded?: (items: Item[]) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [noProfile, setNoProfile] = useState(false);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch(endpoint, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 400) {
        setNoProfile(true);
        return;
      }
      if (!response.ok) throw new Error();
      const next = decode(await response.json());
      if (controller.signal.aborted) return;
      onLoaded?.(next);
      setItems(next);
      setNoProfile(false);
      setFailed(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [decode, endpoint, onLoaded]);

  useEffect(() => {
    let disposed = false;
    queueMicrotask(() => { if (!disposed) void load(); });
    return () => {
      disposed = true;
      request.current?.abort();
    };
  }, [load]);

  return { items, setItems, failed, noProfile, load };
}
