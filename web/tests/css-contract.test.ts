import { describe, expect, it } from "vitest";
import { STATUSES } from "@/shared/lib/status";
import { allCss, rule, styleFile, webSource } from "./css";

type Props = Record<string, string>;

const tokenCss = styleFile("tokens.css");
const baseCss = styleFile("base.css");
const documentCss = webSource("shared/ui/document-workspace.css");
const reviewCss = styleFile("review.css");
const mobileCss = styleFile("mobile.css");
const root = rule(tokenCss, ":root");
const statuses = STATUSES.filter(Boolean);

const themes = [
  { name: "light", theme: "light", tokens: root },
  { name: "explicit dark", theme: "dark", tokens: { ...root, ...rule(tokenCss, ':root[data-theme="dark"]') } },
  {
    name: "system dark",
    theme: "dark",
    tokens: { ...root, ...rule(tokenCss.replace(/^  :root/gm, ":root"), ':root:not([data-theme="light"])') },
  },
] as const;

function resolveColor(value: string, tokens: Record<string, string>, theme: "light" | "dark"): string {
  expect(value, `${theme} color token`).toBeDefined();
  const alias = /^var\((--[\w-]+)\)$/.exec(value);
  if (alias) return resolveColor(tokens[alias[1]], tokens, theme);
  const pair = /^light-dark\((#[\da-f]{6}), (#[\da-f]{6})\)$/i.exec(value);
  return (pair ? pair[theme === "light" ? 1 : 2] : value).toLowerCase();
}

function rgb(hex: string): number[] {
  expect(hex).toMatch(/^#[\da-f]{6}$/i);
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
}

function luminance(channels: number[]): number {
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: number[], second: number[]): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function pxValue(value: string | undefined): number {
  expect(value).toBeDefined();
  const rem = /^([\d.]+)rem$/.exec(value!);
  if (rem) return parseFloat(rem[1]) * 16;
  const px = /^([\d.]+)px$/.exec(value!);
  if (px) return parseFloat(px[1]);
  throw new Error(`Unsupported length: ${value}`);
}

function mixPercent(value: string | undefined): number {
  const match = /color-mix\(in srgb,\s*var\(--app-accent\)\s+(\d+)%,\s*var\(--app-panel\)\)/.exec(value ?? "");
  expect(match, `expected accent/panel color-mix, got ${value}`).not.toBeNull();
  return Number(match![1]);
}

function mergedRule(source: string, selector: string): Props {
  const needle = `\n${selector} {`;
  const merged: Props = {};
  let from = 0;
  while (true) {
    const start = source.indexOf(needle, from);
    if (start === -1) break;
    Object.assign(merged, rule(source.slice(start), selector));
    from = start + needle.length;
  }
  expect(Object.keys(merged).length, `rule ${selector}`).toBeGreaterThan(0);
  return merged;
}

function reducedMotionBlocks(): string[] {
  return [...allCss.matchAll(/@media \(prefers-reduced-motion: reduce\)/g)].map(({ index = 0 }) => {
    let depth = 0;
    for (let i = allCss.indexOf("{", index); i < allCss.length; i++) {
      if (allCss[i] === "{") depth++;
      if (allCss[i] === "}" && --depth === 0) return allCss.slice(index, i + 1);
    }
    throw new Error("unterminated reduced-motion query");
  });
}

function reducedMotionRule(selector: string): Props {
  const block = reducedMotionBlocks().find((b) => b.includes(selector));
  expect(block, `reduced-motion block for ${selector}`).toBeDefined();
  return rule(block!.replace(/\n {2}/g, "\n"), selector);
}

const ELLIPSIS: Props = { overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" };

describe("status palette", () => {
  it.each(themes)("has distinct, readable colors in $name", ({ theme, tokens }) => {
    expect(tokens["color-scheme"]).toBe(theme);
    const color = (name: string) => resolveColor(tokens[name], tokens, theme);
    const panel = rgb(color("--app-panel"));
    const surface = rgb(color("--app-surface"));
    const solids = statuses.map((status) => {
      const solidHex = color(`--status-${status}`);
      const solid = rgb(solidHex);
      const label = rgb(color(`--status-${status}-text`));
      const chip = panel.map((channel, i) => channel * 0.9 + solid[i] * 0.1);
      expect(contrast(label, chip), `${status} chip text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(solid, panel), `${status} on panel`).toBeGreaterThanOrEqual(3);
      expect(contrast(solid, surface), `${status} on surface`).toBeGreaterThanOrEqual(3);
      return solidHex;
    });
    expect(tokens["--status-skipped"]).toBe("var(--app-ink-muted)");
    expect(new Set(solids).size).toBe(statuses.length);
  });

  it.each(statuses)("uses shared tokens for %s", (status) => {
    const solid = `var(--status-${status})`;
    const label = `var(--status-${status}-text)`;
    const mix = (percent: number) => `color-mix(in srgb, ${solid} ${percent}%, transparent)`;
    expect(rule(allCss, `.status-chip--${status}`)).toMatchObject({
      background: mix(10),
      color: label,
      "border-color": mix(25),
    });
    expect(rule(allCss, `.status-icon--${status}`).color).toBe(solid);
    expect(rule(allCss, `.status-dot--${status}`).background).toBe(solid);
    expect(rule(allCss, `.gantt-bar--${status}`)).toMatchObject({
      background: mix(10),
      color: label,
      "border-color": mix(25),
    });
    expect(rule(allCss, `.sankey-node--${status}`).fill).toBe(solid);
    expect(rule(allCss, `.sankey-link--${status}`).fill).toBe(solid);
    if (status === "applied" || status === "skipped") {
      expect(rule(allCss, `.stat-card--${status} .stat-value`).color).toBe(solid);
    }
    const rules = allCss.match(
      new RegExp(
        `\\.(?:status-(?:chip|icon|dot)|gantt-bar|stat-card|sankey-(?:node|link))--${status}\\b[^{}]*\\{[^}]*\\}`,
        "g"
      )
    );
    expect(rules?.join("\n")).not.toMatch(/#[\da-f]{3,8}\b/i);
  });
});

describe("statistics", () => {
  it("keeps labels and counts at 4.5:1 contrast on the fully tinted bar in both themes", () => {
    const channels = (hex: string) => hex.slice(1).match(/../g)!.map((c) => parseInt(c, 16) / 255);
    const fill = rule(allCss, ".top-bar").background;
    const mix = /^color-mix\(in srgb, var\((--app-ink(?:-muted)?)\) (\d+)%, transparent\)$/.exec(fill);
    expect(mix).not.toBeNull();
    const [, tintToken, percent] = mix!;
    const alpha = Number(percent) / 100;
    const panelToken = rule(allCss, ".flow-card,\n.top-card").background.slice(4, -1);
    const values = (name: string) =>
      [...allCss.matchAll(new RegExp(`^\\s*${name}: (#[0-9a-f]{6});`, "gmi"))].map((match) => channels(match[1]));
    for (const selector of [".top-name", ".top-count"]) {
      const token = rule(allCss, selector).color.slice(4, -1);
      const panels = values(panelToken);
      expect(panels.length).toBeGreaterThanOrEqual(2);
      panels.forEach((panel, i) => {
        const bar = panel.map((value, channel) => value * (1 - alpha) + values(tintToken)[i][channel] * alpha);
        expect(contrast(bar, values(token)[i])).toBeGreaterThanOrEqual(4.5);
      });
    }
  });

  it("stays centered, capped in width, and full width on narrow screens", () => {
    expect(rule(allCss, ".page-content--statistics")["max-width"]).toBe("1320px");
    expect(rule(allCss, ".page-content").margin).toBe("0 auto");
    expect(allCss).toMatch(/\.page-content--statistics\s*\{\s*width: 100%;/);
  });
});

describe("sankey", () => {
  const stages = ["shortlisted", "applied", "interview", "offer", "accepted", "rejected", "skipped"];

  it("uses theme variables only, never a literal colour", () => {
    const block = allCss.slice(allCss.indexOf("/* ── Sankey"), allCss.indexOf("/* ── Job card"));
    expect(block.length).toBeGreaterThan(100);
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("paints each band and node with the colour its status chip is built from", () => {
    for (const stage of stages) {
      const link = rule(allCss, `.sankey-link--${stage}`).fill;
      expect(link, stage).toBe(rule(allCss, `.sankey-node--${stage}`).fill);
      expect(link, stage).toMatch(/^var\(--/);
    }
    for (const stage of stages.filter((s) => s !== "skipped")) {
      expect(rule(allCss, `.status-chip--${stage}`).background, stage).toContain(
        rule(allCss, `.sankey-node--${stage}`).fill
      );
    }
  });

  it("tells Offer and Skipped apart", () => {
    expect(rule(allCss, ".sankey-node--offer").fill).not.toBe(rule(allCss, ".sankey-node--skipped").fill);
  });

  it("fills its container at any width, with no minimum width and no horizontal scroll", () => {
    const frame = rule(allCss, ".sankey-frame");
    expect(frame.width).toBe("100%");
    expect(frame["min-width"]).toBe("0");
    expect(frame["overflow-x"]).toBeUndefined();
    expect(rule(allCss, ".sankey")["min-width"]).toBeUndefined();
    expect(rule(allCss, ".sankey").width).toBeUndefined();
  });
});

describe("resume graph and palette", () => {
  const laneIndices = [0, 1, 2, 3, 4, 5] as const;

  it.each(themes)("keeps every lane distinct and >= 3:1 against panel and surface in $name", ({ theme, tokens }) => {
    const color = (name: string) => resolveColor(tokens[name], tokens, theme);
    const panel = rgb(color("--app-panel"));
    const surface = rgb(color("--app-surface"));
    const hexes = laneIndices.map((i) => {
      const hex = color(`--resume-lane-${i}`);
      const lane = rgb(hex);
      expect(contrast(lane, panel), `lane ${i} on panel (${theme})`).toBeGreaterThanOrEqual(3);
      expect(contrast(lane, surface), `lane ${i} on surface (${theme})`).toBeGreaterThanOrEqual(3);
      return hex;
    });
    expect(new Set(hexes).size).toBe(laneIndices.length);
  });

  it.each(["light", "dark"] as const)("keeps lane colors moderately saturated in %s", (theme) => {
    for (const i of laneIndices) {
      const lane = rgb(resolveColor(root[`--resume-lane-${i}`], root, theme));
      const spread = Math.round((Math.max(...lane) - Math.min(...lane)) * 255);
      expect(spread, `lane ${i}`).toBeGreaterThanOrEqual(70);
      expect(spread, `lane ${i}`).toBeLessThanOrEqual(160);
    }
  });

  it("references lane custom properties instead of hardcoded hex values in the graph component", () => {
    const source = webSource("features/resumes/ui/resume-graph.tsx");
    for (const i of laneIndices) expect(source).toContain(`var(--resume-lane-${i})`);
    expect(source).not.toMatch(/#[\da-f]{6}\b/i);
  });

  it("reserves a transparent left border so selection does not shift content", () => {
    const row = mergedRule(allCss, ".document-library-row");
    expect(row["box-sizing"]).toBe("border-box");
    expect(row["border-left"]).toBe("3px solid transparent");
  });

  it("tints the selected row stronger than hover", () => {
    const hover = rule(allCss, ".document-library-row:hover");
    const selected = rule(allCss, ".document-library-row--selected");
    const selectedHover = rule(allCss, ".document-library-row--selected:hover");
    expect(selected["border-left-color"]).toBe("var(--app-accent)");
    expect(mixPercent(selected.background)).toBeGreaterThan(mixPercent(hover.background));
    expect(mixPercent(selectedHover.background)).toBeGreaterThanOrEqual(mixPercent(selected.background));
  });

  it("keeps the gap above Recently deleted between 20px and 24px", () => {
    const main = rule(allCss, ".resume-main,\n.resume-preview");
    const total = pxValue(main.gap) + pxValue(rule(allCss, ".resume-trash")["margin-top"]);
    expect(total).toBeGreaterThanOrEqual(20);
    expect(total).toBeLessThanOrEqual(24);
  });

  it("keeps resume scrollbars on the global thin style", () => {
    expect(rule(baseCss, "*")["scrollbar-width"]).toBe("thin");
    expect(rule(baseCss, "*::-webkit-scrollbar")).toMatchObject({ width: "6px", height: "6px" });
    expect(rule(documentCss, ".resume-sheet-frame")["scrollbar-width"]).toBe("thin");
    expect(documentCss).not.toMatch(/scrollbar-width:\s*auto/);
    expect(documentCss).not.toMatch(/::-webkit-scrollbar/);
  });

  it("keeps the white document on the themed sheet background", () => {
    expect(rule(documentCss, ".resume-page").background).toBe("#fff");
    expect(rule(documentCss, ".resume-sheet-frame").background).toContain("var(--app-surface)");
    expect(documentCss).not.toContain("#dcdcdc");
  });
});

describe("theme and native controls", () => {
  it("declares the color scheme for light, dark and the OS setting", () => {
    expect(rule(tokenCss, ":root")["color-scheme"]).toBe("light");
    expect(rule(tokenCss, ':root[data-theme="dark"]')["color-scheme"]).toBe("dark");
    expect(tokenCss).toMatch(
      /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{[^}]*color-scheme: dark/
    );
  });

  it("defines warning tokens for light and dark and applies them to alerts and verdicts", () => {
    expect(tokenCss).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)[\s\S]*--app-warning-bg:/);
    expect(tokenCss).toMatch(/:root\[data-theme="dark"\][\s\S]*--app-warning-bg:/);
    for (const selector of [".alert-warning", ".verdict--partial"]) {
      const warning = rule(reviewCss, selector);
      expect(warning.background, selector).toContain("--app-warning-bg");
      expect(warning.color, selector).toContain("--app-warning-text");
    }
  });

  it("keeps phone inputs at 16 px so iOS does not zoom on focus", () => {
    expect(mobileCss).toMatch(/\.input,\s*\.input--search,\s*\.input--inline\s*\{[^}]*font-size: 16px/);
  });

  it("draws one themed checkbox at a fixed size, without the native accent-color path", () => {
    const checkbox = rule(allCss, 'input[type="checkbox"]');
    expect(checkbox.appearance).toBe("none");
    expect(checkbox.width).toBe("15px");
    expect(checkbox.height).toBe("15px");
    expect(allCss).not.toMatch(/input\[type="checkbox"\]\s*\{[^}]*accent-color/);
    expect(allCss).not.toContain('.checkbox-label input[type="checkbox"]');
    expect(allCss).not.toContain('.fit-check input[type="checkbox"]');
  });
});

describe("layout and overflow guards", () => {
  const desktop = allCss.replace(/^  /gm, "");

  const cases: [string, string, Props][] = [
    ["table page fills its available height", ".table-page", { display: "flex", "flex-direction": "column", height: "100%", "min-height": "0" }],
    ["table scroller scrolls inside the page", ".table-page .jobs-table-scroll", { flex: "1 1 0", "min-height": "0", overflow: "auto" }],
    ["pagination wraps and centers", ".pagination", { display: "flex", "flex-wrap": "wrap", "justify-content": "center", "align-items": "center" }],
    ["pagination buttons are 44px touch targets", ".pagination .btn", { display: "inline-flex", "align-items": "center", "justify-content": "center", "min-width": "44px", "min-height": "44px" }],
    ["pagination chevron is off the text baseline", ".pagination .btn svg", { display: "block" }],
    ["applications table is fixed layout", ".applications-table", { "table-layout": "fixed" }],
    ["applications job link ellipsizes", ".applications-table .job-link", ELLIPSIS],
    ["applications company cell ellipsizes", ".applications-table .job-company-cell", ELLIPSIS],
    ["archived table lets Title take the remaining width", ".archived-table", { "table-layout": "auto" }],
    ["archived title cell is unconstrained", ".archived-table .job-title-cell", { "max-width": "none", width: "auto" }],
    ["archived metadata columns fit content", ".archived-table .job-company-cell,\n.archived-table .archived-location-cell,\n.archived-table .archived-date-cell,\n.archived-table .action-cell", { width: "1%", "white-space": "nowrap" }],
    ["archived title clamps to two lines", ".archived-table .archived-title", { display: "-webkit-box", "-webkit-box-orient": "vertical", "-webkit-line-clamp": "2", "line-clamp": "2", overflow: "hidden" }],
    ["archived title link underlines on hover", ".archived-table .archived-title-link:hover", { "text-decoration": "underline" }],
    ["archived title link shows a focus ring", ".archived-table .archived-title-link:focus-visible", { "text-decoration": "underline", outline: "2px solid var(--app-accent)" }],
    ["archived count sits above the table", ".archived-count", { display: "block", margin: "0 0 12px" }],
    ["resume menu item stays on one line", ".resume-menu-item", { "white-space": "nowrap" }],
    ["resume menu list is label independent and viewport bound", ".resume-menu-list", { width: "min(12rem, calc(100vw - 32px))" }],
    ["disabled menu item is dimmed and not clickable", ".resume-menu-item:disabled", { opacity: "0.4", cursor: "not-allowed" }],
    ["resume jobs popover scrolls inside itself", ".resume-jobs-popover", { "overflow-y": "auto", width: "min(320px, calc(100vw - 32px))" }],
    ["resume popover stays inside the viewport", ".resume-popover", { width: "min(360px, calc(100vw - 32px))", "max-width": "calc(100vw - 32px)" }],
    ["resume popover alerts wrap inside", ".resume-popover .alert", { flex: "1 1 100%", "min-width": "0", "overflow-wrap": "break-word" }],
    ["resume detail head wraps messages under the title row", ".resume-detail-head", { "flex-wrap": "wrap" }],
    ["head alert and conflicts take the full row", ".resume-detail-head > .alert,\n.resume-detail-head > .resume-conflicts", { "flex-basis": "100%" }],
    ["editing head packs the title next to Back", ".resume-detail-head--editing", { "justify-content": "flex-start" }],
    ["editing actions sit at the end", ".resume-detail-head--editing .resume-actions", { "margin-left": "auto" }],
    ["Back button keeps its arrow box", ".resume-detail-head--editing .btn.resume-back", { padding: "0" }],
    ["Back arrow does not shrink", ".resume-back svg", { flex: "none" }],
    ["save status stays on one line", ".resume-save-status", { "white-space": "nowrap" }],
    ["linked job link ellipsizes", ".document-job-link", ELLIPSIS],
    ["drawer labels fit on one line", ".drawer-label", { width: "98px", "white-space": "nowrap" }],
    ["drawer typeahead leaves space for New", ".drawer-typeahead-controls", { gap: "16px" }],
    ["drawer typeahead input fills the row", ".drawer-typeahead-controls .input", { flex: "1", "max-width": "none", "min-width": "0" }],
    ["drawer typeahead choices float over the dialog", ".drawer-typeahead-options,\n.drawer-typeahead-empty", { position: "absolute", left: "0", right: "0" }],
    ["conflict list has no bullets", ".resume-conflicts", { "list-style": "none", padding: "0" }],
    ["conflict block wraps long lines", ".resume-conflict pre", { "white-space": "pre-wrap", "overflow-wrap": "anywhere" }],
    ["fit table cells wrap words", ".fit-table th,\n.fit-table td", { "overflow-wrap": "break-word" }],
    ["fit rewrite list has no indent", ".fit-rewrite-list", { "list-style": "none", "padding-left": "0" }],
    ["resume trash divider uses the border colour", ".resume-trash-row", { "border-bottom": "1px solid var(--app-border)" }],
    ["resume trash Restore stays ghost until hover", ".resume-trash-restore", { "border-color": "transparent" }],
    ["resume trash Restore shows on hover", ".resume-trash-restore:hover", { "border-color": "var(--app-accent)" }],
    ["resume trash Restore shows on focus", ".resume-trash-restore:focus-visible", { "border-color": "var(--app-accent)" }],
    ["profile panel collapses by grid rows and hides", ".profile-edit", { "grid-template-rows": "0fr", visibility: "hidden" }],
    ["open profile panel expands", ".profile-edit--open", { "grid-template-rows": "1fr", visibility: "visible" }],
    ["collapsed profile panel leaves no padding to show", ".profile-edit-inner", { padding: "0 14px", overflow: "hidden" }],
    ["long resume names truncate in the grid cell", ".document-library-tag", { "min-width": "0", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" }],
  ];

  it.each(cases)("%s", (_name, selector, props) => {
    expect(rule(desktop, selector)).toMatchObject(props);
  });

  it("constrains the app scroll region by its flex parent", () => {
    expect(rule(allCss, ".app-main")["min-height"]).toBe("0");
  });

  it("transitions the profile panel by rows and visibility", () => {
    const transition = rule(allCss, ".profile-edit").transition;
    expect(transition).toContain("grid-template-rows");
    expect(transition).toContain("visibility");
  });

  it("bounds the resume jobs popover to the viewport with a max height", () => {
    const popover = rule(allCss, ".resume-jobs-popover");
    expect(popover["max-height"]).toBeDefined();
    expect(popover.width).toContain("100vw");
  });

  it("lays out trash rows with a flexible first and fixed last column", () => {
    const tracks = rule(allCss, ".resume-trash-row")["grid-template-columns"].match(/minmax\([^)]*\)|\S+/g) ?? [];
    expect([2, 3]).toContain(tracks.length);
    expect(tracks[0]).toBe("minmax(0, 1fr)");
    expect(tracks[tracks.length - 1]).toMatch(/^\d+(\.\d+)?(px|em|rem)$/);
  });

  it("keeps the applications table free of a forced minimum width", () => {
    expect(rule(allCss, ".applications-table")["min-width"]).toBeUndefined();
  });

  it("stacks the drawer resume field below 700px", () => {
    expect(allCss).toMatch(
      /@media\s*\(max-width:\s*700px\)\s*\{[\s\S]*\.drawer-field--resume\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/
    );
  });

  it("uses the compact job dialog footprint, backdrop, sticky footer, and flat fit block", () => {
    expect(rule(allCss, ".drawer-backdrop").background).toBe("rgba(0, 0, 0, 0.45)");
    expect(rule(allCss, ".drawer")).toMatchObject({
      width: "min(640px, calc(100vw - 32px))",
      "max-height": "85dvh",
      "border-radius": "12px",
      display: "flex",
      "flex-direction": "column",
      overflow: "hidden",
    });
    expect(rule(allCss, ".drawer-title-link")["font-size"]).toBe("var(--text-2xl)");
    expect(rule(allCss, ".drawer-body")).toMatchObject({
      flex: "1",
      "overflow-y": "auto",
      padding: "20px",
      gap: "16px",
    });
    expect(rule(allCss, ".drawer-footer")).toMatchObject({
      display: "flex",
      "justify-content": "space-between",
      "flex-shrink": "0",
    });
    const fit = rule(allCss, ".fit-section--summary");
    expect(fit.background).toBe("var(--app-surface)");
    expect(fit.border).toContain("var(--app-border)");
    expect(fit["box-shadow"]).toBeUndefined();
    expect(allCss).toMatch(
      /@media\s*\(max-width:\s*700px\)\s*\{[\s\S]*\.drawer\s*\{[^}]*width:\s*calc\(100vw - 16px\)/
    );
  });

  it("stacks the review layout below 900px without a nested scroll trap", () => {
    expect(rule(reviewCss, ".review-layout")["grid-template-columns"]).toContain("22rem");
    expect(reviewCss).toMatch(/@media\s*\(max-width:\s*900px\)[\s\S]*\.review-layout\s+\.resume-viewer[\s\S]*max-height:/);
    expect(reviewCss).toMatch(/@media\s*\(max-width:\s*900px\)[\s\S]*\.fit-table\s+thead\s*\{\s*display:\s*none;/);
  });

  it("fills the viewport height in the merge result and editing views without page scroll", () => {
    expect(allCss).toMatch(/\.resume-merge-page--result\s*\{[^}]*inset:\s*0[^}]*overflow:\s*hidden/);
    expect(allCss).toMatch(/\.resume-merge-page--result \.resume-sheet-frame\s*\{[^}]*max-height:\s*none/);
    expect(allCss).toMatch(/\.page-content--editing\s*\{[^}]*inset:\s*0[^}]*overflow:\s*hidden/);
    expect(allCss).toMatch(/\.page-content--editing \.resume-editor-panes \.resume-sheet-frame\s*\{[^}]*max-height:\s*none/);
  });

  it("keeps the hover highlight off disabled menu items", () => {
    expect(allCss).toContain(".resume-menu-item:hover:not(:disabled)");
  });

  it("keeps the Changed badge on theme tokens", () => {
    const badge = rule(allCss, ".lifecycle-badge--changed");
    expect(badge.color).toContain("var(--app-");
    expect(badge.border).toContain("var(--app-");
  });

  it("drops retired styles", () => {
    expect(allCss).not.toContain(".facet-");
    expect(allCss).not.toContain(".filter-bar");
    expect(allCss).not.toContain(".profile-edit-card");
    expect(allCss).not.toContain("profile-autosave-pill");
    expect(allCss).not.toContain(".document-workspace--wide");
  });
});

describe("document library CSS boundary", () => {
  function extractSelectors(css: string): string[] {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors: string[] = [];
    let i = 0;
    while (i < withoutComments.length) {
      const open = withoutComments.indexOf("{", i);
      if (open === -1) break;
      const header = withoutComments.slice(i, open).trim();
      if (header.startsWith("@media") || header.startsWith("@supports")) {
        let depth = 1;
        let j = open + 1;
        while (j < withoutComments.length && depth > 0) {
          if (withoutComments[j] === "{") depth++;
          else if (withoutComments[j] === "}") depth--;
          j++;
        }
        selectors.push(...extractSelectors(withoutComments.slice(open + 1, j - 1)));
        i = j;
        continue;
      }
      const close = withoutComments.indexOf("}", open);
      if (close === -1) break;
      if (!header.startsWith("@")) {
        for (const part of header.split(",")) {
          const normalized = part.replace(/\s+/g, " ").trim();
          if (normalized) selectors.push(normalized);
        }
      }
      i = close + 1;
    }
    return selectors;
  }

  const sharedSelectors = new Set(extractSelectors(documentCss));
  const sharedClassPattern =
    /\.(?:resume-workspace|resume-main|resume-preview|resume-library|resume-actions|resume-detail-head|resume-title-line|resume-item-info|resume-trash|document-library-|document-table|document-workspace|page-content|page-header|page-title)\b/;

  it.each(["resume.css", "cover-letter.css"])(
    "%s declares no shared shell/table/head/trash/filter rules and duplicates no shared selector",
    (file) => {
      const selectors = extractSelectors(styleFile(file));
      const forbidden = selectors.filter((sel) => sharedClassPattern.test(sel));
      const duplicated = selectors.filter((sel) => sharedSelectors.has(sel));
      expect(forbidden, `${file} shared-region selectors`).toEqual([]);
      expect(duplicated, `${file} duplicated shared selectors`).toEqual([]);
    }
  );
});

describe("reduced motion", () => {
  it("declares the lock pop animation and turns it off", () => {
    expect(allCss).toMatch(/@keyframes lock-pop\s*\{/);
    expect(rule(allCss, ".lock-button__icon").animation).toMatch(/^lock-pop 200ms/);
    expect(reducedMotionRule(".lock-button__icon").animation).toBe("none");
  });

  it("turns off the profile panel transition", () => {
    expect(allCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[^]*?\.profile-edit \{\s*transition: none/);
  });
});
