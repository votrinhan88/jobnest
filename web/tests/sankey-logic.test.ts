import { describe, expect, it } from "vitest";
import { OUTCOME_COLUMN, buildSankey, type FlowEntry } from "@/features/statistics/lib/sankey";
import type { Job, JobStatus } from "@/server/csv";
import { BUSY_ENTRIES, CONTAINER_WIDTHS, EPSILON, FIXED_CANVAS, MIN_LABEL_GAP, READABLE_BAND, allOutcomes, bandSamples, bulkSkips, canvasAt, crossingNames, expectInsideCanvas, fakeLink, fakeNode, findBandCrossings, findCrossings, jobCount, layoutOf, linkMap, many, path, pendingMap, placedJobs, randomLogs } from "@/tests/sankey-fixtures";
import { CHART_WIDTH, bandPath, layoutSankey, unavoidableConflicts } from "@/features/statistics/lib/sankey-layout";
import { barWidth, computeStatistics } from "@/features/statistics/lib/statistics";

describe("sankey", () => {
  describe("buildSankey", () => {
    it("counts each forward move once and labels the start as Scrape", () => {
      const graph = buildSankey(path("a", "", "shortlisted"));
      expect(graph.links).toEqual([{ source: "", target: "shortlisted", value: 1 }]);
      expect(graph.nodes.map((n) => [n.id, n.label])).toEqual([
        ["", "Scrape"],
        ["shortlisted", "Shortlisted"],
      ]);
    });
  
    it.each(["interview", "applied"] as const)("ignores a move from %s to Applied", (from) => {
      const graph = buildSankey(path("a", from, "applied"));
      expect(linkMap(graph)).toEqual({});
      expect(pendingMap(graph)).toEqual({ applied: 1 });
    });
  
    it("merges repeated moves across jobs", () => {
      const entries = [...path("a", "shortlisted", "applied"), ...path("b", "shortlisted", "applied")];
      expect(linkMap(entries)).toEqual({ "shortlisted>applied": 2 });
    });
  
    it("puts the stages in pipeline order, not log order", () => {
      const graph = buildSankey([...path("a", "applied", "interview"), ...path("b", "", "shortlisted")]);
      expect(graph.nodes.map((n) => n.id)).toEqual(["", "shortlisted", "applied", "interview"]);
    });
  
    it.each([
      ["", "skipped"],
      ["shortlisted", "skipped"],
      ["interview", "rejected"],
      ["interview", "skipped"],
      ["offer", "rejected"],
      ["offer", "accepted"],
    ] as const)("routes %s to %s", (from, to) => {
      const pipeline: JobStatus[] = ["", "shortlisted", "applied", "interview", "offer"];
      const prefix = pipeline.slice(0, pipeline.indexOf(from) + 1);
      const expected = Object.fromEntries(prefix.slice(1).map((stage, index) => [
        `${prefix[index]}>${stage}`, 1,
      ]));
      expect(linkMap(path("a", ...prefix, to))).toEqual({ ...expected, [`${from}>${to}`]: 1 });
    });
  
    it("records a pending interview alongside its arrival", () => {
      const graph = buildSankey(path("a", "", "shortlisted", "applied", "interview"));
      expect(linkMap(graph)).toEqual({
        ">shortlisted": 1,
        "shortlisted>applied": 1,
        "applied>interview": 1,
      });
      expect(graph.nodes.find((n) => n.id === "interview")!.pending).toBe(1);
    });
  
    it("counts a pending job at the stage of its last status only", () => {
      const graph = buildSankey(path("a", "", "shortlisted", "applied", "interview", "offer"));
      const pending = pendingMap(graph);
      expect(pending).toEqual({ "": 0, shortlisted: 0, applied: 0, interview: 0, offer: 1 });
    });
  
    it("drops a job reset to Scrape, so no flow is left without a pending job", () => {
      expect(buildSankey(path("a", "", "shortlisted", "applied", ""))).toEqual({ nodes: [], links: [] });
    });
  
    it.each([
      ["outcome undo", path("a", "", "skipped", "", "shortlisted")],
      ["pipeline undo", path("a", "", "shortlisted", "applied", "shortlisted")],
      ["return across multiple stages", path("a", "", "shortlisted", "interview", "applied", "shortlisted")],
    ])("keeps only the arrival and pending job at Shortlisted after %s", (_name, entries) => {
      const graph = buildSankey(entries);
      expect(linkMap(graph)).toEqual({ ">shortlisted": 1 });
      expect(pendingMap(graph)).toEqual({ "": 0, shortlisted: 1 });
    });
  
    it("ignores a repeated move that starts from a stage the job already left", () => {
      expect(linkMap([
        { job_id: "a", from: "", to: "skipped" },
        { job_id: "a", from: "", to: "skipped" },
      ])).toEqual({ ">skipped": 1 });
    });
  
    it("labels each outcome and orders them after the pipeline", () => {
      const graph = buildSankey([
        ...path("a", "", "shortlisted", "applied", "interview", "offer", "accepted"),
        ...path("b", "", "rejected"),
        ...path("c", "", "skipped"),
        ...path("d", "", "shortlisted", "applied"),
      ]);
      const outcomes = graph.nodes.filter((n) => n.column === OUTCOME_COLUMN);
      expect(outcomes.map((n) => [n.id, n.label])).toEqual([
        ["accepted", "Accepted"],
        ["rejected", "Rejected"],
        ["skipped", "Skipped"],
      ]);
    });
  });
});

describe("sankey-layout", () => {
  const graph = buildSankey([...path("a", "", "shortlisted", "applied"), ...path("b", "", "shortlisted", "applied")]);

  describe("layoutSankey", () => {
    it("places each stage left to right", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      for (let i = 1; i < layout.nodes.length; i++) {
        expect(layout.nodes[i].x0).toBeGreaterThan(layout.nodes[i - 1].x1);
      }
      expectInsideCanvas(layout, FIXED_CANVAS.width);
    });

    it("sets the node value to its total flow", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      expect(layout.nodes[0].value).toBe(2);
    });

    it("scales the bands by the square root of the count, so a small stage stays visible next to a big one", () => {
      const skewed = buildSankey([
        ...bulkSkips(97),
        ...path("a", "", "shortlisted", "applied"),
        ...path("b", "", "shortlisted", "applied"),
        ...path("c", "", "shortlisted", "applied"),
      ]);
      const layout = layoutSankey(skewed, FIXED_CANVAS);
      const skip = layout.links.find((l) => l.target.id === "skipped")!;
      const small = layout.links.find((l) => l.source.id === "shortlisted" && l.target.id === "applied")!;
      expect(skip.value).toBe(97);
      expect(small.value).toBe(3);
      expect(skip.targetWidth / small.targetWidth).toBeCloseTo(Math.sqrt(97 / 3));
      expect(small.targetWidth).toBeGreaterThan(0);
    });

    it("caps the band thickness when the chart is tall", () => {
      const layout = layoutSankey(graph, { ...FIXED_CANVAS, height: 1000 });
      for (const link of layout.links) {
        const cap = 28 * (FIXED_CANVAS.width / CHART_WIDTH) * Math.sqrt(link.value);
        expect(link.width).toBeLessThanOrEqual(cap);
        expect(link.targetWidth).toBeCloseTo(cap);
      }
    });

    it("keeps the canvas at the height it is given", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      expect(layout.height).toBe(FIXED_CANVAS.height);
    });

    it("keeps the drops in the lower half of the canvas, below the first stage's top", () => {
      const layout = layoutSankey(buildSankey(BUSY_ENTRIES), FIXED_CANVAS);
      for (const node of layout.nodes) {
        if (node.id === "rejected" || node.id === "skipped") {
          expect(node.y0, node.id).toBeGreaterThanOrEqual(layout.height * 0.5);
          expect(node.y1, node.id).toBeLessThanOrEqual(layout.height);
        }
      }
    });

    it("puts each unstacked label above every node", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      for (const node of layout.nodes) {
        expect(node.labelAnchor).toBe("middle");
        expect(node.labelY).toBeLessThan(Math.min(...layout.nodes.map((n) => n.y0)));
      }
    });

    it("keeps the stage id and label on each node", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      expect(layout.nodes.map((n) => [n.id, n.label])).toEqual([
        ["", "Scrape"],
        ["shortlisted", "Shortlisted"],
        ["applied", "Applied"],
      ]);
    });

    it("stacks the outcome stages in one column with labels to the right", () => {
      const layout = layoutSankey(buildSankey(allOutcomes()), FIXED_CANVAS);
      const stacked = layout.nodes.filter((n) => n.column === OUTCOME_COLUMN);
      expect(stacked.map((n) => n.id)).toEqual(["accepted", "rejected", "skipped"]);
      expect(new Set(stacked.map((n) => n.x0)).size).toBe(1);
      for (const node of stacked) {
        expect(node.labelAnchor).toBe("start");
        expect(node.labelX).toBeGreaterThan(node.x1);
      }
      for (let i = 1; i < stacked.length; i++) {
        expect(stacked[i].y0).toBeGreaterThanOrEqual(stacked[i - 1].y1);
      }
    });

    it("keeps the labels of a stacked column apart", () => {
      const layout = layoutSankey(buildSankey(allOutcomes()), FIXED_CANVAS);
      const ys = layout.nodes.filter((n) => n.column === OUTCOME_COLUMN).map((n) => n.labelY);
      for (let i = 1; i < ys.length; i++) {
        expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(MIN_LABEL_GAP);
      }
    });

    it("never lets two bands that start or end at the same stage swap order", () => {
      const layout = layoutSankey(buildSankey(BUSY_ENTRIES), FIXED_CANVAS);
      const crossings = findBandCrossings(layout).filter(
        ({ a, b }) => a.source === b.source || a.target === b.target
      );
      expect(crossings).toEqual([]);
    });

    it("keeps the branches at a node from overlapping", () => {
      const layout = layoutSankey(buildSankey(BUSY_ENTRIES), FIXED_CANVAS);
      for (const node of layout.nodes) {
        const out = layout.links.filter((l) => l.source === node).sort((a, b) => a.y0 - b.y0);
        for (let i = 1; i < out.length; i++) {
          expect(out[i].y0 - out[i].width / 2).toBeGreaterThanOrEqual(out[i - 1].y0 + out[i - 1].width / 2 - EPSILON);
        }
        const inc = layout.links.filter((l) => l.target === node).sort((a, b) => a.y1 - b.y1);
        for (let i = 1; i < inc.length; i++) {
          expect(inc[i].y1 - inc[i].targetWidth / 2).toBeGreaterThanOrEqual(inc[i - 1].y1 + inc[i - 1].targetWidth / 2 - EPSILON);
        }
      }
    });

    it("clears Applied when a band skips from Shortlisted to Interview", () => {
      const crossing = buildSankey([
        ...path("a", "", "shortlisted", "applied", "interview"),
        ...path("b", "", "shortlisted", "interview"),
      ]);
      const layout = layoutSankey(crossing, FIXED_CANVAS);
      expect(layout.links.some((link) => link.source.id === "shortlisted" && link.target.id === "interview")).toBe(true);
      expect(findCrossings(layout)).toEqual([]);
    });

    it("anchors the progress and drop bands to opposite edges of a stage with pending jobs", () => {
      const g = buildSankey([
        ...path("a", "", "shortlisted", "applied"),
        ...path("b", "", "shortlisted", "skipped"),
        ...many(6, "pending", "", "shortlisted"),
      ]);
      const layout = layoutSankey(g, FIXED_CANVAS);
      const stage = layout.nodes.find((n) => n.id === "shortlisted")!;
      expect(stage.pending).toBe(6);
      const forward = layout.links.find((l) => l.source.id === "shortlisted" && l.target.id === "applied")!;
      const drop = layout.links.find((l) => l.source.id === "shortlisted" && l.target.id === "skipped")!;
      expect(forward.y0 - forward.width / 2).toBeCloseTo(stage.y0);
      expect(drop.y0 + drop.width / 2).toBeCloseTo(stage.y1);
      expect(forward.y0 + forward.width / 2).toBeLessThanOrEqual(drop.y0 - drop.width / 2 + EPSILON);
    });

    it("gives an arriving band the width of its square root, and sizes a stage by the sum of its arrivals", () => {
      const g = buildSankey([
        ...path("a", "", "shortlisted", "applied"),
        ...path("b", "", "shortlisted", "applied"),
        ...path("c", "", "shortlisted", "applied"),
        ...path("d", "", "shortlisted", "applied"),
        ...path("e", "", "shortlisted", "interview"),
      ]);
      const layout = layoutSankey(g, FIXED_CANVAS);
      for (const node of layout.nodes) {
        const incoming = layout.links.filter((l) => l.target === node);
        if (incoming.length === 0) continue;
        const filled = incoming.reduce((sum, l) => sum + l.targetWidth, 0);
        expect(filled, node.id).toBeCloseTo(node.y1 - node.y0);
        const unit = incoming[0].targetWidth / Math.sqrt(incoming[0].value);
        for (const l of incoming) expect(l.targetWidth / Math.sqrt(l.value)).toBeCloseTo(unit);
      }
    });

    it("scales the leaving bands so that together they fill the stage", () => {
      const g = buildSankey([
        ...path("a", "", "shortlisted", "applied"),
        ...path("b", "", "shortlisted", "applied"),
        ...path("c", "", "shortlisted", "applied"),
        ...path("d", "", "shortlisted", "applied"),
        ...path("e", "", "shortlisted", "interview"),
        ...many(10, "pending", "", "shortlisted"),
      ]);
      const layout = layoutSankey(g, FIXED_CANVAS);
      const stage = layout.nodes.find((n) => n.id === "shortlisted")!;
      const leaving = layout.links.filter((l) => l.source === stage);
      expect(leaving.reduce((sum, l) => sum + l.width, 0)).toBeCloseTo(stage.y1 - stage.y0);
      const [first, second] = leaving;
      expect(first.width / second.width).toBeCloseTo(Math.sqrt(first.value) / Math.sqrt(second.value));
    });

    it("returns empty arrays for an empty graph", () => {
      const layout = layoutSankey(buildSankey([]), FIXED_CANVAS);
      expect(layout.nodes).toEqual([]);
      expect(layout.links).toEqual([]);
    });
  });

  describe("bandPath", () => {
    it("outlines a band between its two edges, closed", () => {
      const layout = layoutSankey(graph, FIXED_CANVAS);
      const link = layout.links[0];
      const d = bandPath(link);
      const samples = bandSamples(link);
      expect(samples[0]).toEqual({
        x: link.source.x1,
        top: link.y0 - link.width / 2,
        bottom: link.y0 + link.width / 2,
      });
      expect(samples.at(-1)).toEqual({
        x: link.target.x0,
        top: link.y1 - link.targetWidth / 2,
        bottom: link.y1 + link.targetWidth / 2,
      });
      expect(d.endsWith("Z")).toBe(true);
    });
  });
});

describe("sankey-crossings", () => {
  describe("findBandCrossings", () => {
    it("flags two bands that swap order and passes two that keep it", () => {
      const a = fakeNode("", 0, { x0: 0, y0: 20, y1: 30 });
      const b = fakeNode("shortlisted", 0, { x0: 0, y0: 60, y1: 70 });
      const c = fakeNode("applied", 2, { x0: 200, y0: 60, y1: 70 });
      const d = fakeNode("interview", 2, { x0: 200, y0: 20, y1: 30 });
      const swapped = { nodes: [a, b, c, d], links: [fakeLink(a, c, 8), fakeLink(b, d, 8)], height: 100 };
      expect(findBandCrossings(swapped)).toHaveLength(1);
      const clean = { ...swapped, links: [fakeLink(a, d, 8), fakeLink(b, c, 8)] };
      expect(findBandCrossings(clean)).toEqual([]);
    });
  });

  describe("band order", () => {
    it("enters Skipped above the large band when it starts above it", () => {
      const entries = [
        ...many(160, "s", "", "skipped"),
        ...path("a", "", "applied", "skipped"),
        ...path("b", "", "applied"),
      ];
      const { layout } = layoutOf(entries);
      const band = (from: string, to: string) =>
        layout.links.find((l) => l.source.id === from && l.target.id === to)!;
      expect(band("applied", "skipped").y1).toBeLessThan(band("", "skipped").y1);
      expect(crossingNames(findBandCrossings(layout))).toEqual([]);
    });

    it("lets a band to Accepted pass over the stages and a band to Skipped pass under them", () => {
      const { layout } = layoutOf([
        ...path("a", "", "shortlisted", "applied", "interview"),
        ...path("b", "", "accepted"),
        ...path("c", "", "skipped"),
        ...path("d", "applied", "accepted"),
      ]);
      expect(crossingNames(findBandCrossings(layout))).toEqual([]);
    });
  });

  const EXITS = ["accepted", "rejected", "skipped"];
  const REMAPS: [string, (to: string) => string][] = [
    ["all three exits", (to) => to],
    ["Accepted and Skipped", (to) => (to === "rejected" ? "skipped" : to)],
    ["Accepted and Rejected", (to) => (to === "skipped" ? "rejected" : to)],
    ["Rejected and Skipped", (to) => (to === "accepted" ? "rejected" : to)],
    ["Skipped only", () => "skipped"],
    ["Rejected only", () => "rejected"],
  ];

  function withExits(entries: FlowEntry[], remap: (to: string) => string): FlowEntry[] {
    return entries.map((e) => (EXITS.includes(e.to) ? { ...e, to: remap(e.to) as FlowEntry["to"] } : e));
  }

  describe.each(REMAPS)("seeded logs with %s", (_name, remap) => {
    it.each(CONTAINER_WIDTHS)("have no crossing unless a stage straddles a passing band, at %i px", (width) => {
      const problems = randomLogs(80, 12345).flatMap((entries, index) => {
        const { graph, layout } = layoutOf(withExits(entries, remap), canvasAt(width));
        if (unavoidableConflicts(graph).length > 0) return [];
        const names = crossingNames(findBandCrossings(layout));
        return names.length ? [`log ${index + 1}: ${names.join(", ")}`] : [];
      });
      expect(problems).toEqual([]);
    });
  });

  it("finds conflicts in some of those logs, so the check above is not vacuous", () => {
    const conflicted = randomLogs(80, 12345).filter(
      (entries) => unavoidableConflicts(layoutOf(entries).graph).length > 0
    );
    const clear = randomLogs(80, 12345).filter(
      (entries) => unavoidableConflicts(layoutOf(withExits(entries, REMAPS[1][1])).graph).length === 0
    );
    expect(conflicted.length).toBeGreaterThan(20);
    expect(clear.length).toBe(80);
  });

  describe("unavoidable crossings", () => {
    it("lists a band to Rejected that passes a stage reaching both Accepted and Skipped", () => {
      const { graph } = layoutOf([
        ...path("a", "", "applied", "accepted"),
        ...path("b", "", "applied", "skipped"),
        ...path("c", "", "rejected"),
      ]);
      expect(unavoidableConflicts(graph)).toEqual([{ link: ">rejected", stage: "applied" }]);
    });

    it("lists nothing when no stage straddles the exit of a passing band", () => {
      const { graph } = layoutOf([
        ...path("a", "", "applied", "accepted"),
        ...path("b", "", "applied", "skipped"),
        ...path("c", "", "skipped"),
      ]);
      expect(unavoidableConflicts(graph)).toEqual([]);
    });

    it("keeps the busy fixture to the two crossings it has at every width", () => {
      for (const width of CONTAINER_WIDTHS) {
        const { layout } = layoutOf(BUSY_ENTRIES, canvasAt(width));
        expect(crossingNames(findBandCrossings(layout)), `${width} px`).toEqual([
          ">rejected x interview>skipped",
          "shortlisted>interview x applied>offer",
        ]);
      }
    });
  });
});

describe("sankey-conservation", () => {
  describe("buildSankey conservation", () => {
    it.each([
      ["rejected", path("a", "", "applied", "rejected", "interview"), "interview"],
      ["skipped", path("a", "", "skipped", "shortlisted"), "shortlisted"],
      ["accepted", path("a", "", "applied", "accepted", "offer"), "offer"],
    ])("starts a new path when a job moves out of %s", (_outcome, entries, stage) => {
      const graph = buildSankey(entries);
      expect(linkMap(graph)).toEqual({ [`>${stage}`]: 1 });
      expect(pendingMap(graph)).toEqual({ "": 0, [stage]: 1 });
      expect(placedJobs(graph)).toBe(jobCount(entries));
    });
  });

  describe("band thickness", () => {
    it("gives a single-job band a readable thickness", () => {
      const { layout } = layoutOf(path("a", "", "shortlisted", "applied"));
      expect(layout.links).toHaveLength(2);
      for (const link of layout.links) expect(link.width).toBeGreaterThanOrEqual(READABLE_BAND);
    });

    it("makes the bands thicker on a wider canvas and thinner on a narrower one", () => {
      const entries = path("a", "", "shortlisted", "applied");
      const thickness = (width: number) => layoutOf(entries, canvasAt(width)).layout.links[0].width;
      expect(thickness(1920)).toBeGreaterThan(thickness(840));
      expect(thickness(840)).toBeGreaterThan(thickness(360));
    });
  });

  describe("pending jobs", () => {
    it("lays out a graph that has only pending jobs", () => {
      const { graph, layout } = layoutOf(path("a", "interview", "applied"));
      expect(graph.links).toEqual([]);
      expect(layout.nodes.map((n) => [n.id, n.pending])).toEqual([["applied", 1]]);
      expect(layout.nodes[0].y1).toBeGreaterThan(layout.nodes[0].y0);
    });
  });

  describe("buildSankey input hygiene", () => {
    it("orders entries by timestamp when they carry one", () => {
      const entries: FlowEntry[] = [
        { job_id: "a", from: "shortlisted", to: "applied", at: "2026-08-02T00:00:00Z" },
        { job_id: "a", from: "", to: "shortlisted", at: "2026-08-01T00:00:00Z" },
      ];
      const graph = buildSankey(entries);
      expect(linkMap(graph)).toEqual({ ">shortlisted": 1, "shortlisted>applied": 1 });
      expect(pendingMap(graph)).toEqual({ "": 0, shortlisted: 0, applied: 1 });
    });

    it("ignores unknown statuses at either end without interrupting a known path", () => {
      const unknown = "mystery" as JobStatus;
      const graph = buildSankey([
        ...path("a", "", "shortlisted", unknown, "offer"),
        ...path("a", "shortlisted", "applied"),
        ...path("b", "", unknown),
      ]);
      expect(linkMap(graph)).toEqual({ ">shortlisted": 1, "shortlisted>applied": 1 });
      expect(pendingMap(graph)).toEqual({ "": 0, shortlisted: 0, applied: 1 });
    });
  });
});

describe("statistics", () => {
  function jobs(spec: [string, number][], remote = "False"): Job[] {
    const out: Job[] = [];
    for (const [status, count] of spec) {
      for (let i = 0; i < count; i++) {
        out.push({ job_id: `${status}-${i}`, status, is_remote: remote, company: "c", location: "l" } as unknown as Job);
      }
    }
    return out;
  }
  
  const SEED = jobs([
    ["", 34],
    ["shortlisted", 9],
    ["applied", 8],
    ["interview", 4],
    ["offer", 1],
    ["rejected", 5],
    ["skipped", 4],
  ]);
  
  describe("computeStatistics", () => {
    it("active counts only shortlisted, applied, interview and offer", () => {
      expect(computeStatistics(SEED).active).toBe(22);
    });
  
    it("untriaged counts the jobs that never changed status", () => {
      expect(computeStatistics(SEED).untriaged).toBe(34);
    });
  
    it("archived counts rejected and skipped", () => {
      expect(computeStatistics(SEED).archived).toBe(9);
    });
  
    it("active + archived + new equals total", () => {
      const stats = computeStatistics(SEED);
      const fresh = SEED.filter((j) => j.status === "").length;
      expect(stats.active + stats.archived + fresh).toBe(stats.total);
    });
  
    it("counts the five facets and uses display labels for work mode, seniority and employment type", () => {
      const mixed = [
        { country: "Australia", city: "Sydney", work_mode: "remote", seniority: "senior", employment_type: "full_time" },
        { country: "Australia", city: "Sydney", work_mode: "remote", seniority: "senior", employment_type: "contract" },
        { country: "Australia", city: "Melbourne", work_mode: "hybrid", seniority: "senior", employment_type: "full_time" },
        { country: "Vietnam", city: "Hanoi", work_mode: "onsite", seniority: "junior", employment_type: "full_time" },
      ] as Job[];
      const stats = computeStatistics(mixed);
      expect(stats.facets.countries).toEqual([
        { name: "Australia", count: 3 },
        { name: "Vietnam", count: 1 },
      ]);
      expect(stats.facets.cities).toEqual([
        { name: "Sydney", count: 2 },
        { name: "Melbourne", count: 1 },
        { name: "Hanoi", count: 1 },
      ]);
      expect(stats.facets.workModes).toEqual([
        { name: "Remote", count: 2 },
        { name: "Hybrid", count: 1 },
        { name: "On-site", count: 1 },
      ]);
      expect(stats.facets.seniorities).toEqual([
        { name: "Senior", count: 3 },
        { name: "Junior", count: 1 },
      ]);
      expect(stats.facets.employmentTypes).toEqual([
        { name: "Full-time", count: 3 },
        { name: "Contract", count: 1 },
      ]);
    });
  
    it("lists the top locations with the same label as the Jobs table", () => {
      const stats = computeStatistics([
        { job_id: "1", status: "", is_remote: "False", company: "c", location: "Ấp Củ Chi, Việt Nam", region: "Thành phố Hồ Chí Minh", country: "Việt Nam", city: "Ấp Củ Chi" } as unknown as Job,
        { job_id: "2", status: "", is_remote: "False", company: "c", location: "Sydney, Australia", region: "New South Wales", country: "Australia", city: "Sydney" } as unknown as Job,
      ]);
      expect(stats.topLocations).toEqual([
        { name: "Ấp Củ Chi, Hồ Chí Minh", count: 1 },
        { name: "Sydney, NSW", count: 1 },
      ]);
    });
  
    it("remote count uses the shared isRemote", () => {
      const mixed = [
        ...jobs([["", 1]], "True"),
        ...jobs([["", 1]], "yes"),
        ...jobs([["", 1]], "1"),
        ...jobs([["", 1]], "False"),
        ...jobs([["", 1]], ""),
      ];
      expect(computeStatistics(mixed).remote).toBe(3);
    });
  });
  
  it("groups equivalent Vietnamese city and location labels before ranking", () => {
    const [base] = jobs([["", 1]]);
    const stats = computeStatistics([
      { ...base, city: "Thành phố Hồ Chí Minh, Hồ Chí Minh", region: "Thành phố Hồ Chí Minh", location: "Thành phố Hồ Chí Minh, Hồ Chí Minh, Việt Nam", country: "Việt Nam" },
      { ...base, city: "Hồ Chí Minh", region: "Hồ Chí Minh", location: "Hồ Chí Minh, Việt Nam", country: "Việt Nam" },
    ]);
    expect(stats.topLocations).toEqual([{ name: "Hồ Chí Minh", count: 2 }]);
    expect(stats.facets.cities).toEqual(stats.topLocations);
    expect(stats.facets.countries).toEqual([{ name: "Việt Nam", count: 2 }]);
  });
  
  it("scales bars to the largest count and keeps small nonzero counts visible", () => {
    expect(barWidth(2, 8)).toBe("25%");
    expect(barWidth(8, 8)).toBe("100%");
    expect(barWidth(1, 1000)).toBe("2%");
    expect(barWidth(0, 0)).toBe("0%");
  });
});
