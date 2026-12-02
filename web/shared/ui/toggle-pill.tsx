import type { ButtonHTMLAttributes, ReactNode } from "react";

type TogglePillProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-pressed" | "aria-selected"> & (
  | { pressed: boolean; selected?: never }
  | { pressed?: never; selected: boolean }
) & {
  children: ReactNode;
  variant?: "pill" | "segment";
};

export function TogglePill({ pressed, selected, children, role, variant = "pill", className = "", ...props }: TogglePillProps) {
  const classes = ["toggle-pill", variant === "segment" && "toggle-pill--segment", className]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      {...props}
      type="button"
      role={role ?? (selected === undefined ? "button" : "tab")}
      className={classes}
      aria-pressed={pressed}
      aria-selected={selected}
    >
      {children}
    </button>
  );
}
