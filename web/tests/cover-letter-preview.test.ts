import { describe, expect, it } from "vitest";
import { LETTER_CONTENT_PX, PAGE_CONTENT_PX, paginateUnits, type ResumeUnit } from "@/shared/lib/resumes/preview";
import { allCss, rule, webSource } from "@/tests/css";

const unit = (text: string): ResumeUnit => ({ kind: "p", text });

describe("letter page height", () => {
  it("holds A4 height minus 20 mm top and bottom", () => {
    expect(LETTER_CONTENT_PX).toBeCloseTo(((297 - 40) / 25.4) * 96, 6);
    expect(LETTER_CONTENT_PX).toBeLessThan(PAGE_CONTENT_PX);
  });

  it("paginates by the given height and leaves the resume default unchanged", () => {
    const units = [[unit("A"), unit("B")]];
    const heights = [LETTER_CONTENT_PX - 10, 20];
    expect(paginateUnits(units, heights)).toHaveLength(1);
    expect(paginateUnits(units, heights, LETTER_CONTENT_PX)).toHaveLength(2);
  });
});

describe("letter sheet styles", () => {
  const sheet = { ...rule(allCss, ".document-sheet-type"), ...rule(allCss, ".letter-sheet") };
  const page = rule(allCss, ".resume-page");

  it("sets the page box and type", () => {
    expect(page.width).toBe("210mm");
    expect(page.height).toBe("297mm");
    expect(rule(allCss, ".letter-page").padding).toBe("20mm 22mm");
    expect(page["box-sizing"]).toBe("border-box");
    expect(sheet["font-size"]).toBe("10.5pt");
    expect(sheet["line-height"]).toBe("1.38");
    expect(sheet["text-align"]).toBe("left");
    expect(sheet["font-variant-ligatures"]).toBe("none");
    expect(rule(allCss, ".letter-sheet p").margin).toBe("0 0 8pt");
    expect(allCss).toMatch(/\.document-sheet-type h3\s*\{[^}]*break-after: avoid;/);
  });

  it("lets the extra header controls wrap on narrow screens", () => {
    expect(allCss).toMatch(/@media \(max-width: 540px\)\s*\{[^}]*\.resume-title-line\s*\{[^}]*flex-wrap: wrap;/);
  });

  it("keeps the editor header on one line with actions pinned right and no fixed save-status gap", () => {
    expect(rule(allCss, ".resume-detail-head--editing")["flex-wrap"]).toBe("nowrap");
    expect(rule(allCss, ".resume-detail-head--editing .resume-item-info")).toMatchObject({
      flex: "1 1 0",
      "max-width": "none",
    });
    expect(rule(allCss, ".resume-save-status")).not.toHaveProperty("inline-size");
    expect(rule(allCss, ".resume-detail-head--editing .resume-actions")).toMatchObject({
      flex: "none",
      "flex-wrap": "nowrap",
      "margin-left": "auto",
    });
  });

  it("starts a printed page for every preview page without clipping", () => {
    const css = webSource("shared/ui/document-workspace.css");
    const block = css.slice(css.indexOf("@media print")).replace(/\n {2}/g, "\n");
    expect(rule(block, ".resume-page")["break-inside"]).toBe("avoid");
    expect(rule(block, ".resume-page + .resume-page")["break-before"]).toBe("page");
    expect(rule(block, ".resume-sheet-frame")).toMatchObject({ display: "contents", "max-height": "none" });
  });
});
