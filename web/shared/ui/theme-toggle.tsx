"use client";

import { useEffect, useState, type ReactNode } from "react";
import { THEME_KEY, applyTheme, nextTheme, parseTheme, type Theme } from "@/shared/lib/theme";

const LABELS: Record<Theme, string> = { light: "Light", dark: "Dark", system: "System" };

const ICONS: Record<Theme, ReactNode> = {
  light: (
    <>
      <circle cx="9" cy="9" r="3.2" />
      <path d="M9 1.8v1.7M9 14.5v1.7M1.8 9h1.7M14.5 9h1.7M3.9 3.9l1.2 1.2M12.9 12.9l1.2 1.2M3.9 14.1l1.2-1.2M12.9 5.1l1.2-1.2" />
    </>
  ),
  dark: <path d="M14.8 10.6A6.2 6.2 0 0 1 7.4 3.2a6.2 6.2 0 1 0 7.4 7.4Z" />,
  system: (
    <>
      <rect x="2" y="3" width="14" height="9" rx="1.5" />
      <path d="M6.5 15.2h5M9 12v3.2" />
    </>
  ),
};

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is only readable after mount
    setTheme(parseTheme(localStorage.getItem(THEME_KEY)));
  }, []);

  function cycle() {
    const next = nextTheme(theme);
    setTheme(next);
    applyTheme(next, document.documentElement);
    localStorage.setItem(THEME_KEY, next);
  }

  return (
    <button type="button" className="theme-toggle" aria-label={LABELS[theme]} onClick={cycle}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-icon={theme === "light" ? "sun" : theme === "dark" ? "moon" : "monitor"}
      >
        {ICONS[theme]}
      </svg>
    </button>
  );
}
