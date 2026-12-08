import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseInline, parseResume, resumeSegments } from "@/shared/lib/resumes/preview";
import { CoverLetterSheet } from "@/shared/ui/cover-letter-sheet";

describe("document markdown extensions", () => {
  describe("vertical spacer", () => {
    it("parses bare \\vspace with default 10pt height and explicit pt/mm/px sizes", () => {
      expect(parseResume("A\n\n\\vspace\n\nB\n\n\\vspace{14pt}\n\n\\vspace{5mm}")).toEqual([
        { kind: "p", text: "A" },
        { kind: "spacer", height: "10pt" },
        { kind: "p", text: "B" },
        { kind: "spacer", height: "14pt" },
        { kind: "spacer", height: "5mm" },
      ]);
    });

    it("keeps invalid \\vspace syntax as plain paragraph text", () => {
      expect(parseResume("\\vspace{0pt}\n\n\\vspace{abc}\n\n\\vspace{500pt}")).toEqual([
        { kind: "p", text: "\\vspace{0pt}" },
        { kind: "p", text: "\\vspace{abc}" },
        { kind: "p", text: "\\vspace{500pt}" },
      ]);
    });

    it("renders a measured spacer block in CoverLetterSheet", () => {
      const { container } = render(<CoverLetterSheet text={"Top\n\n\\vspace{12pt}\n\nBottom"} />);
      const spacer = container.querySelector(".document-spacer") as HTMLElement | null;
      expect(spacer).not.toBeNull();
      expect(spacer?.style.height).toBe("12pt");
    });
  });

  describe("horizontal rule", () => {
    it("parses --- and *** as horizontal rule blocks without colliding with bullets", () => {
      expect(parseResume("Top\n\n---\n\n***\n\n* Bullet")).toEqual([
        { kind: "p", text: "Top" },
        { kind: "hr" },
        { kind: "hr" },
        { kind: "list", items: ["Bullet"] },
      ]);
    });

    it("renders an hr element in CoverLetterSheet", () => {
      const { container } = render(<CoverLetterSheet text={"Top\n\n---\n\nBottom"} />);
      expect(container.querySelector("hr.document-hr")).not.toBeNull();
    });
  });

  describe("hard line breaks", () => {
    it("emits br spans for trailing backslash and two trailing spaces", () => {
      expect(parseInline("Line 1\\\nLine 2")).toEqual([
        { text: "Line 1" },
        { text: "", br: true },
        { text: "Line 2" },
      ]);
      expect(parseInline("Line 1  \nLine 2")).toEqual([
        { text: "Line 1" },
        { text: "", br: true },
        { text: "Line 2" },
      ]);
    });

    it("preserves trailing two spaces across lines in parseResume and renders <br>", () => {
      const { container } = render(<CoverLetterSheet text={"Line 1  \nLine 2\\\nLine 3"} />);
      expect(container.querySelectorAll("p br")).toHaveLength(2);
    });

    it("treats an escaped trailing backslash as a literal backslash rather than a break", () => {
      expect(parseInline("Path\\\\\nNext")).toEqual([{ text: "Path\\\nNext" }]);
    });
  });

  describe("backslash escapes", () => {
    it("unescapes Markdown punctuation without triggering formatting", () => {
      expect(parseInline("\\*not italic\\* and \\`not code\\` and \\[x\\](https://e.com)")).toEqual([
        { text: "*not italic* and `not code` and [x](https://e.com)" },
      ]);
    });

    it("keeps backslashes inside inline code literal", () => {
      expect(parseInline("`a\\*b`")).toEqual([{ text: "a\\*b", code: true }]);
    });

    it("unescapes line-start markers so escaped headings and quotes stay paragraphs", () => {
      const blocks = parseResume("\\# Not heading\n\n\\> Not quote");
      expect(blocks).toEqual([
        { kind: "p", text: "\\# Not heading" },
        { kind: "p", text: "\\> Not quote" },
      ]);
      expect(parseInline(blocks[0].kind === "p" ? blocks[0].text : "")).toEqual([{ text: "# Not heading" }]);
      expect(parseInline(blocks[1].kind === "p" ? blocks[1].text : "")).toEqual([{ text: "> Not quote" }]);
    });
  });

  describe("ordered lists", () => {
    it("parses numbered items and preserves their numbers as per-item units", () => {
      const blocks = parseResume("3. Third\n4. Fourth");
      expect(blocks).toEqual([
        {
          kind: "ordered-list",
          items: [
            { number: 3, text: "Third" },
            { number: 4, text: "Fourth" },
          ],
        },
      ]);
      expect(resumeSegments(blocks)).toEqual([
        [
          { kind: "ordered-list-item", number: 3, text: "Third", first: true },
          { kind: "ordered-list-item", number: 4, text: "Fourth", first: false },
        ],
      ]);
    });

    it("renders each ordered item with its start number", () => {
      const { container } = render(<CoverLetterSheet text={"3. Third\n4. Fourth"} />);
      const lists = [...container.querySelectorAll("ol")];
      expect(lists).toHaveLength(2);
      expect(lists[0].getAttribute("start")).toBe("3");
      expect(lists[1].getAttribute("start")).toBe("4");
      expect(lists[0].textContent).toBe("Third");
    });
  });

  describe("nested bullets", () => {
    it("parses indented bullets as sublist units with nested flag", () => {
      const blocks = parseResume("- Top\n  - Sub A\n\t* Sub B\n- Next");
      expect(blocks).toEqual([
        { kind: "list", items: ["Top"] },
        { kind: "sublist", items: ["Sub A", "Sub B"] },
        { kind: "list", items: ["Next"] },
      ]);
      expect(resumeSegments(blocks)).toEqual([
        [
          { kind: "list-item", text: "Top", first: true },
          { kind: "list-item", text: "Sub A", first: true, nested: true },
          { kind: "list-item", text: "Sub B", first: false, nested: true },
          { kind: "list-item", text: "Next", first: true },
        ],
      ]);
    });

    it("renders nested bullets with document-sublist class", () => {
      const { container } = render(<CoverLetterSheet text={"- Top\n  - Sub A"} />);
      expect(container.querySelector("ul.document-sublist li")?.textContent).toBe("Sub A");
    });
  });

  describe("blockquotes", () => {
    it("groups consecutive > lines into a blockquote block", () => {
      expect(parseResume("> First line\n> Second line\n\nAfter")).toEqual([
        { kind: "blockquote", text: "First line\nSecond line" },
        { kind: "p", text: "After" },
      ]);
    });

    it("renders a blockquote element in CoverLetterSheet", () => {
      const { container } = render(<CoverLetterSheet text={"> Key *point*"} />);
      const quote = container.querySelector("blockquote");
      expect(quote?.textContent).toBe("Key point");
      expect(quote?.querySelector("em")?.textContent).toBe("point");
    });
  });

  describe("level-4 headings", () => {
    it("parses #### as an h4 block and renders h4", () => {
      expect(parseResume("#### Sub-criterion")).toEqual([{ kind: "h4", text: "Sub-criterion" }]);
      const { container } = render(<CoverLetterSheet text={"#### Sub-criterion"} />);
      expect(container.querySelector("h4")?.textContent).toBe("Sub-criterion");
    });
  });
});
