import { describe, expect, it } from "vitest";
import { buildForkGraph } from "@/features/resumes/lib/graph";
import { applyMergeTemplate, buildMergeTemplate, hasUnresolvedMarker, mergeThreeWay, renderMergePreview } from "@/shared/lib/resumes/merge";
import { PAGE_BREAK, PAGE_CONTENT_PX, contactKind, paginateUnits, parseInline, parseResume, resumeSegments, splitRow, type ResumeUnit } from "@/shared/lib/resumes/preview";
import { allCss, rule, webSource } from "@/tests/css";

describe("resume-graph", () => {
  const r = (tag: string, parent?: string, importedAt = "2026-11-01T00:00:00Z") => ({ tag, parent, importedAt });
  const at = (graph: ReturnType<typeof buildForkGraph>, tag: string) => graph.nodes.find((n) => n.tag === tag)!;

  describe("buildForkGraph", () => {
    it("returns nothing for no resumes", () => {
      expect(buildForkGraph([])).toEqual({ nodes: [], edges: [], lanes: 0, rows: 0 });
    });

    it("lists the newest resume first, one row each", () => {
      const graph = buildForkGraph([r("old", undefined, "2026-11-01T00:00:00Z"), r("new", undefined, "2026-11-03T00:00:00Z")]);
      expect(graph.nodes.map((n) => [n.tag, n.row])).toEqual([
        ["new", 0],
        ["old", 1],
      ]);
      expect(graph.rows).toBe(2);
    });

    it("keeps a fork on its parent's lane when it is the only fork", () => {
      const graph = buildForkGraph([r("base"), r("base-ml", "base", "2026-11-02T00:00:00Z")]);
      expect(at(graph, "base-ml").row).toBe(0);
      expect(at(graph, "base").row).toBe(1);
      expect(at(graph, "base-ml").lane).toBe(at(graph, "base").lane);
      expect(graph.edges).toEqual([
        { from: "base-ml", to: "base", fromRow: 0, fromLane: 0, toRow: 1, toLane: 0 },
      ]);
      expect(graph.lanes).toBe(1);
    });

    it("keeps the root and its newest fork in lane zero with two forks to the right", () => {
      const graph = buildForkGraph([
        r("base"),
        r("x", "base", "2026-11-02T00:00:00Z"),
        r("y", "base", "2026-11-03T00:00:00Z"),
        r("z", "base", "2026-11-04T00:00:00Z"),
      ]);
      expect(graph.nodes.map(({ tag, row, lane }) => [tag, row, lane])).toEqual([
        ["z", 0, 0],
        ["y", 1, 1],
        ["x", 2, 2],
        ["base", 3, 0],
      ]);
      expect(graph.edges).toHaveLength(3);
      expect(graph.lanes).toBe(3);
    });

    it("reuses a lane once a branch has merged back", () => {
      const graph = buildForkGraph([
        r("base", undefined, "2026-11-01T00:00:00Z"),
        r("x", "base", "2026-11-02T00:00:00Z"),
        r("y", "base", "2026-11-03T00:00:00Z"),
        r("other", undefined, "2026-11-04T00:00:00Z"),
      ]);
      expect(graph.lanes).toBe(2);
    });

    it("walks a chain of forks on one lane", () => {
      const graph = buildForkGraph([
        r("a", undefined, "2026-11-01T00:00:00Z"),
        r("b", "a", "2026-11-02T00:00:00Z"),
        r("c", "b", "2026-11-03T00:00:00Z"),
      ]);
      expect(graph.nodes.map((n) => n.tag)).toEqual(["c", "b", "a"]);
      expect(graph.nodes.map((n) => n.lane)).toEqual([0, 0, 0]);
      expect(graph.edges).toHaveLength(2);
    });

    it("puts a fork above its parent even when the clock says otherwise", () => {
      const graph = buildForkGraph([r("child", "base", "2026-11-01T00:00:00Z"), r("base", undefined, "2026-11-05T00:00:00Z")]);
      expect(at(graph, "child").row).toBeLessThan(at(graph, "base").row);
    });

    it("treats a parent that is not in the list as no parent", () => {
      const graph = buildForkGraph([r("orphan", "gone")]);
      expect(graph.nodes[0]).toMatchObject({ tag: "orphan", lane: 0, row: 0 });
      expect(graph.edges).toEqual([]);
    });

    it("does not loop on a parent cycle", () => {
      const graph = buildForkGraph([r("a", "b"), r("b", "a")]);
      expect(graph.nodes.map((n) => n.tag).sort()).toEqual(["a", "b"]);
      expect(graph.nodes.map((n) => n.row).sort()).toEqual([0, 1]);
    });

    it("keeps the root in lane zero when a fork has its own fork", () => {
      const graph = buildForkGraph([
        r("a", undefined, "2026-11-01T00:00:00Z"),
        r("b", "a", "2026-11-02T00:00:00Z"),
        r("c", "a", "2026-11-03T00:00:00Z"),
        r("d", "b", "2026-11-04T00:00:00Z"),
      ]);
      expect(graph.nodes.map(({ tag, lane }) => [tag, lane])).toEqual([
        ["d", 0],
        ["c", 1],
        ["b", 0],
        ["a", 0],
      ]);
      expect(graph.edges.find(({ from }) => from === "c")).toEqual({
        from: "c", to: "a", fromRow: 1, fromLane: 1, toRow: 3, toLane: 0,
      });
      for (const edge of graph.edges) expect(edge.toRow).toBeGreaterThan(edge.fromRow);
    });

    it("orders sibling branches by their latest descendant update", () => {
      const graph = buildForkGraph([
        r("base"),
        r("research", "base", "2026-11-04"),
        r("ml", "base", "2026-11-06"),
        r("applied", "base", "2026-11-08"),
        r("healthcare", "base", "2026-11-16"),
        r("research-fork", "research", "2026-12-02"),
        r("ml-fork", "ml", "2026-11-29"),
        r("applied-fork", "applied", "2026-11-22"),
      ]);
      expect(graph.nodes.map(({ tag, lane }) => [tag, lane])).toEqual([
        ["research-fork", 0],
        ["ml-fork", 1],
        ["applied-fork", 2],
        ["healthcare", 3],
        ["applied", 2],
        ["ml", 1],
        ["research", 0],
        ["base", 0],
      ]);
      expect(graph.lanes).toBe(4);
    });

    it("keeps each tree in one block of rows, the tree with the newest resume first", () => {
      const graph = buildForkGraph([
        r("a", undefined, "2026-11-01T00:00:00Z"),
        r("b", undefined, "2026-11-02T00:00:00Z"),
        r("a1", "a", "2026-11-03T00:00:00Z"),
        r("b1", "b", "2026-11-04T00:00:00Z"),
        r("a2", "a", "2026-11-05T00:00:00Z"),
      ]);
      expect(graph.nodes.map((n) => n.tag)).toEqual(["a2", "a1", "a", "b1", "b"]);
    });

    it("starts the lanes again in each tree", () => {
      const graph = buildForkGraph([
        r("a", undefined, "2026-11-01T00:00:00Z"),
        r("a1", "a", "2026-11-02T00:00:00Z"),
        r("a2", "a", "2026-11-03T00:00:00Z"),
        r("b", undefined, "2026-10-30T00:00:00Z"),
      ]);
      expect(at(graph, "b").lane).toBe(0);
      expect(graph.lanes).toBe(2);
    });
  });
});

describe("resume-merge", () => {
  describe("mergeThreeWay", () => {
    it("merges edits on different lines", () => {
      const base = "a\nb\nc\nd";
      const ours = "a\nB\nc\nd";
      const theirs = "a\nb\nc\nD";
      expect(mergeThreeWay(base, ours, theirs)).toEqual({ ok: true, text: "a\nB\nc\nD", moved: 0 });
    });

    it("accepts the same edit on both sides", () => {
      expect(mergeThreeWay("a\nb", "a\nX", "a\nX")).toEqual({ ok: true, text: "a\nX", moved: 0 });
    });

    it("returns the fork text when theirs equals base", () => {
      expect(mergeThreeWay("a\nb", "a\nX\nb", "a\nb")).toEqual({ ok: true, text: "a\nX\nb", moved: 0 });
    });

    it("returns theirs when ours equals base", () => {
      expect(mergeThreeWay("a\nb", "a\nb", "a\nb\nc")).toEqual({ ok: true, text: "a\nb\nc", moved: 0 });
    });

    it("merges insertions at different places", () => {
      expect(mergeThreeWay("a\nb\nc", "x\na\nb\nc", "a\nb\nc\ny")).toEqual({
        ok: true,
        text: "x\na\nb\nc\ny",
        moved: 0,
      });
    });

    it("reports a conflict when both sides change the same line", () => {
      const result = mergeThreeWay("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
      expect(result).toEqual({
        ok: false,
        conflicts: [{ base: ["b"], ours: ["OURS"], theirs: ["THEIRS"], line: 2 }],
      });
    });

    it("reports a conflict when one side deletes a line the other edits", () => {
      const result = mergeThreeWay("a\nb\nc", "a\nc", "a\nB\nc");
      expect(result.ok).toBe(false);
    });

    describe("moved bullet resolver", () => {
      it("takes the base edit at the new position when the fork moves a bullet across unchanged lines", () => {
        const base = "## Work\n- mv\n- a\n- b\n- c\n- end";
        const ours = "## Work\n- a\n- b\n- c\n- mv\n- end";
        const theirs = "## Work\n- mv edited\n- a\n- b\n- c\n- end";
        expect(mergeThreeWay(base, ours, theirs)).toEqual({
          ok: true,
          text: "## Work\n- a\n- b\n- c\n- mv edited\n- end",
          moved: 1,
        });
      });

      it("takes the base edit when a bullet moves between two roles under the same heading", () => {
        const base = "## Experience\n### Role A\n- mv\n- a2\n### Role B\n- b1";
        const ours = "## Experience\n### Role A\n- a2\n### Role B\n- b1\n- mv";
        const theirs = "## Experience\n### Role A\n- mv edited\n- a2\n### Role B\n- b1";
        expect(mergeThreeWay(base, ours, theirs)).toEqual({
          ok: true,
          text: "## Experience\n### Role A\n- a2\n### Role B\n- b1\n- mv edited",
          moved: 1,
        });
      });

      it("does not resolve a move across two section headings", () => {
        const base = "## Experience\n- mv\n- a\n## Skills\n- s";
        const ours = "## Experience\n- a\n## Skills\n- s\n- mv";
        const theirs = "## Experience\n- mv edited\n- a\n## Skills\n- s";
        expect(mergeThreeWay(base, ours, theirs).ok).toBe(false);
      });

      it("reports a conflict when the base line is duplicated in its section", () => {
        const base = "## Work\n- dup\n- a\n- dup";
        const ours = "## Work\n- dup\n- a";
        const theirs = "## Work\n- dup\n- a\n- dup edited";
        expect(mergeThreeWay(base, ours, theirs).ok).toBe(false);
      });

      it("reports a conflict when the base edits two adjacent bullets and the fork moves one and deletes the other", () => {
        const base = "## Work\n- A\n- B\n- c";
        const ours = "## Work\n- c\n- B";
        const theirs = "## Work\n- A edited\n- B edited\n- c";
        expect(mergeThreeWay(base, ours, theirs).ok).toBe(false);
      });

      it("reports a conflict when both sides edit the moved bullet", () => {
        const base = "## Work\n- mv\n- a\n- b\n- c";
        const ours = "## Work\n- a\n- b\n- c\n- mv ours";
        const theirs = "## Work\n- mv theirs\n- a\n- b\n- c";
        expect(mergeThreeWay(base, ours, theirs).ok).toBe(false);
      });
    });

    describe("line level rules", () => {
      it("merges a CRLF fork with an LF parent", () => {
        const result = mergeThreeWay("a\nb\nc", "a\r\nB\r\nc", "a\nb\nc\nd");
        expect(result).toEqual({ ok: true, text: "a\nB\nc\nd", moved: 0 });
      });

      it("normalizes a lone carriage return", () => {
        expect(mergeThreeWay("a\rb", "a\rb", "a\rb\rc")).toEqual({ ok: true, text: "a\nb\nc", moved: 0 });
      });

      it("keeps both inserts at the same spot, fork first", () => {
        const result = mergeThreeWay("a\nb", "a\nours\nb", "a\ntheirs\nb");
        expect(result).toEqual({ ok: true, text: "a\nours\ntheirs\nb", moved: 0 });
      });

      it("keeps one copy of an identical insert", () => {
        expect(mergeThreeWay("a\nb", "a\nx\nb", "a\nx\nb")).toEqual({ ok: true, text: "a\nx\nb", moved: 0 });
      });

      it("still conflicts when the hunk has base lines", () => {
        expect(mergeThreeWay("a\nb\nc", "a\nX\nY\nc", "a\nZ\nc").ok).toBe(false);
      });

      it("gives the section and the base line of a conflict", () => {
        const result = mergeThreeWay("# N\n## Work\n- a\n- b", "# N\n## Work\n- a\n- O", "# N\n## Work\n- a\n- T");
        expect(result).toEqual({
          ok: false,
          conflicts: [{ base: ["- b"], ours: ["- O"], theirs: ["- T"], section: "## Work", line: 4 }],
        });
      });
    });

    describe("section-aware fallback", () => {
      const base = [
        "# Name",
        "contact line",
        "",
        "## Professional Summary",
        "Summary line.",
        "",
        "## Technical Skills",
        "- **Languages:** A",
        "- **Frameworks:** B",
        "- **Tools:** C",
        "",
        "## Work Experience",
        "### Role",
        "*Jan 2020 - Present*",
        "- w1",
        "- w2",
        "",
        "## Projects",
        "### Proj",
        "- p1",
        "- p2",
        "",
        "## Education",
        "- Uni",
      ].join("\n");

      it("merges a moved section with edits on both sides", () => {
        const theirs = [
          "# Name",
          "contact line",
          "",
          "## Professional Summary",
          "Summary line.",
          "",
          "## Technical Skills",
          "- **Languages:** A",
          "- **Frameworks:** B",
          "- **Tools:** C",
          "- Tricky",
          "",
          "## Projects",
          "### Proj",
          "- p1",
          "- p2",
          "",
          "## Work Experience",
          "### Role",
          "*Jan 2020 - Now*",
          "- w1",
          "- w2",
          "",
          "## Education",
          "- Uni",
        ].join("\n");
        const ours = base
          .replace("Summary line.", "Summary line.\nNew summary line.")
          .replace("- **Tools:** C", "- **Tools:** C\n- Also");
        const result = mergeThreeWay(base, ours, theirs);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.text).toContain("Summary line.\nNew summary line.");
        expect(result.text).toContain("- **Tools:** C\n- Also\n- Tricky");
        expect(result.text).toContain("*Jan 2020 - Now*");
        expect(result.text.indexOf("## Projects")).toBeLessThan(result.text.indexOf("## Work Experience"));
        expect(result.text).not.toContain("\n\n\n");
      });

      it("conflicts when both sides reorder sections differently", () => {
        const b = "## A\n- a\n\n## B\n- b\n\n## C\n- c";
        const ours = "## B\n- b\n\n## A\n- a\n\n## C\n- c\n- o";
        const theirs = "## C\n- c\n\n## A\n- a\n\n## B\n- b\n- t";
        const result = mergeThreeWay(b, ours, theirs);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.conflicts.some((c) => c.section !== undefined && c.base.length === 0)).toBe(true);
      });

      it("merges when the base moved a section and the fork edited a line inside it", () => {
        const b = "## A\n- a\n\n## B\n- b1\n- b2\n\n## C\n- c";
        const theirs = "## B\n- b1\n- b2\n\n## A\n- a\n\n## C\n- c\n- t";
        const ours = "## A\n- a\n\n## B\n- b1\n- B2\n\n## C\n- c";
        expect(mergeThreeWay(b, ours, theirs)).toEqual({
          ok: true,
          text: "## B\n- b1\n- B2\n\n## A\n- a\n\n## C\n- c\n- t",
          moved: 0,
        });
      });

      it("falls back without a crash when titles repeat", () => {
        const b = "## A\n- 1\n## A\n- 2\n- 3";
        const result = mergeThreeWay(b, "## A\n- 1\n## A\n- X\n- 3", "## A\n- 1\n## A\n- Y\n- 3");
        expect(result.ok).toBe(false);
      });

      it("conflicts when one side deletes a section the other edited", () => {
        const b = "## A\n- a\n- a2\n\n## B\n- b\n- b2\n\n## C\n- c";
        const ours = "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c";
        const theirs = "## A\n- a\n- a2\n\n## C\n- c\n- t";
        const result = mergeThreeWay(b, ours, theirs);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.conflicts.some((c) => c.section === "## B")).toBe(true);
      });

      it("drops a section the other side deleted when the keeper is unchanged", () => {
        const b = "## A\n- a\n- a2\n\n## B\n- b\n\n## C\n- c";
        const ours = "## A\n- a\n- A2\n\n## B\n- b\n\n## C\n- c";
        const theirs = "## B\n- b\n\n## A\n- a\n- a2";
        expect(mergeThreeWay(b, ours, theirs)).toEqual({ ok: true, text: "## B\n- b\n\n## A\n- a\n- A2", moved: 0 });
      });

      it("keeps one copy of a section both sides added", () => {
        const b = "## A\n- a\n- a2\n\n## B\n- b";
        const ours = "## A\n- a\n- A2\n\n## N\n- n\n\n## B\n- b";
        const theirs = "## B\n- b\n\n## A\n- a\n- a2\n\n## N\n- n";
        expect(mergeThreeWay(b, ours, theirs)).toEqual({
          ok: true,
          text: "## B\n- b\n\n## A\n- a\n- A2\n\n## N\n- n",
          moved: 0,
        });
      });

      it("conflicts when both sides add a section with the same title and different text", () => {
        const b = "## A\n- a\n- a2\n\n## B\n- b";
        const ours = "## A\n- a\n- A2\n\n## B\n- b\n\n## N\n- one";
        const theirs = "## B\n- b\n\n## A\n- a\n- a2\n\n## N\n- two";
        expect(mergeThreeWay(b, ours, theirs).ok).toBe(false);
      });

      it("returns the same result as before when the line merge works", () => {
        const b = "## A\n- a\n\n## B\n- b";
        expect(mergeThreeWay(b, "## A\n- a\n- x\n\n## B\n- b", "## A\n- a\n\n## B\n- b\n- y")).toEqual({
          ok: true,
          text: "## A\n- a\n- x\n\n## B\n- b\n- y",
          moved: 0,
        });
      });
    });
  });
});

describe("resume-merge-template", () => {
  describe("buildMergeTemplate", () => {
    it("matches mergeThreeWay on a clean line merge with zero conflict slots", () => {
      const base = "a\nb\nc\nd";
      const ours = "a\nB\nc\nd";
      const theirs = "a\nb\nc\nD";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toEqual([]);
      expect(applyMergeTemplate(template, [])).toEqual(mergeThreeWay(base, ours, theirs));
    });

    it("matches mergeThreeWay on a clean moved-bullet merge", () => {
      const base = "## Work\n- mv\n- a\n- b\n- c\n- end";
      const ours = "## Work\n- a\n- b\n- c\n- mv\n- end";
      const theirs = "## Work\n- mv edited\n- a\n- b\n- c\n- end";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toEqual([]);
      expect(template.moved).toBe(1);
      expect(applyMergeTemplate(template, [])).toEqual(mergeThreeWay(base, ours, theirs));
    });

    it("produces stable slot ids and order for multiple text conflicts", () => {
      const base = "# Name\n## Work\n- a\n- b\n\n## Skills\n- s1\n- s2";
      const ours = "# Name\n## Work\n- A1\n- b\n\n## Skills\n- s1\n- S2-ours";
      const theirs = "# Name\n## Work\n- A2\n- b\n\n## Skills\n- s1\n- S2-theirs";
      const first = buildMergeTemplate(base, ours, theirs);
      const second = buildMergeTemplate(base, ours, theirs);
      expect(first).toEqual(second);
      expect(first.conflicts.map((slot) => ({ id: slot.id, kind: slot.kind, section: slot.section, line: slot.line }))).toEqual([
        { id: "conflict-1", kind: "text", section: "## Work", line: 3 },
        { id: "conflict-2", kind: "text", section: "## Skills", line: 8 },
      ]);
    });

    it("rebuilds exact text for fork, parent, both and custom picks on text hunks", () => {
      const base = "a\nb\nc";
      const ours = "a\nOURS\nc";
      const theirs = "a\nTHEIRS\nc";
      const template = buildMergeTemplate(base, ours, theirs);
      const id = template.conflicts[0].id;

      expect(applyMergeTemplate(template, [{ id, pick: "fork" }])).toEqual({ ok: true, text: "a\nOURS\nc", moved: 0 });
      expect(applyMergeTemplate(template, [{ id, pick: "parent" }])).toEqual({ ok: true, text: "a\nTHEIRS\nc", moved: 0 });
      expect(applyMergeTemplate(template, [{ id, pick: "both" }])).toEqual({ ok: true, text: "a\nOURS\nTHEIRS\nc", moved: 0 });
      expect(applyMergeTemplate(template, [{ id, pick: "custom", text: "CUSTOM 1\nCUSTOM 2" }])).toEqual({
        ok: true,
        text: "a\nCUSTOM 1\nCUSTOM 2\nc",
        moved: 0,
      });
      expect(applyMergeTemplate(template, [{ id, pick: "custom", text: "" }])).toEqual({ ok: true, text: "a\nc", moved: 0 });
    });

    it("handles section edit-versus-delete conflicts for both keep and delete", () => {
      const base = "## A\n- a\n- a2\n\n## B\n- b\n- b2\n\n## C\n- c";
      const ours = "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c";
      const theirs = "## A\n- a\n- a2\n\n## C\n- c\n- t";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toHaveLength(1);
      expect(template.conflicts[0]).toMatchObject({
        kind: "section_delete",
        section: "## B",
        base: ["## B", "- b", "- b2"],
        ours: ["## B", "- b", "- B2"],
        theirs: [],
      });

      const id = template.conflicts[0].id;
      expect(applyMergeTemplate(template, [{ id, pick: "fork" }])).toEqual({
        ok: true,
        text: "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c\n- t",
        moved: 0,
      });
      expect(applyMergeTemplate(template, [{ id, pick: "parent" }])).toEqual({
        ok: true,
        text: "## A\n- a\n- a2\n\n## C\n- c\n- t",
        moved: 0,
      });
    });

    it("handles parent-edited and fork-deleted section conflicts", () => {
      const base = "## A\n- a\n- a2\n\n## B\n- b\n- b2\n\n## C\n- c";
      const ours = "## A\n- a\n- a2\n\n## C\n- c\n- o";
      const theirs = "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toHaveLength(1);
      expect(template.conflicts[0]).toMatchObject({
        kind: "section_delete",
        section: "## B",
        ours: [],
        theirs: ["## B", "- b", "- B2"],
      });

      const id = template.conflicts[0].id;
      expect(applyMergeTemplate(template, [{ id, pick: "parent" }])).toEqual({
        ok: true,
        text: "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c\n- o",
        moved: 0,
      });
      expect(applyMergeTemplate(template, [{ id, pick: "fork" }])).toEqual({
        ok: true,
        text: "## A\n- a\n- a2\n\n## C\n- c\n- o",
        moved: 0,
      });
    });

    it("handles both-reordered sections and keeps edits inside every section", () => {
      const base = "## A\n- a\n\n## B\n- b\n\n## C\n- c";
      const ours = "## B\n- b\n\n## A\n- a\n\n## C\n- c\n- o";
      const theirs = "## C\n- c\n\n## A\n- a\n\n## B\n- b\n- t";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toHaveLength(1);
      expect(template.conflicts[0]).toMatchObject({
        kind: "section_order",
        base: ["## A", "## B", "## C"],
        ours: ["## B", "## A", "## C"],
        theirs: ["## C", "## A", "## B"],
      });

      const id = template.conflicts[0].id;
      expect(applyMergeTemplate(template, [{ id, pick: "fork" }])).toEqual({
        ok: true,
        text: "## B\n- b\n- t\n\n## A\n- a\n\n## C\n- c\n- o",
        moved: 0,
      });
      expect(applyMergeTemplate(template, [{ id, pick: "parent" }])).toEqual({
        ok: true,
        text: "## C\n- c\n- o\n\n## A\n- a\n\n## B\n- b\n- t",
        moved: 0,
      });
      expect(applyMergeTemplate(template, [{ id, pick: "custom", text: "## A\n## C\n## B" }])).toEqual({
        ok: true,
        text: "## A\n- a\n\n## C\n- c\n- o\n\n## B\n- b\n- t",
        moved: 0,
      });
    });

    it("lists the section order conflict first, before text conflicts", () => {
      const base = ["## A", "- a", "", "## B", "- b", "", "## C", "- c"].join("\n");
      const ours = ["## B", "- b", "", "## A", "- a", "", "## C", "- o"].join("\n");
      const theirs = ["## C", "- t", "", "## A", "- a", "", "## B", "- b"].join("\n");
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts.length).toBeGreaterThan(1);
      expect(template.conflicts[0].kind).toBe("section_order");
    });

    it("normalizes CRLF and lone CR inputs", () => {
      const base = "a\r\nb\r\nc";
      const ours = "a\r\nOURS\r\nc";
      const theirs = "a\rTHEIRS\rc";
      const template = buildMergeTemplate(base, ours, theirs);
      expect(template.conflicts).toHaveLength(1);
      const id = template.conflicts[0].id;
      expect(applyMergeTemplate(template, [{ id, pick: "custom", text: "X\r\nY" }])).toEqual({
        ok: true,
        text: "a\nX\nY\nc",
        moved: 0,
      });
    });

    it("rejects missing, unknown, duplicate or invalid picks", () => {
      const template = buildMergeTemplate("a\nb\nc", "a\nO\nc", "a\nT\nc");
      const id = template.conflicts[0].id;
      expect(applyMergeTemplate(template, []).ok).toBe(false);
      expect(applyMergeTemplate(template, [{ id: "unknown", pick: "fork" }]).ok).toBe(false);
      expect(applyMergeTemplate(template, [{ id, pick: "fork" }, { id, pick: "parent" }]).ok).toBe(false);
      expect(applyMergeTemplate(template, [{ id, pick: "custom" }]).ok).toBe(false);

      const orderTemplate = buildMergeTemplate(
        "## A\n- a\n\n## B\n- b\n\n## C\n- c",
        "## B\n- b\n\n## A\n- a\n\n## C\n- c",
        "## C\n- c\n\n## A\n- a\n\n## B\n- b"
      );
      expect(applyMergeTemplate(orderTemplate, [{ id: orderTemplate.conflicts[0].id, pick: "custom", text: "## A\n## Unknown" }]).ok).toBe(false);
    });

    it("renders unresolved markers in preview until slots are picked", () => {
      const template = buildMergeTemplate("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
      const unresolved = renderMergePreview(template, []);
      expect(hasUnresolvedMarker(unresolved)).toBe(true);
      expect(unresolved).toContain("a");
      expect(unresolved).toContain("c");

      const resolved = renderMergePreview(template, [{ id: template.conflicts[0].id, pick: "fork" }]);
      expect(hasUnresolvedMarker(resolved)).toBe(false);
      expect(resolved).toBe("a\nOURS\nc");
    });
  });
});

describe("resume-preview", () => {
  describe("parseResume", () => {
    it("reads headings, bullets and paragraphs", () => {
      const blocks = parseResume("# Jane Smith\n\nMelbourne\njane@example.com\n\n## Experience\n\n### Engineer\n- Built A\n- Built B");
      expect(blocks).toEqual([
        { kind: "h1", text: "Jane Smith" },
        { kind: "p", text: "Melbourne\njane@example.com" },
        { kind: "h2", text: "Experience" },
        { kind: "h3", text: "Engineer" },
        { kind: "list", items: ["Built A", "Built B"] },
      ]);
    });
  
    it("accepts star bullets and groups only neighbouring items", () => {
      expect(parseResume("* A\n* B\ntext\n- C")).toEqual([
        { kind: "list", items: ["A", "B"] },
        { kind: "p", text: "text" },
        { kind: "list", items: ["C"] },
      ]);
    });
  
    it("keeps plain text with no markup as paragraphs", () => {
      expect(parseResume("Jane\n\nPython")).toEqual([
        { kind: "p", text: "Jane" },
        { kind: "p", text: "Python" },
      ]);
    });
  
    it("returns nothing for blank text", () => {
      expect(parseResume("  \n\n")).toEqual([]);
    });
  
    it("reads a page break marker as its own block", () => {
      expect(parseResume("A\n\n" + PAGE_BREAK + "\n\nB")).toEqual([
        { kind: "p", text: "A" },
        { kind: "pagebreak" },
        { kind: "p", text: "B" },
      ]);
    });
  });
  
  const unit = (text: string): ResumeUnit => ({ kind: "p", text });
  
  describe("resumeSegments", () => {
    it("starts a new segment after a page break", () => {
      expect(resumeSegments(parseResume("A\n\n" + PAGE_BREAK + "\n\nB"))).toEqual([[unit("A")], [unit("B")]]);
    });
  
    it("keeps one segment when there is no page break", () => {
      expect(resumeSegments(parseResume("A\n\nB"))).toEqual([[unit("A"), unit("B")]]);
    });
  
    it("gives every page at least one segment, even for blank text", () => {
      expect(resumeSegments([])).toEqual([[]]);
    });
  
    it("drops empty segments and the marker itself", () => {
      expect(resumeSegments(parseResume(PAGE_BREAK + "\n\nA\n\n" + PAGE_BREAK))).toEqual([[unit("A")]]);
    });
  
    it("turns each bullet into a unit that marks the first of its list", () => {
      expect(resumeSegments(parseResume("- A\n- B"))).toEqual([
        [
          { kind: "list-item", text: "A", first: true },
          { kind: "list-item", text: "B", first: false },
        ],
      ]);
    });
  
    it("marks the line under the name as the contact line", () => {
      expect(resumeSegments(parseResume("# Jane\n\nMelbourne"))).toEqual([
        [{ kind: "h1", text: "Jane" }, { kind: "p", text: "Melbourne", contact: true }],
      ]);
    });
  });
  
  describe("paginateUnits", () => {
    it("keeps units on one page while they fit", () => {
      expect(paginateUnits([[unit("A"), unit("B")], [unit("C")]], [10, 10, 10], 100)).toEqual([
        [unit("A"), unit("B")],
        [unit("C")],
      ]);
    });
  
    it("moves a unit that does not fit to the next page", () => {
      expect(paginateUnits([[unit("A"), unit("B"), unit("C")]], [40, 40, 40], 100)).toEqual([
        [unit("A"), unit("B")],
        [unit("C")],
      ]);
    });
  
    it("starts a new page at a page break even when space remains", () => {
      expect(paginateUnits([[unit("A")], [unit("B")]], [10, 10], 100)).toEqual([[unit("A")], [unit("B")]]);
    });
  
    it("keeps a unit taller than a page rather than dropping it", () => {
      expect(paginateUnits([[unit("A"), unit("B")]], [120, 10], 100)).toEqual([[unit("A")], [unit("B")]]);
    });
  
    it("returns one empty page when there is nothing to show", () => {
      expect(paginateUnits([[]], [], 100)).toEqual([[]]);
    });
  
    it("uses the A4 content height as the default page height", () => {
      expect(PAGE_CONTENT_PX).toBeCloseTo(((297 - 2 * 15.24) / 25.4) * 96, 5);
    });
  });
  
  describe("parseInline", () => {
    it("marks bold and italic spans and keeps the rest plain", () => {
      expect(parseInline("**Award:** Winner of *InnoFes* 2024")).toEqual([
        { text: "Award:", bold: true },
        { text: " Winner of " },
        { text: "InnoFes", italic: true },
        { text: " 2024" },
      ]);
    });
  
    it("marks a backtick span as code", () => {
      expect(parseInline("Built with `numpy` and *scipy*")).toEqual([
        { text: "Built with " },
        { text: "numpy", code: true },
        { text: " and " },
        { text: "scipy", italic: true },
      ]);
    });
  
    it("keeps stars and brackets inside code literal", () => {
      expect(parseInline("`a*b*c [x](y)`")).toEqual([{ text: "a*b*c [x](y)", code: true }]);
    });
  
    it("leaves a lone backtick as text", () => {
      expect(parseInline("5` left")).toEqual([{ text: "5` left" }]);
    });
  
    it("leaves a lone star as text", () => {
      expect(parseInline("5 * 3 and a*b")).toEqual([{ text: "5 * 3 and a*b" }]);
    });
  
    it("returns one plain span for text with no markup", () => {
      expect(parseInline("Python")).toEqual([{ text: "Python" }]);
    });
  });
  
  describe("parseInline links", () => {
    it("reads a Markdown link as a span with an address", () => {
      expect(parseInline("See [Portfolio](https://example.com/me) now")).toEqual([
        { text: "See " },
        { text: "Portfolio", href: "https://example.com/me" },
        { text: " now" },
      ]);
    });
  
    it("accepts a mailto link", () => {
      expect(parseInline("[me](mailto:me@example.com)")).toEqual([{ text: "me", href: "mailto:me@example.com" }]);
    });
  
    it("keeps only the text of a link with an unsafe address", () => {
      expect(parseInline("[x](javascript:alert(1))")).toEqual([{ text: "x" }]);
      expect(parseInline("[y](data:text/html,hi)")).toEqual([{ text: "y" }]);
    });
  
    it("allows bold text around a link", () => {
      expect(parseInline("**A** [b](https://e.com)")).toEqual([
        { text: "A", bold: true },
        { text: " " },
        { text: "b", href: "https://e.com" },
      ]);
    });

    it("keeps a link inside bold text as a bold link", () => {
      expect(parseInline("**[agent-skills](https://github.com/me/agent-skills/)**")).toEqual([
        { text: "agent-skills", href: "https://github.com/me/agent-skills/", bold: true },
      ]);
    });

    it("keeps a link inside italic text as an italic link", () => {
      expect(parseInline("*[repo](https://e.com)*")).toEqual([{ text: "repo", href: "https://e.com", italic: true }]);
    });

    it("bolds the text around a link that sits inside bold text", () => {
      expect(parseInline("**See [repo](https://e.com) now**")).toEqual([
        { text: "See ", bold: true },
        { text: "repo", href: "https://e.com", bold: true },
        { text: " now", bold: true },
      ]);
    });

    it("keeps the text of an unsafe link inside bold text bold", () => {
      expect(parseInline("**[x](javascript:alert(1))**")).toEqual([{ text: "x", bold: true }]);
    });

    it("parses bold, italic, and code inside link text", () => {
      expect(parseInline("[**hello**](https://e.com)")).toEqual([
        { text: "hello", bold: true, href: "https://e.com" },
      ]);
      expect(parseInline("[*hello*](https://e.com)")).toEqual([
        { text: "hello", italic: true, href: "https://e.com" },
      ]);
      expect(parseInline("[`hello`](https://e.com)")).toEqual([
        { text: "hello", code: true, href: "https://e.com" },
      ]);
      expect(parseInline("[**x**](javascript:alert(1))")).toEqual([{ text: "x", bold: true }]);
    });
  });

  describe("splitRow", () => {
    it("splits a line into a left part and a right-aligned part", () => {
      expect(splitRow("Deakin University :: 2022 – 2026")).toEqual(["Deakin University", "2022 – 2026"]);
    });
  
    it("returns no right part when there is no separator", () => {
      expect(splitRow("Deakin University")).toEqual(["Deakin University", null]);
    });
  });
  
  describe("contactKind", () => {
    it("names a link by where it points", () => {
      expect(contactKind("[a@b.com](mailto:a@b.com)")).toBe("mail");
      expect(contactKind("[LinkedIn](https://www.linkedin.com/in/x/)")).toBe("linkedin");
      expect(contactKind("[GitHub](https://github.com/x)")).toBe("github");
      expect(contactKind("[Google Scholar](https://scholar.google.com/citations?user=1)")).toBe("scholar");
      expect(contactKind("[Portfolio](https://example.com/)")).toBe("web");
    });
  
    it("names plain text as an email, a phone number or a place", () => {
      expect(contactKind("jane@example.com")).toBe("mail");
      expect(contactKind("+61 400 000 000")).toBe("phone");
      expect(contactKind("(03) 9000 0000")).toBe("phone");
      expect(contactKind("Melbourne, VIC")).toBe("location");
      expect(contactKind("Ho Chi Minh City, Vietnam")).toBe("location");
    });
  
    it("gives no icon to text it cannot place", () => {
      expect(contactKind("Open to relocation")).toBeNull();
      expect(contactKind("Python")).toBeNull();
      expect(contactKind("12 years")).toBeNull();
    });
  });
});

describe("resume-print-parity", () => {
  const css = allCss;
  
  const documentCss = webSource("shared/ui/document-workspace.css");
  const printBlock = documentCss.slice(documentCss.indexOf("@media print"));
  const sheet = { ...rule(css, ".document-sheet-type"), ...rule(css, ".resume-sheet") };
  const pageBox = rule(css, ".resume-page");
  const printSheet = rule(printBlock.replace(/\n {2}/g, "\n"), ".document-sheet");
  const page = /@page\s*\{[^}]*margin:\s*([^;]+);/.exec(printBlock)?.[1];
  
  // Anything that changes how text lays out must be the same in the preview and in the print.
  const LAYOUT = ["font-family", "font-size", "line-height", "font-variant-ligatures", "text-align"];
  
  describe("resume preview and print parity", () => {
    it("never overrides a type or layout property in print", () => {
      for (const property of LAYOUT) expect(printSheet).not.toHaveProperty(property);
    });
  
    it("draws each preview page as an A4 box with the print margins", () => {
      expect(pageBox.width).toBe("210mm");
      expect(pageBox.height).toBe("297mm");
      expect(pageBox["box-sizing"]).toBe("border-box");
      expect(pageBox.padding).toBe("15.24mm");
      expect(page).toBe("0");
      expect(sheet.width).toBe("auto");
      expect(sheet.padding).toBe("0");
    });
  
    it("starts a new printed page for every preview page", () => {
      const block = printBlock.replace(/\n {2}/g, "\n");
      expect(rule(block, ".resume-page")["break-inside"]).toBe("avoid");
      expect(rule(block, ".resume-page + .resume-page")["break-before"]).toBe("page");
    });
  
    it("sets the right part of a section heading in plain text", () => {
      const end = rule(css, ".resume-sheet h2 .document-line-end");
      expect(end["font-size"]).toBe("9.96pt");
      expect(end["font-weight"]).toBe("400");
      expect(end["text-transform"]).toBe("none");
    });
  
    it("sets the name in regular weight", () => {
      const name = rule(css, ".resume-sheet h1");
      expect(name["font-weight"]).toBe("400");
      expect(name).not.toHaveProperty("letter-spacing");
    });
  
    it("does not clip the page list in print", () => {
      const block = printBlock.replace(/\n {2}/g, "\n");
      expect(rule(block, ".resume-sheet-frame")["max-height"]).toBe("none");
      expect(rule(block, ".resume-page")["overflow"]).toBe("hidden");
    });
  
    it("lets the sheet flow across pages instead of pinning it to the first page", () => {
      expect(printSheet.position).not.toBe("absolute");
    });
  
    it("collapses the fixed-height app shell so its scroll clipping cannot cut the sheet", () => {
      const block = printBlock.replace(/\n {2}/g, "\n");
      const collapsed = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(
        ([, selectors, body]) => /display:\s*contents/.test(body) && selectors.includes(".app-shell")
      );
      expect(collapsed?.[1]).toContain(".app-main");
      expect(rule(block, ".resume-sheet-frame").display).toBe("contents");
    });
  
    it("hides every element that does not hold the sheet", () => {
      expect(printBlock).toMatch(/body \*:not\(:has\(\.document-sheet\)\)[^{]*\{\s*display:\s*none;/);
    });
  
    it("draws the list bullet with the bullet glyph", () => {
      expect(rule(css, ".document-sheet-type li::before").content).toBe('"' + String.fromCharCode(92) + '2022"');
    });
  
    it("insets each page by the scrollbar width", () => {
      const scrollbar = rule(css, "*::-webkit-scrollbar").width;
      const pages = rule(css, ".resume-pages");
      expect(pages.padding).toBe(scrollbar);
      expect(pages.gap).toBe(scrollbar);
    });
  });
});
