import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ApplicationsPage from "@/app/applications/page";

import { renderToString } from "react-dom/server";
import { TableView } from "@/features/applications/ui/table-view";
import type { Job } from "@/server/csv";
import type { StatusLogEntry } from "@/server/status-log";
import { GanttView } from "@/features/applications/ui/gantt-view";
import type { GanttData } from "@/features/applications/lib/gantt";
import { KanbanView } from "@/features/applications/ui/kanban-view";
import { COLUMNS } from "@/shared/lib/applications-types";
import ArchivedPage from "@/app/archived/page";
import { ToastProvider } from "@/shared/ui/toast";
import { setupUserEvent, userEvent } from "@/tests/user-event";

describe("applications-archive", () => {
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "Applied Job",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-08-01",
      is_remote: "False",
      status: "applied",
      status_updated_at: "2026-09-01T00:00:00Z",
      ...overrides,
    };
  }
  
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [
          job(),
          job({ job_id: "job-2", title: "Skipped Job", status: "skipped" }),
        ],
      }))
    );
  });
  
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });
  
  describe("Applications page", () => {
    it("does not show skipped jobs", async () => {
      render(<ApplicationsPage />);
  
      expect(await screen.findByText("Applied Job")).toBeInTheDocument();
      expect(screen.queryByText("Skipped Job")).not.toBeInTheDocument();
    });
  
    it("does not show skipped jobs in the Gantt view", async () => {
      window.localStorage.setItem("applications_view", "gantt");
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          if (String(input).includes("/api/jobs/log")) {
            return {
              ok: true,
              status: 200,
              json: async () => [
                { job_id: "job-1", from: "", to: "applied", at: "2026-09-01T00:00:00Z" },
                { job_id: "job-2", from: "", to: "skipped", at: "2026-09-01T00:00:00Z" },
              ],
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => [
              job(),
              job({ job_id: "job-2", title: "Skipped Job", status: "skipped" }),
            ],
          };
        })
      );
  
      render(<ApplicationsPage />);
  
      await screen.findByRole("region", { name: "Status history by job" });
      expect(screen.getByText("Applied Job")).toBeInTheDocument();
      expect(screen.queryByText("Skipped Job")).not.toBeInTheDocument();
    });
  });
  
  describe("Applications archive", () => {
    it("shows accepted and rejected jobs in one archive section", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => [
            job(),
            job({ job_id: "job-3", title: "Accepted Job", status: "accepted" }),
            job({ job_id: "job-4", title: "Rejected Job", status: "rejected" }),
          ],
        }))
      );
  
      render(<ApplicationsPage />);
  
      const archive = await screen.findByRole("group", { name: "Archived applications" });
      expect(within(archive).getByText("Accepted Job")).toBeInTheDocument();
      expect(within(archive).getByText("Rejected Job")).toBeInTheDocument();
      expect(screen.getByText("Archive")).toBeInTheDocument();
      expect(document.querySelector(".applications-summary")).toHaveTextContent("1 active application, 1 accepted, 1 rejected");
    });
  });
});

describe("applications-dialog", () => {
  const job = {
    job_id: "job-1",
    title: "Applied Job",
    company: "Acme",
    location: "Sydney, Australia",
    job_url: "https://example.com/job-1",
    date_posted: "2026-08-01",
    is_remote: "False",
    status: "applied",
    status_updated_at: "2026-09-01T00:00:00Z",
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [job] })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe("Applications job dialog", () => {
    it("opens the summary dialog from a card title instead of leaving the page", async () => {
      render(<ApplicationsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Applied Job" }));
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveTextContent("Acme");
    });

    it("closes with Escape and returns focus to the title", async () => {
      render(<ApplicationsPage />);
      const title = await screen.findByRole("button", { name: "Applied Job" });
      await userEvent.click(title);
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await vi.waitFor(() => expect(title).toHaveFocus());
    });

    it("opens from the table view", async () => {
      window.localStorage.setItem("applications_view", "table");
      render(<ApplicationsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Applied Job" }));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("opens the shared dialog from a Gantt job title and restores focus on close", async () => {
      window.localStorage.setItem("applications_view", "gantt");
      vi.stubGlobal("fetch", vi.fn(async (url: string) =>
        Response.json(url === "/api/jobs/log" ? [] : [{ ...job, status_updated_at: new Date().toISOString() }]),
      ));
      render(<ApplicationsPage />);
      const title = await screen.findByRole("button", { name: "Applied Job" });
      await userEvent.click(title);
      expect(screen.getByRole("dialog")).toHaveTextContent("Acme");
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await waitFor(() => expect(title).toHaveFocus());
    });

    it("groups the mobile table metadata in display order", async () => {
      window.localStorage.setItem("applications_view", "table");
      vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/jobs/log" ? [] : [job])));
      render(<ApplicationsPage />);
      expect(await screen.findByText("Location: Sydney · Applied: — · Salary: —")).toBeInTheDocument();
    });
  });
});

describe("applications-loading", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("does not select Kanban before restoring the saved view", async () => {
    localStorage.setItem("applications_view", "table");
    expect(renderToString(<ApplicationsPage />)).not.toContain('aria-pressed="true"');
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    render(<ApplicationsPage />);
    expect(screen.getByRole("button", { name: "Table" })).toHaveAttribute("aria-pressed", "true");
    await screen.findByText("No applications yet.");
  });

  it("loads the Gantt log once when the jobs request finishes", async () => {
    localStorage.setItem("applications_view", "gantt");
    let resolveJobs: (response: Response) => void = () => {};
    const jobs = new Promise<Response>((resolve) => { resolveJobs = resolve; });
    const fetchMock = vi.fn((url: string) => url === "/api/jobs" ? jobs : Promise.resolve(Response.json([])));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => { render(<ApplicationsPage />); });
    await act(async () => { resolveJobs(Response.json([])); });
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/jobs/log")).toHaveLength(1);
  });

  it("offers a retry when applications cannot load", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 })).mockImplementation(async () => Response.json([])));
    render(<ApplicationsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load applications");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No applications yet.")).toBeInTheDocument();
  });
});

describe("applications-page-ui", () => {
  const jobs = [
    {
      job_id: "job-1",
      title: "Frontend Engineer",
      company: "Acme",
      location: "Melbourne, Victoria, Australia",
      region: "Victoria",
      date_posted: "2026-08-01",
      is_remote: "False",
      status: "applied",
      status_updated_at: "2026-09-05T10:00:00Z",
    },
    {
      job_id: "job-2",
      title: "Backend Engineer",
      company: "Beta",
      location: "Sydney, New South Wales, Australia",
      region: "New South Wales",
      date_posted: "2026-08-02",
      is_remote: "False",
      status: "accepted",
      status_updated_at: "2026-09-10T10:00:00Z",
    },
  ];

  const logEntries = [
    { job_id: "job-1", from: "shortlisted", to: "applied", at: "2026-09-05T10:00:00Z" },
  ];

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/jobs/log")) {
          return { ok: true, status: 200, json: async () => logEntries };
        }
        return { ok: true, status: 200, json: async () => jobs };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  describe("Applications page header UI", () => {
    it("renders emphasized summary numbers inline with muted labels", async () => {
      const { container } = render(<ApplicationsPage />);
      await screen.findByText("Frontend Engineer");

      const summary = container.querySelector(".applications-summary");
      expect(summary).not.toBeNull();
      expect(summary).toHaveTextContent("1 active application, 1 accepted, 0 rejected");
      const values = Array.from(summary!.querySelectorAll(".applications-summary-value")).map((el) => el.textContent);
      expect(values).toEqual(["1", "1", "0"]);
    });

    it("updates aria-pressed on the view switcher", async () => {
      render(<ApplicationsPage />);
      await screen.findByText("Frontend Engineer");

      const kanban = screen.getByRole("button", { name: "Kanban" });
      const table = screen.getByRole("button", { name: "Table" });
      const gantt = screen.getByRole("button", { name: "Gantt" });

      expect(kanban).toHaveAttribute("aria-pressed", "true");
      expect(table).toHaveAttribute("aria-pressed", "false");

      await userEvent.click(table);
      expect(table).toHaveAttribute("aria-pressed", "true");
      expect(kanban).toHaveAttribute("aria-pressed", "false");

      const row = (await screen.findByText("Frontend Engineer")).closest("tr")!;
      expect(await within(row).findByRole("cell", { name: "5 Sep" })).toBeInTheDocument();

      await userEvent.click(gantt);
      expect(gantt).toHaveAttribute("aria-pressed", "true");
    });
  });
});

describe("applications-table", () => {
  function job(id: string, status: string, extra: Record<string, string> = {}): Job {
    return {
      job_id: id,
      title: `Title ${id}`,
      company: `Co ${id}`,
      location: "Sydney, Australia",
      date_posted: "2026-09-01",
      status,
      first_seen_at: "2026-09-02T00:00:00Z",
      last_seen_at: "2026-09-02T00:00:00Z",
      closed_at: "",
      ...extra,
    } as unknown as Job;
  }

  function setup(
    jobs: Job[],
    onChange = vi.fn(),
    crawlAt: number | null = null,
    logEntries: StatusLogEntry[] = []
  ) {
    render(
      <TableView
        jobs={jobs}
        logEntries={logEntries}
        crawlAt={crawlAt}
        pending={new Set()}
        onChange={onChange}
        onOpen={() => {}}
      />
    );
    return onChange;
  }

  describe("Applications table", () => {
    it("uses Applied instead of Posted and keeps Status separate from Actions", () => {
      setup([job("a", "applied")]);
      for (const name of ["Title", "Company", "Location", "Applied", "Salary", "Status"]) {
        expect(screen.getByRole("button", { name })).toBeInTheDocument();
      }
      expect(screen.queryByRole("button", { name: "Posted" })).not.toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
    });

    it("shows the last Applied date from the status log with ISO dateTime and em-dash when missing", () => {
      const entries: StatusLogEntry[] = [
        { job_id: "a", from: "", to: "shortlisted", at: "2026-09-01T08:00:00Z" },
        { job_id: "a", from: "shortlisted", to: "applied", at: "2026-09-04T08:00:00Z" },
        { job_id: "a", from: "shortlisted", to: "applied", at: "2026-09-09T12:00:00Z" },
        { job_id: "b", from: "", to: "shortlisted", at: "2026-09-02T08:00:00Z" },
      ];
      setup([job("a", "interview"), job("b", "shortlisted")], vi.fn(), null, entries);

      const rowA = screen.getByText("Title a").closest("tr")!;
      const timeEl = rowA.querySelector('td[data-label="Applied"] time');
      expect(timeEl).not.toBeNull();
      expect(timeEl).toHaveAttribute("dateTime", "2026-09-09T12:00:00Z");
      expect(timeEl).toHaveTextContent("9 Sep");

      const rowB = screen.getByText("Title b").closest("tr")!;
      expect(rowB.querySelector('td[data-label="Applied"]')).toHaveTextContent("—");
    });

    it("sorts by Applied using ISO value with missing values last in both directions", async () => {
      const entries: StatusLogEntry[] = [
        { job_id: "early", from: "shortlisted", to: "applied", at: "2026-09-03T10:00:00Z" },
        { job_id: "late", from: "shortlisted", to: "applied", at: "2026-09-12T10:00:00Z" },
      ];
      setup(
        [job("missing", "shortlisted"), job("early", "applied"), job("late", "interview")],
        vi.fn(),
        null,
        entries
      );

      const rowTitles = () =>
        screen
          .getAllByRole("row")
          .slice(1)
          .map((r) => within(r).getByRole("button", { name: /^Title / }).textContent);

      expect(rowTitles()).toEqual(["Title late", "Title early", "Title missing"]);

      await userEvent.click(screen.getByRole("button", { name: "Applied" }));
      expect(rowTitles()).toEqual(["Title early", "Title late", "Title missing"]);

      await userEvent.click(screen.getByRole("button", { name: "Applied" }));
      expect(rowTitles()).toEqual(["Title late", "Title early", "Title missing"]);
    });

    it("uses compact salary, short location, and no title attribute on truncated cells", () => {
      setup([
        job("a", "applied", {
          title: "Senior Principal Software Engineer",
          company: "Very Long Company Pty Ltd",
          location: "Melbourne, Australia",
          region: "Victoria",
          min_amount: "120000",
          max_amount: "150000",
          currency: "AUD",
          interval: "yearly",
        }),
      ]);
      const titleBtn = screen.getByRole("button", { name: "Senior Principal Software Engineer" });
      expect(titleBtn).not.toHaveAttribute("title");
      const row = titleBtn.closest("tr")!;
      expect(row.querySelector(".job-company-cell")).not.toHaveAttribute("title");
      expect(within(row).getByText("Melbourne, VIC")).toBeInTheDocument();
      expect(within(row).getByText("A$120k–150k/yr")).toBeInTheDocument();
    });

    it("shows the next stage name as the action and moves the job on click", async () => {
      const onChange = setup([job("a", "applied")]);
      await userEvent.click(screen.getByRole("button", { name: "Interview" }));
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ job_id: "a" }), "interview");
    });

    it("offers Accept and Reject at the offer stage and keeps the menu", async () => {
      const onChange = setup([job("a", "offer")]);
      expect(screen.queryByRole("button", { name: /^(Apply|Interview|Offer)$/ })).not.toBeInTheDocument();
      const row = screen.getByText("Title a").closest("tr")!;
      expect(within(row).getByRole("button", { name: /^Status of/ })).toBeInTheDocument();
      await userEvent.click(within(row).getByRole("button", { name: "Accept" }));
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ job_id: "a" }), "accepted");
      await userEvent.click(within(row).getByRole("button", { name: "Reject" }));
      expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ job_id: "a" }), "rejected");
    });

    it("colours each action like the chip of the stage it moves to", () => {
      for (const [from, labels] of [
        ["shortlisted", { Apply: "applied" }],
        ["applied", { Interview: "interview" }],
        ["interview", { Offer: "offer" }],
        ["offer", { Accept: "accepted", Reject: "rejected" }],
      ] as const) {
        const { unmount } = render(<TableView jobs={[job("a", from)]} crawlAt={null} pending={new Set()} onChange={vi.fn()} onOpen={() => {}} />);
        for (const [label, target] of Object.entries(labels)) {
          expect(screen.getByRole("button", { name: label })).toHaveClass(`status-chip--${target}`);
        }
        unmount();
      }
    });

    it("shows no stage button for an accepted job", () => {
      setup([job("a", "accepted")]);
      const row = screen.getByText("Title a").closest("tr")!;
      expect(within(row).queryByRole("button", { name: /^(Apply|Interview|Offer|Accept|Reject)$/ })).not.toBeInTheDocument();
    });

    it("sorts by a column header", async () => {
      setup([job("a", "applied", { company: "Beta" }), job("b", "applied", { company: "Alpha" })]);
      await userEvent.click(screen.getByRole("button", { name: "Company" }));
      const rows = screen.getAllByRole("row").slice(1);
      expect(within(rows[0]).getByText("Alpha")).toBeInTheDocument();
    });

    it("marks a job New with the shared rule", () => {
      setup([job("a", "applied")], vi.fn(), Date.parse("2026-09-02T00:00:00Z"));
      expect(screen.getByRole("img", { name: "New" })).toBeInTheDocument();
    });

    it("provides a compact Sort select with desktop keys and a direction toggle", async () => {
      setup([
        job("a", "applied", { company: "Beta" }),
        job("b", "applied", { company: "Alpha" }),
      ]);
      const select = screen.getByRole("combobox", { name: "Sort by" }) as HTMLSelectElement;
      expect(Array.from(select.options).map((o) => o.text)).toEqual([
        "Title",
        "Company",
        "Location",
        "Applied",
        "Salary",
        "Status",
      ]);

      await userEvent.selectOptions(select, "company");
      const firstRowCompanies = () =>
        screen
          .getAllByRole("row")
          .slice(1)
          .map((r) => r.querySelector(".job-company-cell")?.textContent);

      expect(firstRowCompanies()).toEqual(["Alpha", "Beta"]);

      const dirToggle = screen.getByRole("button", { name: /Sort (ascending|descending)/i });
      await userEvent.click(dirToggle);
      expect(firstRowCompanies()).toEqual(["Beta", "Alpha"]);
    });
  });
});

describe("gantt-view", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const T = (day: number) => Date.UTC(2026, 8, day);

  function makeData(segments: GanttData["rows"][number]["segments"]): GanttData {
    return {
      rows: [
        {
          job_id: "j1",
          title: "Staff Engineer",
          company: "Acme Corp",
          segments,
          lastActivity: segments[segments.length - 1].start,
        },
      ],
      min: Math.min(...segments.map((s) => s.start)),
      max: Math.max(...segments.map((s) => s.end)),
    };
  }

  describe("GanttView refinements", () => {
    it("shows the Today marker and label when now falls inside the visible range", () => {
      const data = makeData([
        { status: "shortlisted", start: T(1), end: T(10) },
        { status: "applied", start: T(10), end: T(20) },
      ]);
      const { container } = render(<GanttView onOpen={vi.fn()} data={data} now={T(15)} />);

      expect(screen.getByText("Today")).toBeInTheDocument();
      expect(container.querySelector(".gantt-today-line")).not.toBeNull();
    });

    it("anchors the Today label inside the right edge of the timeline", () => {
      const data = makeData([{ status: "applied", start: T(1), end: T(20) }]);
      render(<GanttView onOpen={vi.fn()} data={data} now={T(20)} />);
      expect(screen.getByText("Today")).toHaveStyle({ left: "100%", translate: "-100%" });
    });

    it("omits the Today marker when now is outside the visible range", () => {
      const data = makeData([{ status: "applied", start: T(10), end: T(20) }]);

      const before = render(<GanttView onOpen={vi.fn()} data={data} now={T(1)} />);
      expect(screen.queryByText("Today")).not.toBeInTheDocument();
      expect(before.container.querySelector(".gantt-today-line")).toBeNull();
      before.unmount();

      const after = render(<GanttView onOpen={vi.fn()} data={data} now={T(20) + 5 * DAY_MS} />);
      expect(screen.queryByText("Today")).not.toBeInTheDocument();
      expect(after.container.querySelector(".gantt-today-line")).toBeNull();
    });

    it("shows the status label inside wide bars and nothing inside narrow bars", () => {
      const data = makeData([
        { status: "shortlisted", start: T(1), end: T(2) },
        { status: "applied", start: T(2), end: T(20) },
      ]);
      render(<GanttView onOpen={vi.fn()} data={data} now={T(15)} />);

      const bars = screen.getAllByRole("img");
      expect(bars).toHaveLength(2);
      expect(bars[0]).toHaveTextContent("");
      expect(bars[1]).toHaveTextContent("Applied");
      expect(bars[0]).not.toHaveAttribute("title");
      expect(bars[1]).not.toHaveAttribute("title");
    });

    it("keeps the two-line job column with title over company", () => {
      const data = makeData([{ status: "applied", start: T(1), end: T(10) }]);
      const { container } = render(<GanttView onOpen={vi.fn()} data={data} now={T(5)} />);
      expect(container.querySelector(".gantt-title")).toHaveTextContent("Staff Engineer");
      expect(container.querySelector(".gantt-company")).toHaveTextContent("Acme Corp");
    });

    it("does not set a fixed pixel width on the gantt container", () => {
      const data = makeData([{ status: "applied", start: T(1), end: T(20) }]);
      const { container } = render(<GanttView onOpen={vi.fn()} data={data} now={T(15)} />);
      const grid = container.querySelector(".gantt-grid") as HTMLElement;
      expect(grid).not.toBeNull();
      expect(grid.style.getPropertyValue("--gantt-width")).toBe("");
      expect(grid.style.width).toBe("");
    });

    it("defaults to 90d range and switches between 30d, 90d and All", async () => {
      const end = Date.UTC(2026, 8, 100);
      const data: GanttData = {
        rows: [
          {
            job_id: "recent",
            title: "Recent Role",
            company: "Acme",
            segments: [{ status: "applied", start: end - 10 * DAY_MS, end }],
            lastActivity: end - 10 * DAY_MS,
          },
          {
            job_id: "older",
            title: "Older Role",
            company: "Beta",
            segments: [{ status: "shortlisted", start: end - 50 * DAY_MS, end: end - 40 * DAY_MS }],
            lastActivity: end - 50 * DAY_MS,
          },
          {
            job_id: "ancient",
            title: "Ancient Role",
            company: "Gamma",
            segments: [{ status: "rejected", start: end - 140 * DAY_MS, end: end - 110 * DAY_MS }],
            lastActivity: end - 140 * DAY_MS,
          },
        ],
        min: end - 140 * DAY_MS,
        max: end,
      };
      render(<GanttView onOpen={vi.fn()} data={data} now={end} />);

      const chip30 = screen.getByRole("button", { name: "30d" });
      const chip90 = screen.getByRole("button", { name: "90d" });
      const chipAll = screen.getByRole("button", { name: "All" });

      expect(chip90).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Recent Role")).toBeInTheDocument();
      expect(screen.getByText("Older Role")).toBeInTheDocument();
      expect(screen.queryByText("Ancient Role")).not.toBeInTheDocument();

      await userEvent.click(chip30);
      expect(chip30).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Recent Role")).toBeInTheDocument();
      expect(screen.queryByText("Older Role")).not.toBeInTheDocument();

      await userEvent.click(chipAll);
      expect(chipAll).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Ancient Role")).toBeInTheDocument();
    });
  });
});

describe("kanban-view", () => {
  function job(id: string, status: Job["status"]): Job {
    return { job_id: id, title: `Title ${id}`, company: `Co ${id}`, status } as Job;
  }

  function byStatus(jobs: Job[]) {
    const out = Object.fromEntries(COLUMNS.map((c) => [c, [] as Job[]])) as Record<(typeof COLUMNS)[number], Job[]>;
    for (const j of jobs) out[j.status as (typeof COLUMNS)[number]].push(j);
    return out;
  }

  function transfer() {
    const data = new Map<string, string>();
    return { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", dropEffect: "", effectAllowed: "" };
  }

  function drag(target: Element, type: "dragStart" | "dragOver" | "dragLeave" | "dragEnd" | "drop", dataTransfer: ReturnType<typeof transfer>) {
    fireEvent(target, Object.assign(createEvent[type](target), { dataTransfer }));
  }

  function setup() {
    const onChange = vi.fn();
    const view = render(
      <KanbanView
        byStatus={byStatus([job("a", "shortlisted"), job("b", "applied")])}
        pending={new Set()}
        onChange={onChange}
        onOpen={() => {}}
      />
    );
    const card = view.container.querySelector('[data-job-id="a"]')!;
    const column = (name: RegExp) => screen.getByRole("region", { name });
    return { card, column, onChange, view };
  }

  describe("KanbanView drop cue", () => {
    it("shows no drop box until a card is dragged over another column", () => {
      const { view } = setup();
      expect(view.container.querySelector("[data-drop-slot]")).toBeNull();
    });

    it("shows one empty box at the bottom of the column under the card, and not in the source column", () => {
      const { card, column } = setup();
      const dt = transfer();
      drag(card, "dragStart", dt);
      drag(column(/^Applied/), "dragOver", dt);
      const slot = column(/^Applied/).querySelector("[data-drop-slot]");
      expect(slot).not.toBeNull();
      expect(column(/^Applied/).querySelector(".kanban-cards")!.lastElementChild).toBe(slot);
      expect(column(/^Applied/).querySelector(".kanban-cards")!.classList).toContain("kanban-cards--over");
      drag(column(/^Shortlisted/), "dragOver", dt);
      expect(column(/^Shortlisted/).querySelector("[data-drop-slot]")).toBeNull();
    });

    it("dims the dragged card and clears every cue when the drag ends", () => {
      const { card, column, view } = setup();
      const dt = transfer();
      drag(card, "dragStart", dt);
      expect(card).toHaveClass("job-card--dragging");
      drag(column(/^Applied/), "dragOver", dt);
      drag(card, "dragEnd", dt);
      expect(card).not.toHaveClass("job-card--dragging");
      expect(view.container.querySelector("[data-drop-slot]")).toBeNull();
    });

    it("changes the status on drop and clears the cue", () => {
      const { card, column, onChange, view } = setup();
      const dt = transfer();
      drag(card, "dragStart", dt);
      drag(column(/^Applied/), "dragOver", dt);
      drag(column(/^Applied/), "drop", dt);
      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ job_id: "a" }), "applied");
      expect(view.container.querySelector("[data-drop-slot]")).toBeNull();
    });
  });

  describe("KanbanView collapsible sections", () => {
    it("opens only the first non-empty status section by default and toggles on click", async () => {
      render(
        <KanbanView
          byStatus={byStatus([job("b", "applied"), job("c", "interview")])}
          pending={new Set()}
          onChange={vi.fn()}
          onOpen={() => {}}
        />
      );

      const shortlistedToggle = within(screen.getByRole("region", { name: /^Shortlisted, 0$/ })).getByRole("button", { name: /Shortlisted/ });
      const appliedToggle = within(screen.getByRole("region", { name: /^Applied, 1$/ })).getByRole("button", { name: /Applied/ });
      const interviewToggle = within(screen.getByRole("region", { name: /^Interview, 1$/ })).getByRole("button", { name: /Interview/ });

      expect(shortlistedToggle).toHaveAttribute("aria-expanded", "false");
      expect(appliedToggle).toHaveAttribute("aria-expanded", "true");
      expect(interviewToggle).toHaveAttribute("aria-expanded", "false");

      await userEvent.click(interviewToggle);
      expect(interviewToggle).toHaveAttribute("aria-expanded", "true");

      await userEvent.click(appliedToggle);
      expect(appliedToggle).toHaveAttribute("aria-expanded", "false");
    });
  });
});

describe("archived-page", () => {
  const THIS_YEAR = new Date().getFullYear();
  const PRIOR_YEAR = THIS_YEAR - 1;

  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "Data Engineer",
      company: "Acme",
      location: "Sydney, Australia",
      region: "",
      date_posted: `${THIS_YEAR}-08-01`,
      job_url: "https://example.com/job/1",
      is_remote: "False",
      status: "skipped",
      status_updated_at: `${THIS_YEAR}-09-01T00:00:00Z`,
      ...overrides,
    };
  }

  let jobs: ReturnType<typeof job>[] = [];

  function renderArchived() {
    return render(
      <ToastProvider>
        <ArchivedPage />
      </ToastProvider>
    );
  }

  beforeEach(() => {
    jobs = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("Archived page", () => {
    it("marks the Archived page as a shared table page", async () => {
      jobs = [job()];
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs })));
      renderArchived();

      await screen.findByText("1 archived job");
      expect(screen.getByRole("heading", { name: "Archived" }).parentElement?.parentElement).toHaveClass("table-page");
    });

    it("searches skipped jobs on submit using the Jobs search", async () => {
      jobs = [
        job({ job_id: "data" }),
        job({ job_id: "platform", title: "Platform Engineer", company: "Example" }),
        job({ job_id: "active", title: "Platform Lead", company: "Example", status: "applied" }),
      ];
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs })));
      const user = setupUserEvent();
      renderArchived();

      await screen.findByText("2 archived jobs");
      const search = screen.getByRole("searchbox", { name: "Search jobs" });
      await user.type(search, "example, platform");
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Search" }));

      expect(screen.getByText("1 of 2 archived jobs")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Restore Platform Engineer" })).toBeInTheDocument();
      expect(screen.queryByText("Data Engineer")).not.toBeInTheDocument();
      expect(screen.queryByText("Platform Lead")).not.toBeInTheDocument();
      await user.type(search, " missing{Enter}");
      expect(screen.getByText("No jobs match these filters.")).toBeInTheDocument();
    });

    it("shares the Jobs facets and derives choices from skipped rows", async () => {
      jobs = [
        job({ job_id: "australia", country: "Australia", city: "Sydney" }),
        job({ job_id: "vietnam", title: "Platform Engineer", country: "Vietnam", city: "Hanoi" }),
        job({ job_id: "active", title: "Other Engineer", country: "Canada", city: "Toronto", status: "shortlisted" }),
      ];
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs })));
      const user = setupUserEvent();
      renderArchived();

      await screen.findByText("2 archived jobs");
      await user.click(screen.getByRole("button", { name: "Filters" }));
      const panel = within(screen.getByRole("region", { name: "Filters" }));
      expect(panel.queryByRole("button", { name: "Canada" })).not.toBeInTheDocument();
      expect(panel.queryByRole("group", { name: "Status" })).not.toBeInTheDocument();
      await user.click(panel.getByRole("button", { name: "Vietnam" }));

      expect(panel.queryByRole("button", { name: "Sydney" })).not.toBeInTheDocument();
      expect(screen.getByText("1 of 2 archived jobs")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Restore Platform Engineer" })).toBeInTheDocument();
      await user.click(panel.getByRole("button", { name: "Clear filters" }));
      expect(screen.getByRole("button", { name: "Restore Data Engineer" })).toBeInTheDocument();
    });

    it("reuses the Jobs CSV download without an Add job button", async () => {
      jobs = [job()];
      vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs })));
      renderArchived();

      await screen.findByText("1 archived job");
      const exportLink = screen.getByRole("link", { name: "Export CSV" });
      expect(exportLink).toHaveAttribute("href", "/api/jobs/export");
      expect(exportLink).toHaveAttribute("download", "jobs.csv");
      expect(screen.queryByRole("button", { name: "Add job" })).not.toBeInTheDocument();
    });

    it("shows only skipped jobs with short date, ISO dateTime, and short location", async () => {
      jobs = [
        job({
          location: "Melbourne, Australia",
          region: "Victoria",
          status_updated_at: `${THIS_YEAR}-11-30T08:15:00Z`,
        }),
        job({
          job_id: "job-2",
          title: "Staff Platform Engineer",
          status_updated_at: `${PRIOR_YEAR}-11-30T08:15:00Z`,
        }),
        job({ job_id: "job-3", title: "ML Engineer", status: "applied" }),
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );

      renderArchived();

      const row1 = (await screen.findByText("Data Engineer")).closest("tr")!;
      expect(within(row1).getByText("Melbourne, VIC")).toHaveAttribute("data-label", "Location");
      const dateCell1 = row1.querySelector('td[data-label="Skipped"]')!;
      expect(dateCell1).not.toHaveClass("mono");
      expect(dateCell1).toHaveClass("archived-date-cell");
      const time1 = dateCell1.querySelector("time")!;
      expect(time1).toHaveAttribute("dateTime", `${THIS_YEAR}-11-30T08:15:00Z`);
      expect(time1).toHaveTextContent("30 Nov");

      const row2 = screen.getByText("Staff Platform Engineer").closest("tr")!;
      const time2 = row2.querySelector('td[data-label="Skipped"] time')!;
      expect(time2).toHaveAttribute("dateTime", `${PRIOR_YEAR}-11-30T08:15:00Z`);
      expect(time2).toHaveTextContent(`30 Nov ${PRIOR_YEAR}`);

      expect(screen.queryByText("ML Engineer")).not.toBeInTheDocument();
    });

    it("shows singular and plural archived job counts above the table and hides the count when empty", async () => {
      jobs = [job()];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );

      const first = renderArchived();
      expect(await screen.findByText("1 archived job")).toHaveClass("count-badge");
      first.unmount();

      jobs = [job({ job_id: "job-1" }), job({ job_id: "job-2", title: "Backend Engineer" })];
      const second = renderArchived();
      expect(await screen.findByText("2 archived jobs")).toHaveClass("count-badge");
      second.unmount();

      jobs = [];
      renderArchived();
      expect(await screen.findByText("No archived jobs.")).toBeInTheDocument();
      expect(screen.queryByText(/archived job/i, { selector: ".count-badge" })).not.toBeInTheDocument();
    });

    it("keeps full title text without title attributes or tooltips and uses quiet ghost Restore buttons", async () => {
      const longTitle = "Senior Principal Staff Distributed Systems Engineer for Cloud Infrastructure";
      jobs = [
        job({ job_id: "job-1", title: longTitle, job_url: "https://example.com/job/1" }),
        job({ job_id: "job-2", title: "Unlinked Role", job_url: "" }),
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );

      renderArchived();

      const link = await screen.findByRole("link", { name: longTitle });
      expect(link).toHaveClass("archived-title", "archived-title-link");
      expect(link).not.toHaveAttribute("title");
      expect(link.closest("td")).not.toHaveAttribute("title");

      const plainTitle = screen.getByText("Unlinked Role");
      expect(plainTitle).toHaveClass("archived-title");
      expect(plainTitle).not.toHaveAttribute("title");

      const restoreBtn = screen.getByRole("button", { name: `Restore ${longTitle}` });
      expect(restoreBtn).toHaveTextContent("Restore");
      expect(restoreBtn).toHaveClass("btn", "btn-sm", "btn-ghost");
      expect(restoreBtn).not.toHaveClass("btn-secondary");
    });

    it("restores a job, shows an Undo toast, and returns the job to Skipped on Undo", async () => {
      const original = job({ status_updated_at: `${THIS_YEAR}-09-01T00:00:00Z` });
      jobs = [original];
      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ...original,
              status: body.status,
              status_updated_at: body.status_updated_at ?? `${THIS_YEAR}-09-02T00:00:00Z`,
            }),
          };
        }
        return { ok: true, status: 200, json: async () => jobs };
      });
      vi.stubGlobal("fetch", fetchMock);

      renderArchived();

      await userEvent.click(await screen.findByRole("button", { name: "Restore Data Engineer" }));

      await waitFor(() => expect(screen.queryByText("Data Engineer")).not.toBeInTheDocument());
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/jobs/job-1",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ status: "" }),
        })
      );
      expect(screen.getByText("No archived jobs.")).toBeInTheDocument();

      const toastRegion = screen.getByRole("status");
      const undoBtn = within(toastRegion).getByRole("button", { name: "Undo" });
      await userEvent.click(undoBtn);

      expect(await screen.findByText("Data Engineer")).toBeInTheDocument();
      expect(screen.getByText("1 archived job")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenLastCalledWith(
        "/api/jobs/job-1",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({ status: "skipped", status_updated_at: `${THIS_YEAR}-09-01T00:00:00Z` }),
        })
      );
    });

    it("ignores rapid double-clicks on Restore while a request is in flight", async () => {
      const original = job();
      jobs = [original];
      let resolvePatch!: (value: unknown) => void;
      const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return new Promise((resolve) => {
            resolvePatch = resolve;
          });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => jobs });
      });
      vi.stubGlobal("fetch", fetchMock);

      renderArchived();

      const btn = await screen.findByRole("button", { name: "Restore Data Engineer" });
      act(() => {
        btn.click();
        btn.click();
      });

      const patchCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
      expect(patchCalls).toHaveLength(1);
      expect(btn).toBeDisabled();

      resolvePatch({
        ok: true,
        status: 200,
        json: async () => ({ ...original, status: "", status_updated_at: `${THIS_YEAR}-09-02T00:00:00Z` }),
      });
      await waitFor(() => expect(screen.queryByText("Data Engineer")).not.toBeInTheDocument());
    });

    it("keeps the job in the list and shows an error toast when Restore fails", async () => {
      jobs = [job()];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          if (init?.method === "PATCH") {
            return { ok: false, status: 500, json: async () => ({ error: "boom" }) };
          }
          return { ok: true, status: 200, json: async () => jobs };
        })
      );

      renderArchived();

      const btn = await screen.findByRole("button", { name: "Restore Data Engineer" });
      await userEvent.click(btn);

      const toastRegion = screen.getByRole("status");
      expect(await within(toastRegion).findByText(/did not change/i)).toBeInTheDocument();
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
      expect(screen.getByText("1 archived job")).toBeInTheDocument();
      expect(btn).toBeEnabled();
    });

    it("does not render non-http(s) job_url as a link", async () => {
      jobs = [job({ job_url: "javascript:alert(1)" })];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );
      renderArchived();
      expect(await screen.findByText("Data Engineer")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Data Engineer" })).not.toBeInTheDocument();
    });

    it("hides pagination when all archived jobs fit on one page", async () => {
      jobs = [
        job({ job_id: "job-1", title: "Role 1" }),
        job({ job_id: "job-2", title: "Role 2" }),
      ];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );

      renderArchived();

      expect(await screen.findByText("2 archived jobs")).toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
    });

    it("paginates archived jobs at 50 per page, shows range text, and scrolls table to top", async () => {
      jobs = Array.from({ length: 53 }, (_, i) =>
        job({
          job_id: `job-${i}`,
          title: `Archived Role ${String(i).padStart(2, "0")}`,
          status_updated_at: `${THIS_YEAR}-09-01T00:00:00Z`,
        })
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
      );

      const { container } = renderArchived();

      expect(await screen.findByText("Showing 1–50 of 53 archived jobs")).toBeInTheDocument();
      expect(screen.getAllByRole("row")).toHaveLength(51);

      const nav = within(screen.getByRole("navigation", { name: "Pagination" }));
      expect(nav.getByRole("button", { name: "Previous" })).toBeDisabled();
      expect(nav.getByRole("button", { name: "Next" })).toBeEnabled();

      const table = container.querySelector(".table-wrap")!;
      table.scrollTop = 300;
      fireEvent.click(nav.getByRole("button", { name: "Next" }));

      expect(table.scrollTop).toBe(0);
      expect(screen.getByText("Showing 51–53 of 53 archived jobs")).toBeInTheDocument();
      expect(screen.getAllByRole("row")).toHaveLength(4);
      expect(nav.getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
      expect(nav.getByRole("button", { name: "Next" })).toBeDisabled();
    });

    it("clamps the page when restoring the last item on the last page and keeps Undo valid", async () => {
      jobs = Array.from({ length: 51 }, (_, i) =>
        job({
          job_id: `job-${i}`,
          title: `Archived Role ${String(i).padStart(2, "0")}`,
          status_updated_at: `${THIS_YEAR}-09-01T00:00:00Z`,
        })
      );
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          const id = String(input).split("/").pop();
          const body = JSON.parse(String(init.body));
          const current = jobs.find((item) => item.job_id === id)!;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ...current,
              status: body.status,
              status_updated_at: body.status_updated_at ?? `${THIS_YEAR}-09-02T00:00:00Z`,
            }),
          };
        }
        return { ok: true, status: 200, json: async () => jobs };
      });
      vi.stubGlobal("fetch", fetchMock);

      renderArchived();

      await screen.findByText("Showing 1–50 of 51 archived jobs");
      const nav = within(screen.getByRole("navigation", { name: "Pagination" }));
      fireEvent.click(nav.getByRole("button", { name: "Next" }));

      expect(screen.getByText("Showing 51–51 of 51 archived jobs")).toBeInTheDocument();
      expect(screen.getAllByRole("row")).toHaveLength(2);

      await userEvent.click(screen.getByRole("button", { name: "Restore Archived Role 50" }));

      await waitFor(() => expect(screen.getByText("50 archived jobs")).toBeInTheDocument());
      expect(screen.queryByRole("navigation", { name: "Pagination" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("row")).toHaveLength(51);

      const undoBtn = within(screen.getByRole("status")).getByRole("button", { name: "Undo" });
      await userEvent.click(undoBtn);

      expect(await screen.findByText("Showing 1–50 of 51 archived jobs")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Pagination" })).toBeInTheDocument();
    });
  });
});
