export type Theme = "light" | "dark" | "system";

export const THEME_KEY = "theme";

const ORDER: Theme[] = ["light", "dark", "system"];

export function parseTheme(value: string | null | undefined): Theme {
  return value === "light" || value === "dark" ? value : "system";
}

export function nextTheme(theme: Theme): Theme {
  return ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
}

export function applyTheme(
  theme: Theme,
  root: Pick<Element, "setAttribute" | "removeAttribute">,
) {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

// Runs before first paint so a saved choice does not flash the other theme.
export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;
