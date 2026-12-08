import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ResumeFit } from "@/shared/ui/resume-fit";

import ResumePage from "@/app/resume/page";
import { ResumeGraph } from "@/features/resumes/ui/resume-graph";
import { OutdatedDot } from "@/features/resumes/ui/outdated-dot";
import { ResumeSheet } from "@/shared/ui/resume-sheet";
import { PAGE_BREAK } from "@/shared/lib/resumes/preview";
import { ToastProvider } from "@/shared/ui/toast";
import { ResumeViewer } from "@/shared/ui/resume-viewer";
import { FitReport } from "@/features/jobs/ui/fit-report";
import { setupUserEvent, userEvent } from "@/tests/user-event";

describe("resume-fit", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const ranking = [
    { tag: "backend", score: 62, matched: ["python", "sql"], missing: ["docker", "aws", "linux", "redis", "kafka", "nginx"] },
    { tag: "frontend", score: 20, matched: ["css"], missing: ["python"] },
  ];


  let routes: Record<string, () => ReturnType<typeof json>>;

  const fetchMock = vi.fn();


  beforeEach(() => {
    vi.clearAllMocks();
    routes = { "/api/jobs/job-1/match": () => json(200, { hasDescription: true, ranking }) };
    fetchMock.mockImplementation(async (url: string) => {
      const handler = routes[url];
      if (!handler) throw new Error(`Unexpected request: ${url}`);
      return handler();
    });
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  describe("ResumeFit drawer summary", () => {
    it("shows the best tag with its score", async () => {
      render(<ResumeFit jobId="job-1" />);
      expect(await screen.findByText(/best tag: backend/i)).toBeInTheDocument();
      expect(screen.getByRole("progressbar", { name: "Resume fit" })).toHaveValue(62);
      expect(screen.getByText("62%")).toBeInTheDocument();
    });

    it("shows up to five missing keywords from the best tag", async () => {
      render(<ResumeFit jobId="job-1" />);
      const missing = await screen.findByRole("list", { name: "Missing keywords" });
      expect(within(missing).getAllByRole("listitem").map((item) => item.textContent))
        .toEqual(["docker", "aws", "linux", "redis", "kafka"]);
    });

    it("links to the review page of the job", async () => {
      render(<ResumeFit jobId="job-1" />);
      const review = await screen.findByRole("button", { name: /open resume review/i });
      expect(review).toHaveClass("btn");
      expect(review.closest("form")).toHaveAttribute("action", "/jobs/job-1/review");
    });

    it("makes no analysis request in the drawer", async () => {
      render(<ResumeFit jobId="job-1" />);
      await screen.findByText(/best tag/i);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("shows a short note when the job has no description", async () => {
      routes["/api/jobs/job-1/match"] = () => json(200, { hasDescription: false, ranking: [] });
      render(<ResumeFit jobId="job-1" />);
      expect(await screen.findByText(/no description/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /open resume review/i })).not.toBeInTheDocument();
    });

    it("points to the Resume page when there are no resumes", async () => {
      routes["/api/jobs/job-1/match"] = () => json(200, { hasDescription: true, ranking: [] });
      render(<ResumeFit jobId="job-1" />);
      const link = await screen.findByRole("link", { name: /resume page/i });
      expect(link).toHaveAttribute("href", "/resume");
    });

    it("keeps loading inside the fit section and retries failed requests", async () => {
      routes["/api/jobs/job-1/match"] = () => json(500, {});
      render(<ResumeFit jobId="job-1" />);
      const section = screen.getByText(/Loading match/i).closest(".fit-section");
      expect(section).not.toBeNull();
      const retry = await screen.findByRole("button", { name: "Retry" });
      routes["/api/jobs/job-1/match"] = () => json(200, { hasDescription: true, ranking });
      fireEvent.click(retry);
      expect((await screen.findByText(/best tag/i)).closest(".fit-section")).toBe(section);
    });

    it("shows an error when the match call fails", async () => {
      routes["/api/jobs/job-1/match"] = () => json(500, { error: "boom" });
      render(<ResumeFit jobId="job-1" />);
      expect(await screen.findByRole("alert")).toBeInTheDocument();
    });
  });
});

describe("resume-graph-page", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

  const meta = (tag: string, over: Record<string, unknown> = {}) => ({
    tag,
    ext: "md",
    importedAt: "2026-11-02T10:00:00.000Z",
    version: 1,
    textHash: "h",
    ...over,
  });


  beforeEach(() => {
    const routes: Record<string, unknown> = {
      "/api/resumes": { resumes: [meta("backend"), meta("backend-ml", { parent: "backend" }), meta("notes")] },
      "/api/resumes/backend": { meta: meta("backend"), text: "Backend text" },
      "/api/resumes/backend-ml": { meta: meta("backend-ml"), text: "ML text" },
      "/api/resumes/notes": { meta: meta("notes"), text: "Notes text" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (!(url in routes)) throw new Error(`Unexpected request: ${url}`);
        return json(200, routes[url]);
      })
    );
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  describe("Resume fork graph view", () => {
    it("shows the graph as a column in the only library table", async () => {
      render(<ResumePage />);
      const table = await screen.findByRole("table", { name: "Resume forks" });
      expect(screen.getAllByRole("table")).toHaveLength(1);
      expect(within(table).getByRole("columnheader", { name: "Graph" })).toBeInTheDocument();
      expect(within(table).getAllByRole("row")).toHaveLength(4);
      expect(screen.queryByRole("group", { name: "View" })).not.toBeInTheDocument();
    });

    it("opens a resume when its node is clicked", async () => {
      render(<ResumePage />);
      const graph = await screen.findByRole("group", { name: "Resume forks" });
      await userEvent.click(within(graph).getByRole("button", { name: "notes" }));
      expect(await screen.findByRole("heading", { name: "notes" })).toBeInTheDocument();
      expect(within(graph).getByRole("button", { name: "notes" })).toHaveAttribute("aria-current", "true");
    });
  });
});

describe("resume-graph-view", () => {
  const items = [
    { tag: "base", importedAt: "2026-11-01T00:00:00Z", version: 1 },
    { tag: "base-ml", parent: "base", importedAt: "2026-11-02T00:00:00Z", version: 3 },
    { tag: "other", importedAt: "2026-11-03T00:00:00Z", version: 1 },
  ];


  describe("ResumeGraph", () => {
    it("shows one row for each resume, newest first, and one edge for each fork", () => {
      const { container } = render(<ResumeGraph items={items} selectedTag="base" onSelect={() => {}} />);
      const rows = within(screen.getByRole("table", { name: "Resume forks" })).getAllByRole("row").slice(1);
      expect(rows.map((row) => within(row).getByRole("button").getAttribute("aria-label"))).toEqual(["other", "base-ml", "base"]);
      expect(container.querySelectorAll("[data-graph-edge]")).toHaveLength(1);
      expect(container.querySelectorAll("[data-graph-dot]")).toHaveLength(3);
    });

    it("keeps the selected graph node aligned when sorting through the mobile control", async () => {
      const { container } = render(<ResumeGraph items={items} selectedTag="base" onSelect={() => {}} />);
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "tag:asc");
      const [, first] = within(screen.getByRole("table", { name: "Resume forks" })).getAllByRole("row");
      expect(within(first).getByRole("button", { name: "base" })).toHaveAttribute("aria-current", "true");
      expect(container.querySelector(".resume-graph-dot--selected")).toHaveAttribute("cy", "17");
    });

    it("keeps the graph column wide enough for its header when every resume is a root", () => {
      const roots = [
        { tag: "base", importedAt: "2026-11-01T00:00:00Z", version: 1 },
        { tag: "engineer", importedAt: "2026-11-02T00:00:00Z", version: 1 },
      ];
      const { container } = render(<ResumeGraph items={roots} selectedTag="base" onSelect={() => {}} />);
      const width = Number(container.querySelector("svg.resume-graph-lanes")?.getAttribute("width"));
      expect(width).toBeGreaterThanOrEqual(56);
    });

    it("shows the import date and the version in each row", () => {
      render(<ResumeGraph items={items} selectedTag="base" onSelect={() => {}} />);
      const row = screen.getByRole("button", { name: "base-ml" }).closest('[role="row"]');
      expect(row).toHaveTextContent("2 Nov");
      expect(row).toHaveTextContent("v3");
    });

    it("shows Update available only on the resumes in the outdated set", () => {
      render(<ResumeGraph items={items} selectedTag="base" outdated={new Set(["base-ml"])} onSelect={() => {}} />);
      const dot = within(screen.getByRole("button", { name: "base-ml" })).getByTitle("Update available");
      expect(dot).toBeInTheDocument();
      expect(dot).not.toHaveAttribute("role");
      expect(dot).not.toHaveAttribute("aria-label");
      expect(within(screen.getByRole("button", { name: "base" })).queryByTitle("Update available")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "base-ml" })).not.toHaveTextContent("Update available");
    });

    it("marks the selected resume", () => {
      render(<ResumeGraph items={items} selectedTag="base-ml" onSelect={() => {}} />);
      expect(screen.getByRole("button", { name: "base-ml" })).toHaveAttribute("aria-current", "true");
      expect(screen.getByRole("button", { name: "base" })).not.toHaveAttribute("aria-current");
    });

    it("selects a resume by click and by keyboard", async () => {
      const onSelect = vi.fn();
      const user = setupUserEvent();
      render(<ResumeGraph items={items} selectedTag="base" onSelect={onSelect} />);
      await user.click(screen.getByRole("button", { name: "other" }));
      expect(onSelect).toHaveBeenLastCalledWith("other");
      screen.getByRole("button", { name: "base-ml" }).focus();
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenLastCalledWith("base-ml");
    });
  });


  describe("Update dot accessibility", () => {
    it("keeps the accessible label when rendered as an image", () => {
      render(<OutdatedDot />);
      expect(screen.getByRole("img", { name: "Update available" })).toHaveAttribute("title", "Update available");
    });
  });


  describe("Update dot style", () => {
    it("draws a round dot with no text", async () => {
      const { allCss, rule } = await import("./css");
      const dot = rule(allCss, ".resume-outdated");
      expect(dot["border-radius"]).toBe("50%");
      expect(dot.width).toBe("6px");
      expect(dot.height).toBe("6px");
      expect(dot["background"]).toBe("var(--app-accent)");
      expect(allCss).toContain("--app-accent:");
      expect(dot["vertical-align"]).toBe("super");
      expect(dot["margin-left"]).toBe("2px");
    });
  });
});

describe("resume-sheet", () => {
  const TEXT = [
    "# Jane Smith",
    "",
    "jane@example.com | Melbourne",
    "",
    "## Education",
    "",
    "### Deakin University :: July 2023 – July 2025",
    "",
    "Master of Data Science",
    "",
    "*Applied machine learning*",
    "",
    "- **Award:** Winner of InnoFes 2024",
  ].join("\n");


  describe("ResumeSheet contact icons", () => {
    const text = [
      "# Jane Smith",
      "",
      "Melbourne, VIC | +61 400 000 000 | [jane@example.com](mailto:jane@example.com) | [GitHub](https://github.com/jane)",
      "",
      "## Skills",
      "",
      "Python | C++",
    ].join("\n");
    const kindsOf = (container: HTMLElement) =>
      [...container.querySelectorAll(".resume-contact-icon")].map((node) => node.getAttribute("data-kind"));

    it("puts an icon before each item of the contact line", () => {
      const { container } = render(<ResumeSheet text={text} />);
      expect(kindsOf(container)).toEqual(["location", "phone", "mail", "github"]);
    });

    it("adds no icon to an item it does not recognise", () => {
      const { container } = render(<ResumeSheet text={"# Jane\n\nMelbourne, VIC | Open to relocation"} />);
      expect(kindsOf(container)).toEqual(["location"]);
      expect(container).toHaveTextContent("Open to relocation");
    });

    it("hides the icons from screen readers", () => {
      const { container } = render(<ResumeSheet text={text} />);
      for (const node of container.querySelectorAll(".resume-contact-icon")) {
        expect(node).toHaveAttribute("aria-hidden", "true");
      }
    });
  });


  describe("ResumeSheet", () => {
    it("shows an entry heading with the dates in their own right-hand part", () => {
      render(<ResumeSheet text={TEXT} />);
      const heading = screen.getByRole("heading", { level: 3 });
      expect(within(heading).getByText("Deakin University")).toBeInTheDocument();
      expect(within(heading).getByText("July 2023 – July 2025")).toHaveClass("document-line-end");
    });

    it("shows bold and italic spans as strong and em text", () => {
      render(<ResumeSheet text={TEXT} />);
      expect(screen.getByText("Award:").tagName).toBe("STRONG");
      expect(screen.getByText("Applied machine learning").tagName).toBe("EM");
    });

    it("shows a backtick span as code text", () => {
      render(<ResumeSheet text={"Built with `numpy` daily"} />);
      expect(screen.getByText("numpy").tagName).toBe("CODE");
    });

    it.each([
      ["**", "strong"],
      ["*", "em"],
    ])("renders %s emphasis around a link", (marker, tag) => {
      render(<ResumeSheet text={`Built ${marker}[agent-skills](https://github.com/me/agent-skills/)${marker}`} />);
      const link = screen.getByRole("link", { name: "agent-skills" });
      expect(link).toHaveAttribute("href", "https://github.com/me/agent-skills/");
      expect(within(link).getByText("agent-skills", { selector: tag })).toBeInTheDocument();
    });

    it.each([
      ["**", "strong"],
      ["*", "em"],
      ["`", "code"],
    ])("renders %s formatting inside link text", (marker, tag) => {
      render(<ResumeSheet text={`See [${marker}hello${marker}](https://example.com)`} />);
      const link = screen.getByRole("link", { name: "hello" });
      expect(link).toHaveAttribute("href", "https://example.com");
      expect(within(link).getByText("hello", { selector: tag })).toBeInTheDocument();
    });

    it("splits a plain line on the separator too", () => {
      render(<ResumeSheet text={"Deakin :: 2022"} />);
      expect(screen.getByText("2022")).toHaveClass("document-line-end");
    });

    it("shows a link as a real anchor that opens in a new tab", () => {
      render(<ResumeSheet text={"[GitHub](https://github.com/example)"} />);
      const link = screen.getByRole("link", { name: "GitHub" });
      expect(link).toHaveAttribute("href", "https://github.com/example");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.getAttribute("rel")).toContain("noopener");
    });

    it("does not make an anchor from an unsafe address", () => {
      render(<ResumeSheet text={"[x](javascript:alert(1))"} />);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    });

    it("is a labelled article with no raw markup", () => {
      render(<ResumeSheet text={"**x**"} />);
      const sheet = screen.getByRole("article", { name: "Resume preview" });
      expect(sheet).not.toHaveTextContent("**");
    });
  });


  describe("ResumeSheet pages", () => {
    const line = (...parts: string[]) => parts.join("\n");

    it("starts a new page at a page break and keeps the marker out of the output", () => {
      const text = line("# Jane", "", "- Built A", "", PAGE_BREAK, "", "## Skills", "", "- Built B");
      const { container } = render(<ResumeSheet text={text} />);
      const pages = container.querySelectorAll(".resume-page");
      expect(pages).toHaveLength(2);
      expect(pages[0]).toHaveTextContent("Built A");
      expect(pages[0]).not.toHaveTextContent("Skills");
      expect(pages[1]).toHaveTextContent("Skills");
      expect(container).not.toHaveTextContent(PAGE_BREAK);
    });

    it("labels each page for assistive reading", () => {
      render(<ResumeSheet text={line("# Jane", "", PAGE_BREAK, "", "## Skills")} />);
      expect(screen.getByRole("region", { name: "Page 1" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Page 2" })).toBeInTheDocument();
    });
  });
});

describe("resume-url", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const meta = (tag: string, over: Record<string, unknown> = {}) => ({
    tag,
    ext: "txt",
    importedAt: "2026-11-02T10:00:00.000Z",
    version: 1,
    textHash: "h",
    ...over,
  });


  let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json>>;

  const fetchMock = vi.fn();


  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/resume");
    routes = {
      "GET /api/resumes": () => json(200, { resumes: [meta("alpha"), meta("beta")] }),
      "GET /api/resumes/trash": () => json(200, { entries: [] }),
      "GET /api/resumes/alpha": () => json(200, { meta: meta("alpha"), text: "Alpha text" }),
      "GET /api/resumes/beta": () => json(200, { meta: meta("beta"), text: "Beta text" }),
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const handler = routes[`${init?.method ?? "GET"} ${url}`];
      if (!handler) throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
      return handler(init);
    });
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  const row = async (tag: string) =>
    within(await screen.findByRole("group", { name: "Resume forks" })).getByRole("button", { name: tag });

  const detail = () => document.querySelector(".resume-preview") as HTMLElement;

  const renderPage = () =>
    render(
      <ToastProvider>
        <ResumePage />
      </ToastProvider>
    );

  describe("Resume Export", () => {
    it("disables Export while loading and prints the text shown in the home view", async () => {
      let complete!: (value: ReturnType<typeof json>) => void;
      fetchMock.mockImplementation((url: string, init?: RequestInit) =>
        url === "/api/resumes/alpha"
          ? new Promise((resolve) => { complete = resolve; })
          : Promise.resolve(routes[`${init?.method ?? "GET"} ${url}`]?.()));
      const print = vi.fn();
      vi.stubGlobal("print", print);
      renderPage();
      const exportButton = await within(detail()).findByRole("button", { name: "Export" });
      expect(exportButton).toBeDisabled();
      expect(detail().querySelector(".resume-detail-head > .resume-actions")?.firstElementChild).toBe(exportButton);
      complete(json(200, { meta: meta("alpha"), text: "Alpha text" }));
      expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Alpha text");
      expect(exportButton).toBeEnabled();
      fireEvent.click(exportButton);
      expect(print).toHaveBeenCalledOnce();
    });

    it("shows exactly one Export in the edit header and prints the draft preview", async () => {
      window.history.replaceState(null, "", "/resume?tag=alpha&mode=edit");
      const print = vi.fn();
      vi.stubGlobal("print", print);
      renderPage();
      const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
      fireEvent.change(editor, { target: { value: "Draft preview" } });
      const buttons = screen.getAllByRole("button", { name: "Export" });
      expect(buttons).toHaveLength(1);
      expect(detail().querySelector(".resume-detail-head > .resume-actions")?.firstElementChild).toBe(buttons[0]);
      expect(screen.getByLabelText("Resume preview")).toHaveTextContent("Draft preview");
      fireEvent.click(buttons[0]);
      expect(print).toHaveBeenCalledOnce();
    });

    it.each(["prints the frame", "opens the file"])("%s for a PDF import", async (behavior) => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("alpha", { ext: "pdf" })] });
      const open = vi.fn();
      const focus = vi.fn();
      const print = vi.fn();
      vi.stubGlobal("open", open);
      renderPage();
      const frame = await screen.findByTitle("Resume viewer");
      const exportButton = screen.getByRole("button", { name: "Export" });
      expect(exportButton).toBeDisabled();
      Object.defineProperty(frame, "contentWindow", { value: behavior === "prints the frame" ? { focus, print } : null });
      fireEvent.load(frame);
      expect(exportButton).toBeEnabled();
      fireEvent.click(exportButton);
      if (behavior === "prints the frame") {
        expect(focus).toHaveBeenCalledBefore(print);
        expect(print).toHaveBeenCalledOnce();
        expect(open).not.toHaveBeenCalled();
      } else {
        expect(open).toHaveBeenCalledWith("/api/resumes/alpha/file", "_blank", "noopener");
      }
    });
  });


  describe("resume URL per tag", () => {
    it("writes the selected tag to the URL", async () => {
      renderPage();
      await userEvent.click(await row("beta"));
      await waitFor(() => expect(window.location.search).toBe("?tag=beta"));
    });

    it("adds mode=edit while editing and removes it on Back", async () => {
      window.history.replaceState(null, "", "/resume?tag=alpha");
      renderPage();
      await userEvent.click(await within(detail()).findByRole("button", { name: "Edit" }));
      await waitFor(() => expect(window.location.search).toBe("?tag=alpha&mode=edit"));
      await userEvent.click(within(detail()).getByRole("button", { name: "Back" }));
      await waitFor(() => expect(window.location.search).toBe("?tag=alpha"));
    });

    it("opens the editor when the URL has mode=edit", async () => {
      window.history.replaceState(null, "", "/resume?tag=beta&mode=edit");
      renderPage();
      expect(await screen.findByRole("textbox", { name: "Resume text editor" })).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Resume text editor" })).not.toHaveAttribute("readonly");
    });

    it("opens a read-only view when the URL has mode=view", async () => {
      window.history.replaceState(null, "", "/resume?tag=beta&mode=view");
      renderPage();
      expect(await screen.findByRole("textbox", { name: "Resume text editor" })).toHaveAttribute("readonly");
    });

    it("ignores an unknown tag in the URL", async () => {
      window.history.replaceState(null, "", "/resume?tag=nope&mode=edit");
      renderPage();
      await row("alpha");
      expect(screen.queryByRole("textbox", { name: "Resume text editor" })).not.toBeInTheDocument();
    });
  });
});

describe("resume-viewer", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

  const fetchMock = vi.fn();


  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  describe("ResumeViewer", () => {
    it("shows a pdf in a frame that points at the file route and does not fetch text", () => {
      render(<ResumeViewer tag="backend" ext="pdf" />);
      const frame = screen.getByTitle("Resume viewer");
      expect(frame).toHaveAttribute("src", "/api/resumes/backend/file#toolbar=0&navpanes=0&view=FitH");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("shows the text, not the pdf, once the resume was edited", async () => {
      fetchMock.mockResolvedValue(json(200, { meta: { tag: "backend" }, text: "Edited text" }));
      render(<ResumeViewer tag="backend" ext="pdf" edited />);
      expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Edited text");
      expect(screen.queryByTitle("Resume viewer")).not.toBeInTheDocument();
    });

    it("holds the full viewer height while the text loads, so the page does not jump", () => {
      fetchMock.mockReturnValue(new Promise(() => undefined));
      render(<ResumeViewer tag="notes" ext="md" />);
      expect(screen.getByText("Loading…").closest(".resume-viewer")).not.toBeNull();
    });

    it("loads the text again when the revision changes", async () => {
      fetchMock.mockResolvedValue(json(200, { meta: {}, text: "First" }));
      const { rerender } = render(<ResumeViewer tag="notes" ext="md" revision={0} />);
      await screen.findByText("First");
      fetchMock.mockResolvedValue(json(200, { meta: {}, text: "Second" }));
      rerender(<ResumeViewer tag="notes" ext="md" revision={1} />);
      expect(await screen.findByText("Second")).toBeInTheDocument();
    });

    it("shows the text of a non-pdf resume", async () => {
      fetchMock.mockResolvedValue(json(200, { meta: { tag: "notes" }, text: "Python and SQL" }));
      render(<ResumeViewer tag="notes" ext="md" />);
      expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Python and SQL");
      expect(fetchMock).toHaveBeenCalledWith("/api/resumes/notes");
    });

    it("shows a short error when the text cannot be loaded", async () => {
      fetchMock.mockResolvedValue(json(404, { error: "Resume not found" }));
      render(<ResumeViewer tag="notes" ext="txt" />);
      expect(await screen.findByRole("alert")).toHaveTextContent(/could not be opened/i);
    });

    it("loads the new text when the tag changes", async () => {
      fetchMock.mockImplementation(async (url: string) =>
        json(200, { meta: {}, text: url.endsWith("/a") ? "Alpha text" : "Beta text" })
      );
      const { rerender } = render(<ResumeViewer tag="a" ext="txt" />);
      expect(await screen.findByText("Alpha text")).toBeInTheDocument();
      rerender(<ResumeViewer tag="b" ext="txt" />);
      expect(await screen.findByText("Beta text")).toBeInTheDocument();
    });
  });
});

describe("fit-report", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const ranking = [
    { tag: "backend", score: 62, matched: ["python", "sql"], missing: ["docker"] },
    { tag: "frontend", score: 20, matched: ["css"], missing: ["python"] },
  ];


  let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json>>;

  const fetchMock = vi.fn();



  beforeEach(() => {
    vi.clearAllMocks();
    routes = {
      "GET /api/jobs/job-1/match": () => json(200, { hasDescription: true, ranking }),
      "GET /api/jobs/job-1/submitted": () => json(200, { submitted: null, changed: false }),
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const handler = routes[key];
      if (!handler) throw new Error(`Unexpected request: ${key}`);
      return handler(init);
    });
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  const calls = (key: string) => fetchMock.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key);


  describe("FitReport keyword match", () => {
    it("shows the score of the chosen tag with matched and missing words", async () => {
      render(<FitReport jobId="job-1" tag="backend" />);
      expect(await screen.findByText(/keyword match/i)).toHaveTextContent("62%");
      expect(screen.getByText(/matched:/i)).toHaveTextContent("python, sql");
      expect(screen.getByText(/missing:/i)).toHaveTextContent("docker");
    });

    it("shows a short note when the job has no description", async () => {
      routes["GET /api/jobs/job-1/match"] = () => json(200, { hasDescription: false, ranking: [] });
      render(<FitReport jobId="job-1" tag="backend" />);
      expect(await screen.findByText(/no description/i)).toBeInTheDocument();
    });

    it("shows an error when the match call fails", async () => {
      routes["GET /api/jobs/job-1/match"] = () => json(500, { error: "boom" });
      render(<FitReport jobId="job-1" tag="backend" />);
      expect(await screen.findByRole("alert")).toBeInTheDocument();
    });

  });


  describe("FitReport submitted record", () => {
    it("records the tag when the user ticks the box", async () => {
      routes["PUT /api/jobs/job-1/submitted"] = () =>
        json(200, { submitted: { tag: "backend", version: 1, textHash: "h", at: "2026-11-03T00:00:00.000Z" }, changed: false });
      render(<FitReport jobId="job-1" tag="backend" />);
      const box = await screen.findByRole("checkbox", { name: "Submitted with this resume" });
      expect(box).not.toBeChecked();
      await userEvent.click(box);
      await waitFor(() => expect(box).toBeChecked());
      expect(JSON.parse(calls("PUT /api/jobs/job-1/submitted")[0][1].body)).toEqual({ tag: "backend" });
    });

    it("clears the record when the user unticks the box", async () => {
      routes["GET /api/jobs/job-1/submitted"] = () =>
        json(200, { submitted: { tag: "backend", version: 1, textHash: "h", at: "t" }, changed: false });
      routes["PUT /api/jobs/job-1/submitted"] = () => json(200, { submitted: null, changed: false });
      render(<FitReport jobId="job-1" tag="backend" />);
      const box = await screen.findByRole("checkbox", { name: "Submitted with this resume" });
      await waitFor(() => expect(box).toBeChecked());
      await userEvent.click(box);
      await waitFor(() => expect(box).not.toBeChecked());
      expect(JSON.parse(calls("PUT /api/jobs/job-1/submitted")[0][1].body)).toEqual({ tag: null });
    });

    it("says which other resume was submitted", async () => {
      routes["GET /api/jobs/job-1/submitted"] = () =>
        json(200, { submitted: { tag: "frontend", version: 1, textHash: "h", at: "t" }, changed: false });
      render(<FitReport jobId="job-1" tag="backend" />);
      expect(await screen.findByText(/submitted with resume frontend/i)).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Submitted with this resume" })).not.toBeChecked();
    });

    it("warns when the resume changed after the submission", async () => {
      routes["GET /api/jobs/job-1/submitted"] = () =>
        json(200, { submitted: { tag: "backend", version: 1, textHash: "h", at: "t" }, changed: true });
      render(<FitReport jobId="job-1" tag="backend" />);
      expect(await screen.findByText(/resume changed after you submitted/i)).toBeInTheDocument();
    });

    it("checks the box when the submitted record is a snapshot of the chosen resume", async () => {
      routes["GET /api/jobs/job-1/submitted"] = () =>
        json(200, { submitted: { tag: "backend-v1", version: 1, textHash: "h", at: "t" }, changed: false });
      render(<FitReport jobId="job-1" tag="backend" />);
      const box = await screen.findByRole("checkbox", { name: "Submitted with this resume" });
      await waitFor(() => expect(box).toBeChecked());
      expect(screen.queryByText(/submitted with resume/i)).not.toBeInTheDocument();
    });
  });
});

describe("fit-report-ui", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const manyMatched = Array.from({ length: 15 }, (_, i) => `term-${i + 1}`);


  let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json> | Promise<ReturnType<typeof json>>>;

  const fetchMock = vi.fn();



  beforeEach(() => {
    vi.clearAllMocks();
    routes = {
      "GET /api/jobs/job-1/match": () =>
        json(200, {
          hasDescription: true,
          ranking: [{ tag: "backend", score: 62, matched: manyMatched, missing: ["docker"] }],
        }),
      "GET /api/jobs/job-1/submitted": () => json(200, { submitted: null, changed: false }),
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const handler = routes[key];
      if (!handler) throw new Error(`Unexpected request: ${key}`);
      return handler(init);
    });
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  describe("FitReport UI improvements", () => {
    it("reserves loading space for match and renders a progressbar with Show all toggle past 12 terms", async () => {
      let resolveMatch!: (v: ReturnType<typeof json>) => void;
      routes["GET /api/jobs/job-1/match"] = () =>
        new Promise((res) => {
          resolveMatch = res;
        });
      const { container } = render(<FitReport jobId="job-1" tag="backend" />);
      expect(container.querySelector(".fit-match--loading")).not.toBeNull();

      resolveMatch(
        json(200, {
          hasDescription: true,
          ranking: [{ tag: "backend", score: 62, matched: manyMatched, missing: ["docker"] }],
        })
      );

      const bar = await screen.findByRole("progressbar", { name: /keyword match/i });
      expect(bar).toHaveAttribute("aria-valuenow", "62");
      expect(screen.queryByText("term-15")).not.toBeInTheDocument();

      const toggle = screen.getByRole("button", { name: /show all \(15\)/i });
      await userEvent.click(toggle);
      expect(screen.getByText("term-15")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
    });

    it("shows only Keyword match and Submitted without requesting an analysis", async () => {
      render(<FitReport jobId="job-1" tag="backend" />);
      await screen.findByRole("progressbar", { name: "Keyword match" });
      const h2s = screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent);
      expect(h2s).toEqual(["Keyword match 62%", "Submitted"]);
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        "/api/jobs/job-1/match",
        "/api/jobs/job-1/submitted",
      ]);
    });

    it("disables Submitted checkbox during PUT, shows v<version> when locked, and shows error on GET failure", async () => {
      let resolvePut!: (v: ReturnType<typeof json>) => void;
      routes["PUT /api/jobs/job-1/submitted"] = () =>
        new Promise((res) => {
          resolvePut = res;
        });

      const { rerender } = render(<FitReport jobId="job-1" tag="backend" />);
      const box = await screen.findByRole("checkbox", { name: "Submitted with this resume" });
      await userEvent.click(box);
      expect(box).toBeDisabled();

      resolvePut(
        json(200, { submitted: { tag: "backend-v2", version: 2, textHash: "h", at: "t" }, changed: false })
      );
      await waitFor(() => expect(box).toBeEnabled());
      expect(screen.getByText("v2")).toBeInTheDocument();

      routes["GET /api/jobs/job-2/submitted"] = () => json(500, { error: "fail" });
      routes["GET /api/jobs/job-2/match"] = () => json(200, { hasDescription: false, ranking: [] });

      rerender(<FitReport jobId="job-2" tag="backend" />);
      expect(await screen.findByRole("alert")).toHaveTextContent(/could not load the submitted record/i);
      expect(screen.queryByRole("checkbox", { name: "Submitted with this resume" })).not.toBeInTheDocument();
    });
  });
});
