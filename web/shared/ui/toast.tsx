"use client";

import Link from "next/link";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

export type ToastAction =
  | { label: string; onAction: () => void; href?: undefined }
  | { label: string; href: string; onAction?: undefined };

export type ToastOptions = (
  | { message: ReactNode; lines?: ReactNode[] }
  | { message?: ReactNode; lines: ReactNode[] }
) & {
  kind?: "success" | "error";
  action?: ToastAction;
};

type ToastState = ToastOptions & {
  id: number;
};

const TOAST_MS = 8000;
const MAX_TOASTS = 3;

const ToastContext = createContext<(toast: ToastOptions) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (options: ToastOptions) => {
      const id = nextId.current++;
      timers.current.set(id, setTimeout(() => dismiss(id), TOAST_MS));
      setToasts((list) => {
        const next = [...list, { ...options, id }];
        const dropped = next.splice(0, Math.max(0, next.length - MAX_TOASTS));
        for (const t of dropped) {
          const timer = timers.current.get(t.id);
          if (timer) clearTimeout(timer);
          timers.current.delete(t.id);
        }
        return next;
      });
    },
    [dismiss]
  );

  useEffect(() => {
    const active = timers.current;
    return () => {
      active.forEach((timer) => clearTimeout(timer));
      active.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="app-toast-region" aria-live="polite" role="status">
        {toasts.map((toast) => (
          <div key={toast.id} className={`app-toast app-toast--${toast.kind ?? "success"}`}>
            {toast.lines && toast.lines.length > 0 ? (
              <div
                className="app-toast-lines"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a")) dismiss(toast.id);
                }}
              >
                {toast.message !== undefined && <span className="app-toast-line">{toast.message}</span>}
                {toast.lines.map((line, index) => (
                  <span key={index} className="app-toast-line">
                    {line}
                  </span>
                ))}
              </div>
            ) : (
              <span className="app-toast-message">{toast.message}</span>
            )}
            {toast.action &&
              (toast.action.href !== undefined ? (
                <Link href={toast.action.href} className="app-toast-action" onClick={() => dismiss(toast.id)}>
                  {toast.action.label}
                </Link>
              ) : (
                <button
                  type="button"
                  className="app-toast-action"
                  onClick={() => {
                    const action = toast.action!;
                    dismiss(toast.id);
                    action.onAction?.();
                  }}
                >
                  {toast.action.label}
                </button>
              ))}
            <button type="button" className="app-toast-close" aria-label="Close message" onClick={() => dismiss(toast.id)}>
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
