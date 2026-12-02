"use client";

import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { FinishedNotification, Notification } from "@/shared/types/notifications";

const ENDPOINT = "/api/notifications";

function isFinished(card: Notification): card is FinishedNotification {
  return card.kind === "scrape-finished" || card.kind === "descriptions-filled";
}

function LiveProgress({ label, percent }: { label: string; percent: number }) {
  return <span className="notification-progress">
    <span className="notification-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className="notification-progress-fill" style={{ transform: `scaleX(${percent / 100})` }} />
    </span>
    <span className="notification-progress-percent" aria-hidden="true">{percent}%</span>
  </span>;
}

function CardLabel({ card }: { card: Notification }) {
  switch (card.kind) {
    case "live-scrape":
      return <>
        <strong>Scrape running</strong>
        {card.sources.length > 0 && <span>{card.sources.join(", ")}</span>}
        <span>New jobs: {card.newJobs}</span>
        <LiveProgress label="Scrape progress" percent={card.percent} />
      </>;
    case "live-backfill":
      return <>
        <strong>Filling descriptions</strong>
        <span>Jobs left: {card.left}</span>
        <span>Next wait: {card.waitSeconds === null ? "Pending" : `${card.waitSeconds} s`}</span>
        <LiveProgress label="Description fill progress" percent={card.percent} />
      </>;
    case "scrape-finished":
      return card.status === "done" ? <strong>Scrape done</strong> : <>
        <strong>Scrape failed</strong>
        <span className="notification-error">{card.reason}</span>
      </>;
    case "descriptions-filled":
      return <strong>Descriptions filled: {card.count}</strong>;
  }
}

export function NotificationBell({ profile }: { profile: string | null }) {
  const router = useRouter();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const revision = useRef(0);
  const mutation = useRef(false);
  const [cards, setCards] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!profile) return;
    const controller = new AbortController();
    let loading = false;

    async function poll() {
      if (loading || mutation.current || (typeof document !== "undefined" && document.hidden)) return;
      loading = true;
      const requestedRevision = revision.current;
      try {
        const response = await fetch(ENDPOINT, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) return;
        const next: Notification[] = await response.json();
        if (!controller.signal.aborted && revision.current === requestedRevision) setCards(next);
      } catch {
        // A later poll can recover from a connection failure.
      } finally {
        loading = false;
      }
    }

    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [profile]);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  async function remove(id?: string): Promise<boolean> {
    if (!profile || mutation.current) return false;
    mutation.current = true;
    revision.current += 1;
    setBusy(true);
    setError(false);
    const query = new URLSearchParams({ profile });
    if (id !== undefined) query.set("id", id);
    try {
      const response = await fetch(`${ENDPOINT}?${query}`, { method: "DELETE" });
      if (!response.ok) throw new Error("Could not remove notifications");
      setCards((current) => current.filter((card) => id === undefined ? !isFinished(card) : card.id !== id));
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  async function openCard(card: Notification) {
    if (isFinished(card) && !(await remove(card.id))) return;
    setOpen(false);
    trigger.current?.focus();
    router.push("/scrape");
  }

  return (
    <div className="notification-bell" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="notification-trigger"
        aria-label={cards.length ? `Notifications (${cards.length})` : "Notifications"}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Bell size={18} aria-hidden="true" />
        {cards.length > 0 && <span className="notification-badge" aria-hidden="true">{cards.length}</span>}
      </button>
      {open && (
        <section ref={panel} tabIndex={-1} id={panelId} className="notification-panel" aria-label="Notifications">
          <div className="notification-header">
            <strong>Notifications</strong>
            <button type="button" className="btn btn-sm btn-secondary" disabled={busy || !cards.some(isFinished)} onClick={() => void remove()}>
              Clear
            </button>
          </div>
          {error && <p className="notification-error" role="alert">Could not remove notifications</p>}
          {cards.length === 0 ? <p className="notification-empty">No notifications</p> : (
            <ul className="notification-list">
              {cards.map((card) => (
                <li key={card.id}>
                  <button type="button" className="notification-card" disabled={busy} onClick={() => void openCard(card)}>
                    <CardLabel card={card} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
