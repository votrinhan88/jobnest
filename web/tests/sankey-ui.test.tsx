import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SankeyChart } from "@/features/statistics/ui/sankey-chart";
import { buildSankey } from "@/features/statistics/lib/sankey";
import { BUSY_ENTRIES, CONTAINER_WIDTHS, EPSILON, MIN_TEXT_PX, allOutcomes, bulkSkips, canvasAt, expectInsideCanvas, fakeLink, fakeNode, findCrossings, findNodeOverlaps, flowGaps, fontPx, jobCount, layoutOf, many, path, placedJobs, randomLogs, rectsOverlap, renderChartAt, resolvedFill, tagRects, tinyLinks, viewBoxSize } from "@/tests/sankey-fixtures";
import type { FlowEntry } from "@/features/statistics/lib/sankey";
import StatisticsPage from "@/app/statistics/page";

describe("sankey-chart", () => {
  const graph = buildSankey([
    ...path("a", "", "shortlisted", "applied"),
    ...path("b", "", "shortlisted"),
  ]);
  
  describe("SankeyChart", () => {
    it("draws a visible node for each stage and a path for each aggregated move", () => {
      render(<SankeyChart graph={graph} />);
      const chart = screen.getByRole("img", { name: /application flow/i });
      const nodeLabels = [...chart.querySelectorAll("foreignObject")].map((tag) => tag.textContent);
      expect(nodeLabels).toEqual(["Scrape", "Shortlisted", "Applied"]);
      const bands = [...chart.querySelectorAll("path[aria-label]")];
      expect(bands.map((band) => band.getAttribute("aria-label"))).toEqual([
        "Scrape to Shortlisted: 2",
        "Shortlisted to Applied: 1",
      ]);
      for (const band of bands) expect(band.getAttribute("d")).toMatch(/^M.+Z$/);
    });
  
    it("colors each flow by the stage it reaches", () => {
      render(<SankeyChart graph={graph} />);
      const chart = screen.getByRole("img", { name: /application flow/i });
      for (const [label, status] of [["Shortlisted", "shortlisted"], ["Applied", "applied"]]) {
        const tag = screen.getByText(label, { exact: true }).closest("foreignObject")!;
        const node = tag.parentElement!.querySelector("rect")!;
        const band = chart.querySelector(`path[aria-label*="to ${label}:"]`)!;
        expect(resolvedFill(node)).toBe(`var(--status-${status})`);
        expect(resolvedFill(band)).toBe(resolvedFill(node));
      }
    });
  
    it("prints the count on every flow", () => {
      render(<SankeyChart graph={graph} />);
      const chart = screen.getByRole("img", { name: /application flow/i });
      const counts = [...chart.querySelectorAll("[data-sankey-count] text")];
      expect(counts.map((count) => count.textContent)).toEqual(["2", "1"]);
      for (const count of counts) expect(count.previousElementSibling?.tagName).toBe("rect");
    });
  
    it("shows an empty state when nothing moved", () => {
      render(<SankeyChart graph={buildSankey([])} />);
      expect(screen.getByText(/no status changes recorded/i)).toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });
  });
});

describe("sankey-geometry", () => {
  afterEach(cleanup);

  describe("geometry checks", () => {
    it("detects a band through the lower half of an unrelated node and two overlapping nodes", () => {
      const source = fakeNode("", 0, { x0: 0, y0: 40, y1: 60 });
      const target = fakeNode("applied", 2, { x0: 120, y0: 40, y1: 60 });
      const obstacle = fakeNode("shortlisted", 1, { x0: 60, y0: 15, y1: 55 });
      const overlapping = fakeNode("interview", 3, { x0: 65, y0: 5, y1: 20 });
      const link = fakeLink(source, target, 8);
      const layout = { nodes: [source, obstacle, target, overlapping], links: [link], height: 80 };

      expect(findCrossings(layout)).toEqual([{ link, node: obstacle }]);
      expect(findNodeOverlaps(layout)).toEqual([[obstacle, overlapping]]);

      const clear = { ...layout, nodes: [source, overlapping, target] };
      expect(findCrossings(clear)).toEqual([]);
      expect(findNodeOverlaps(clear)).toEqual([]);
    });
  });

  const cases: [string, FlowEntry[]][] = [
    ["empty", []],
    ["single job", path("a", "", "shortlisted")],
    ["pending only", path("a", "interview", "applied")],
    ["busy", BUSY_ENTRIES],
    ["80 direct skips and a full pipeline", [...bulkSkips(80), ...allOutcomes()]],
    ["single-job links", tinyLinks()],
    ["all outcomes", allOutcomes()],
    ...randomLogs(8, 12345).map((entries, index): [string, FlowEntry[]] => [`seeded log ${index + 1}`, entries]),
  ];

  describe.each(cases)("%s", (_name, entries) => {
    const graph = buildSankey(entries);

    it.each(CONTAINER_WIDTHS)(
      "keeps nodes and bands inside a 4:3 canvas without crossing a stage or overlapping nodes at %i px",
      (width) => {
        const { layout } = layoutOf(entries, canvasAt(width));
        expect(layout.height).toBe(Math.round((width * 3) / 4));
        expect(findCrossings(layout).map(({ link, node }) =>
          `${link.source.id}>${link.target.id} crosses ${node.id}`
        )).toEqual([]);
        expect(findNodeOverlaps(layout)).toEqual([]);
        expectInsideCanvas(layout, width);
      }
    );

    it("conserves jobs across arrivals, departures, pending and exits", () => {
      expect(Object.entries(flowGaps(graph, entries)).filter(([, gap]) => gap !== 0)).toEqual([]);
      expect(placedJobs(graph)).toBe(jobCount(entries));
    });
  });

  const renderCases: [string, FlowEntry[]][] = [
    ["empty", []],
    ["single job", path("a", "", "shortlisted")],
    ["busy", BUSY_ENTRIES],
    ["80 direct skips and a full pipeline", [...bulkSkips(80), ...allOutcomes()]],
    ["single-job links", tinyLinks()],
    ...randomLogs(3, 4242).map((entries, index): [string, FlowEntry[]] => [`seeded log ${index + 1}`, entries]),
  ];

  describe.each(renderCases)("rendered %s", (_name, entries) => {
    const graph = buildSankey(entries);

    it.each(CONTAINER_WIDTHS)("draws a 4:3 chart with tags that stay apart and inside it at %i px", (width) => {
      const { container } = renderChartAt(graph, width);
      if (graph.nodes.length === 0) {
        expect(container.querySelector("svg")).toBeNull();
        return;
      }
      const svg = container.querySelector("svg")!;
      const { width: boxWidth, height: boxHeight } = viewBoxSize(container);
      expect(boxWidth).toBe(width);
      expect(boxHeight).toBe(Math.round((width * 3) / 4));
      expect(Number(svg.getAttribute("width"))).toBe(boxWidth);
      expect(Number(svg.getAttribute("height"))).toBe(boxHeight);
      const tags = tagRects(container);
      expect(tags).toHaveLength(graph.nodes.length);
      const problems = tags.flatMap((tag, index) => {
        const outside =
          tag.x < -EPSILON || tag.y < -EPSILON || tag.x + tag.width > boxWidth + EPSILON ||
          tag.y + tag.height > boxHeight + EPSILON;
        return [
          ...(outside ? [`tag ${graph.nodes[index].label} outside viewBox`] : []),
          ...tags.slice(index + 1).flatMap((other, offset) =>
            rectsOverlap(tag, other)
              ? [`${graph.nodes[index].label} overlaps ${graph.nodes[index + 1 + offset].label}`]
              : []
          ),
        ];
      });
      expect(problems).toEqual([]);
    });
  });

  it("staggers the stage tags over rows when they cannot fit side by side", () => {
    const graph = buildSankey(allOutcomes());
    const rows = (width: number) => {
      const { container } = renderChartAt(graph, width);
      return new Set(tagRects(container).slice(0, 5).map((tag) => tag.y)).size;
    };
    expect(rows(1280)).toBe(1);
    expect(rows(360)).toBeGreaterThan(1);
  });

  it("keeps count pills on the busy chart apart", () => {
    const { container } = renderChartAt(buildSankey(BUSY_ENTRIES), 840);
    const pills = [...container.querySelectorAll("[data-sankey-count] rect")].map((el) => ({
      x: Number(el.getAttribute("x")),
      y: Number(el.getAttribute("y")),
      width: Number(el.getAttribute("width")),
      height: Number(el.getAttribute("height")),
    }));
    expect(pills.length).toBeGreaterThan(5);
    pills.forEach((pill, i) => {
      for (const other of pills.slice(i + 1)) expect(rectsOverlap(pill, other)).toBe(false);
    });
  });

  it("lays the chart out at 840 px when nothing has been measured", () => {
    const { container } = renderChartAt(buildSankey(BUSY_ENTRIES), 0);
    expect(viewBoxSize(container)).toEqual({ width: 840, height: 630 });
  });

  it.each(CONTAINER_WIDTHS)("keeps chart text at least 11 px in a %i px container", (width) => {
    const { container } = renderChartAt(buildSankey(BUSY_ENTRIES), width);
    const svg = container.querySelector("svg")!;
    const scale = Number(svg.getAttribute("width")) / viewBoxSize(container).width;
    expect(scale).toBe(1);
    for (const selector of [".status-chip", ".sankey-label", ".sankey-count", ".sankey-pending"]) {
      expect(fontPx(selector) * scale, selector).toBeGreaterThanOrEqual(MIN_TEXT_PX);
    }
  });

  it.each([360, 768])("squeezes a huge skipped band and a full pipeline into %i px without growing", (width) => {
    const entries = [...many(500, "s", "", "skipped"), ...allOutcomes()];
    const { layout } = layoutOf(entries, canvasAt(width));
    expect(layout.height).toBe(Math.round((width * 3) / 4));
    expectInsideCanvas(layout, width);
    for (const link of layout.links) {
      expect(Math.min(link.width, link.targetWidth), `${link.source.id}>${link.target.id}`).toBeGreaterThanOrEqual(
        1 - EPSILON
      );
    }
  });

  it.each([120, 180, 240])("fits visible nodes and bands when asked for a %i px canvas", (height) => {
    const { layout } = layoutOf(allOutcomes(), { width: 840, height });
    expect(layout.height).toBe(height);
    expectInsideCanvas(layout, 840);
    for (const node of layout.nodes) expect(node.y1 - node.y0, node.label).toBeGreaterThan(0);
    for (const link of layout.links) {
      expect(Math.min(link.width, link.targetWidth)).toBeGreaterThanOrEqual(1 - EPSILON);
    }
  });
});

describe("sankey-render", () => {
  const full = buildSankey([
    ...path("a", "", "shortlisted", "applied", "interview", "offer", "accepted"),
    ...path("b", "", "shortlisted", "applied"),
    ...path("c", "", "rejected"),
    ...path("d", "", "skipped"),
  ]);

  describe("SankeyChart rendering", () => {
    it("places the Scrape total next to its header", () => {
      const { container } = render(<SankeyChart graph={full} />);
      const scrapeTag = screen.getByText("Scrape", { exact: true }).closest("foreignObject")!;
      expect(scrapeTag.parentElement!.querySelector("text")).toHaveTextContent(/^4$/);
      expect(container.querySelector("svg")).toContainElement(scrapeTag);
    });

    it("shows a graph that holds only pending jobs", () => {
      const graph = buildSankey([{ job_id: "a", from: "interview", to: "applied" }]);
      const { container } = render(<SankeyChart graph={graph} />);
      expect(screen.queryByText(/no status changes recorded/i)).not.toBeInTheDocument();
      expect(screen.getByText("Applied", { exact: true })).toBeInTheDocument();
      expect(screen.getByText("1 open", { exact: true })).toBeInTheDocument();
      expect(container.querySelector("path[tabindex]")).toBeNull();
    });

    it("prints the pending count of a stage", () => {
      const { container } = render(<SankeyChart graph={full} />);
      const pending = [...container.querySelectorAll("[data-sankey-pending]")].map((el) => el.textContent);
      expect(pending).toEqual(["1 open"]);
    });

    it("makes stage tags transparent to pointer interaction", () => {
      const { container } = render(<SankeyChart graph={full} />);
      const tags = [...container.querySelectorAll<SVGForeignObjectElement>("foreignObject")];
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) expect(tag.style.pointerEvents).toBe("none");
    });

    it("lists every flow as text with its count", () => {
      render(<SankeyChart graph={full} />);
      const list = screen.getByRole("list", { name: /flow counts/i });
      expect([...list.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
        "Scrape to Shortlisted: 2 jobs",
        "Scrape to Rejected: 1 job",
        "Scrape to Skipped: 1 job",
        "Shortlisted to Applied: 2 jobs",
        "Applied to Interview: 1 job",
        "Interview to Offer: 1 job",
        "Offer to Accepted: 1 job",
        "Applied open: 1 job",
      ]);
    });

    it("lets the keyboard reach each band", () => {
      const { container } = render(<SankeyChart graph={full} />);
      const links = container.querySelectorAll("path[aria-label]");
      expect(links).toHaveLength(full.links.length);
      for (const link of links) {
        expect(link.getAttribute("tabindex")).toBe("0");
        expect(link.getAttribute("aria-label")).toMatch(/: \d+$/);
      }
    });
    it("labels the chart frame as a region without making it a scroll stop", () => {
      render(<SankeyChart graph={full} />);
      const region = screen.getByRole("region", { name: "Application flow" });
      expect(region).not.toHaveAttribute("tabindex");
      expect(region).toContainElement(screen.getByRole("img", { name: /application flow/i }));
    });
  });
});

describe("statistics-flow", () => {
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "Data Engineer",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-08-01",
      is_remote: "False",
      status: "applied",
      status_updated_at: "2026-08-02T00:00:00Z",
      ...overrides,
    };
  }
  
  function stubFetch(logOk: boolean, jobs = [job()]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/jobs/log")) {
          if (!logOk) return { ok: false, status: 500, json: async () => ({ error: "no" }) };
          return {
            ok: true,
            status: 200,
            json: async () => [
              { job_id: "job-1", from: "", to: "shortlisted", at: "2026-08-03T00:00:00Z" },
              { job_id: "job-1", from: "shortlisted", to: "applied", at: "2026-08-04T00:00:00Z" },
            ],
          };
        }
        return { ok: true, status: 200, json: async () => jobs };
      })
    );
  }
  
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  
  describe("Statistics flow", () => {
    it("draws the application flow from the status log", async () => {
      stubFetch(true);
      render(<StatisticsPage />);
  
      expect(await screen.findByRole("heading", { name: "Application flow" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: /application flow/i })).toBeInTheDocument();
      expect(screen.getByText("Scrape to Shortlisted: 1")).toBeInTheDocument();
      expect(screen.queryByText(/backward moves/i)).not.toBeInTheDocument();
    });
  
    it("keeps the page when the status log fails", async () => {
      stubFetch(false);
      render(<StatisticsPage />);
  
      expect(await screen.findByRole("heading", { name: "Application flow" })).toBeInTheDocument();
      expect(screen.getByText("Could not load the status log.")).toBeInTheDocument();
      expect(screen.queryByText(/no status changes recorded/i)).not.toBeInTheDocument();
      expect(screen.getByText("Total jobs")).toBeInTheDocument();
    });
  
    it("aborts its requests when the page unmounts", async () => {
      const signals: AbortSignal[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
          signals.push(init!.signal!);
          return new Promise(() => {});
        })
      );
      const { unmount } = render(<StatisticsPage />);
      expect(signals.length).toBeGreaterThan(0);
      unmount();
      for (const signal of signals) expect(signal.aborted).toBe(true);
    });
  
    it("drops the pipeline bars and counts the jobs not yet reviewed", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => ({
          ok: true,
          status: 200,
          json: async () =>
            String(input).includes("/api/jobs/log")
              ? []
              : [job(), job({ job_id: "job-2", status: "" }), job({ job_id: "job-3", status: "" })],
        }))
      );
      render(<StatisticsPage />);
  
      await screen.findByRole("heading", { name: "Application flow" });
      expect(screen.queryByRole("heading", { name: "Pipeline" })).not.toBeInTheDocument();
      const tile = screen.getByText("Not yet reviewed").closest(".stat-card")!;
      expect(tile).toHaveTextContent("2");
    });
  });
  
  it("uses the Statistics layout and summary tones", async () => {
    stubFetch(true);
    render(<StatisticsPage />);
    expect((await screen.findByText("Active")).closest(".stat-card")).toHaveClass("stat-card--applied");
    expect(screen.getByText("Remote").closest(".stat-card")).toHaveClass("stat-card--neutral");
    expect(screen.getByText("Archived").closest(".stat-card")).toHaveClass("stat-card--skipped");
    expect(screen.getByText("Total jobs").closest(".stat-card")).toHaveClass("stat-card--neutral");
    expect(screen.getByText("Not yet reviewed").closest(".stat-card")).toHaveClass("stat-card--neutral");
    expect(screen.getByRole("heading", { name: "Statistics" }).closest(".page-content")).toHaveClass("page-content--statistics");
  });
  
  it("shows how many jobs the fixed status log contributes to the flow", async () => {
    stubFetch(true, [job(), job({ job_id: "job-2" })]);
    render(<StatisticsPage />);
    expect((await screen.findByText("1 of 2 jobs")).closest(".flow-card")).toContainElement(
      screen.getByRole("heading", { name: "Application flow" }),
    );
  });
  
  it("labels the weekly review and job characteristics sections", async () => {
    stubFetch(true);
    const { container } = render(<StatisticsPage />);
    expect(await screen.findByRole("heading", { name: "Jobs reviewed per week" })).toBeInTheDocument();
    expect(container.querySelector(".timeline-track")).toBeNull();
    expect(screen.getByRole("heading", { name: "Job characteristics" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Countries" }).closest(".statistics-facet-grid")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cities" }).closest(".statistics-facet-grid")).toBeInTheDocument();
    expect(screen.getByText("Acme").closest("li")?.querySelector(".top-bar")).toHaveStyle({ width: "100%" });
  });
});
