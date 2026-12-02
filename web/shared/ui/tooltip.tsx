"use client";

import { cloneElement, useId, useRef, useState, type ReactElement, type KeyboardEvent, type MouseEvent, type FocusEvent } from "react";
import { FloatingLayer } from "@/shared/ui/floating-layer";

type TriggerProps = {
  onMouseEnter?: (e: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  "aria-describedby"?: string;
};

export function Tooltip({ label, children }: { label: string; children: ReactElement<TriggerProps> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const layer = useRef<HTMLSpanElement>(null);
  const child = children.props;

  const trigger = cloneElement(children, {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      child.onMouseEnter?.(e);
      setOpen(true);
    },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => {
      child.onMouseLeave?.(e);
      setOpen(false);
    },
    onFocus: (e: FocusEvent<HTMLElement>) => {
      child.onFocus?.(e);
      setOpen(true);
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      child.onBlur?.(e);
      setOpen(false);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      child.onKeyDown?.(e);
      if (e.key === "Escape") setOpen(false);
    },
    "aria-describedby": open ? id : child["aria-describedby"],
  });

  return (
    <span className="tooltip" ref={anchor}>
      {trigger}
      {open && (
        <FloatingLayer anchor={anchor} layer={layer} above>
          <span ref={layer} role="tooltip" id={id} className="tooltip-bubble">
            {label}
          </span>
        </FloatingLayer>
      )}
    </span>
  );
}
