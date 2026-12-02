"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { JobStatus } from "@/shared/types/csv";
import { STATUSES, statusLabel } from "@/shared/lib/status";
import { StatusIcon } from "@/shared/ui/status-icon";

import { FloatingLayer } from "@/shared/ui/floating-layer";

interface StatusMenuProps {
  current: JobStatus;
  jobTitle: string;
  disabled?: boolean;
  onSelect: (status: JobStatus) => void;
}

const CHOICES: { status: JobStatus; label: string }[] = [
  ...STATUSES.filter((s) => s !== "").map((s) => ({ status: s, label: statusLabel(s) })),
  { status: "", label: "Back to untriaged" },
];

export function StatusMenu({ current, jobTitle, disabled, onSelect }: StatusMenuProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const menuId = useId();

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    const items = menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]");
    const checked = menuRef.current?.querySelector<HTMLElement>("[aria-checked=true]");
    (checked ?? items?.[0])?.focus();

    function onPointer(e: PointerEvent) {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      close(false);
    }
    function onViewportChange(e: Event) {
      if (e.type === "scroll" && menuRef.current?.contains(e.target as Node)) return;
      close(false);
    }
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open]);

  function onMenuKeyDown(e: React.KeyboardEvent) {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(true);
    }
  }

  function choose(status: JobStatus) {
    close(true);
    if (status !== current) onSelect(status);
  }

  return (
    <div className="status-menu">
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-sm btn-secondary status-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Status of ${jobTitle}`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
          <circle cx="3" cy="8" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="13" cy="8" r="1.5" />
        </svg>
      </button>
      {open && <FloatingLayer anchor={buttonRef} layer={menuRef}>
        <ul
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`Move ${jobTitle} to`}
          className="status-menu-list"
          onKeyDown={onMenuKeyDown}
        >
          {CHOICES.map(({ status, label }) => {
            const checked = status === current;
            return (
              <li key={label} role="none" className={status === "" ? "status-menu-sep" : undefined}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  tabIndex={-1}
                  className="status-menu-item"
                  onClick={() => choose(status)}
                >
                  <StatusIcon status={status} size={14} className={`status-icon status-icon--${status || "none"}`} />
                  <span className="status-menu-label">{label}</span>
                  {checked && <span className="status-menu-current">Current</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </FloatingLayer>}
    </div>
  );
}
