"use client";

import { type FormEvent, useState } from "react";

export function useDocumentCreate(create: () => Promise<string | null>, failedMessage: string, enabled = true) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || busy) return;
    setBusy(true);
    setError(null);
    try {
      setError(await create());
    } catch {
      setError(failedMessage);
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, clearError: () => setError(null), submit };
}
