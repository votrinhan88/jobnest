import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@/tests/user-event";
import JobsPage from "@/app/jobs/page";
import type { Job } from "@/server/csv";
import { TableView } from "@/features/applications/ui/table-view";
import { StatusMenu } from "@/shared/ui/status-menu";
import { allCss, rule } from "@/tests/css";
import { JobDialog } from "@/shared/ui/job-dialog";
import { ToastProvider } from "@/shared/ui/toast";
import { JobspyUpdateNotice } from "@/features/scrape/ui/jobspy-update-notice";

describe("jobs-add", () => {
  const existing = {
    job_id: "1", title: "Data Engineer", company: "Acme", location: "Sydney, Australia", date_posted: "2026-08-01",
    is_remote: "False", status: "", status_updated_at: "", first_seen_at: "2026-08-01T00:00:00Z",
    last_seen_at: "2026-08-01T00:00:00Z", closed_at: "", closed_reason: "", country: "Australia", city: "Sydney",
    work_mode: "", seniority: "", employment_type: "",
  };
  
  let posts: unknown[];
  
  beforeEach(() => {
    posts = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          posts.push(body);
          if (body.company === "Fail") return { ok: false, status: 422, json: async () => ({ error: "Title and company are required" }) };
          return { ok: true, status: 201, json: async () => ({ ...existing, ...body, job_id: "m-1", first_seen_at: "", last_seen_at: "" }) };
        }
        return { ok: true, status: 200, json: async () => [existing] };
      })
    );
  });
  
  afterEach(() => vi.unstubAllGlobals());
  
  describe("Add job", () => {
    it("puts Export CSV and Add job in the toolbar row", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      const toolbar = screen.getByRole("search").parentElement as HTMLElement;
      expect(toolbar).toContainElement(screen.getByRole("link", { name: "Export CSV" }));
      expect(toolbar).toContainElement(screen.getByRole("button", { name: "Add job" }));
    });
  
    it("opens a form, posts the fields and reports the added job", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      await userEvent.click(screen.getByRole("button", { name: "Add job" }));
      await userEvent.type(screen.getByLabelText("Title"), "ML Engineer");
      await userEvent.type(screen.getByLabelText("Company"), "Beta");
      await userEvent.selectOptions(screen.getByLabelText("Status"), "applied");
      await userEvent.click(screen.getByRole("button", { name: "Save job" }));
      expect(posts).toEqual([expect.objectContaining({ title: "ML Engineer", company: "Beta", status: "applied" })]);
      expect(await screen.findByRole("status")).toHaveTextContent("Added ML Engineer at Beta as Applied.")
      expect(screen.getByRole("link", { name: "Open Applications" })).toHaveAttribute("href", "/applications");
      expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    });
  
    it("shows the new job in the table at once, even when its status is not in the current filter", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      await userEvent.click(screen.getByRole("button", { name: "Add job" }));
      await userEvent.type(screen.getByLabelText("Title"), "ML Engineer");
      await userEvent.type(screen.getByLabelText("Company"), "Beta");
      await userEvent.click(screen.getByRole("button", { name: "Save job" }));
      expect(await screen.findByText("ML Engineer")).toBeInTheDocument();
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
    });
  
    it("shows the server error and keeps the form open", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      await userEvent.click(screen.getByRole("button", { name: "Add job" }));
      await userEvent.type(screen.getByLabelText("Title"), "T");
      await userEvent.type(screen.getByLabelText("Company"), "Fail");
      await userEvent.click(screen.getByRole("button", { name: "Save job" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Title and company are required");
      expect(screen.getByLabelText("Title")).toHaveValue("T");
    });
  
    it("closes the form on Cancel without posting", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      await userEvent.click(screen.getByRole("button", { name: "Add job" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
      expect(posts).toEqual([]);
    });
  });
  
  describe("Add job dialog", () => {
    it("opens as a modal dialog with a backdrop and closes on Escape", async () => {
      const { container } = render(<JobsPage />);
      await screen.findByText("Data Engineer");
      await userEvent.click(screen.getByRole("button", { name: "Add job" }));
      expect(screen.getByRole("dialog", { name: "Add job" })).toHaveAttribute("aria-modal", "true");
      expect(container.querySelector(".drawer-backdrop")).not.toBeNull();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});

describe("jobs-lifecycle", () => {
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "Old Job",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-08-01",
      is_remote: "False",
      status: "",
      status_updated_at: "",
      first_seen_at: "2000-01-01T00:00:00Z",
      last_seen_at: "2000-01-01T00:00:00Z",
      closed_at: "",
      closed_reason: "",
      ...overrides,
    };
  }
  
  let jobs: ReturnType<typeof job>[] = [];
  
  beforeEach(() => {
    jobs = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs }))
    );
  });
  
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  
  describe("Jobs lifecycle display", () => {
    it("shows a stale badge and no last seen date", async () => {
      jobs = [job()];
  
      render(<JobsPage />);
  
      expect(await screen.findByText("Old Job")).toBeInTheDocument();
      expect(screen.queryByText("2000-01-01")).not.toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Stale" })).toBeInTheDocument();
    });
  
    it("does not show skipped jobs", async () => {
      jobs = [job({ status: "skipped" })];
  
      render(<JobsPage />);
  
      expect(await screen.findByText("No active jobs. Skipped jobs are in Archived.")).toBeInTheDocument();
      expect(screen.queryByText("Old Job")).not.toBeInTheDocument();
    });
  
    it("shows how long ago the job was first seen in the drawer", async () => {
      const first = new Date(Date.now() - 30.5 * 86_400_000).toISOString();
      jobs = [job({ first_seen_at: first, last_seen_at: first })];
  
      render(<JobsPage />);
  
      await userEvent.click(await screen.findByRole("button", { name: "Old Job" }));
      expect(screen.queryByText("First seen")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Details" }));
      expect(screen.getByText("First seen")).toBeInTheDocument();
      expect(screen.getByText("30 days ago")).toBeInTheDocument();
    });
  
    it("shows when the board date is later than the first sighting", async () => {
      jobs = [job({ first_seen_at: "2026-08-01T00:00:00Z", date_posted: "2026-08-05" })];
  
      render(<JobsPage />);
  
      await userEvent.click(await screen.findByRole("button", { name: "Old Job" }));
      await userEvent.click(screen.getByRole("button", { name: "Details" }));
      expect(screen.getByText("Later than the first sighting")).toBeInTheDocument();
    });
  
    it("shows no posting evidence for a row without a first sighting", async () => {
      jobs = [job({ first_seen_at: "", date_posted: "2026-08-05" })];
  
      render(<JobsPage />);
  
      await userEvent.click(await screen.findByRole("button", { name: "Old Job" }));
      await userEvent.click(screen.getByRole("button", { name: "Details" }));
      expect(screen.getByText("First seen")).toBeInTheDocument();
      expect(screen.queryByText(/days ago/)).not.toBeInTheDocument();
      expect(screen.queryByText("Later than the first sighting")).not.toBeInTheDocument();
    });
  
    it("shows a closed badge instead of a stale badge", async () => {
      jobs = [job({ closed_at: "2026-08-10T00:00:00Z", closed_reason: "url_404" })];
  
      render(<JobsPage />);
  
      expect(await screen.findByText("Old Job")).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Closed" })).toBeInTheDocument();
      expect(screen.queryByRole("img", { name: "Stale" })).not.toBeInTheDocument();
    });
  });
});

describe("jobs-new", () => {
  const NOW = "2026-09-15T14:00:00Z";
  
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "New Job",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-09-15",
      is_remote: "False",
      status: "",
      status_updated_at: "",
      first_seen_at: "2026-09-15T13:00:00Z",
      last_seen_at: "2026-09-15T13:00:00Z",
      closed_at: "",
      closed_reason: "",
      ...overrides,
    };
  }
  
  let jobs: ReturnType<typeof job>[] = [];
  
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    jobs = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return { ok: true, status: 200, json: async () => jobs };
      })
    );
  });
  
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  
  describe("Jobs New marker", () => {
    const CRAWL = "2026-09-15T13:00:00Z";
  
    it("marks a job first seen in the latest crawl as New", async () => {
      jobs = [
        job({ first_seen_at: CRAWL, last_seen_at: CRAWL }),
        job({ job_id: "job-2", title: "Old Job", first_seen_at: "2026-09-14T13:00:00Z", last_seen_at: CRAWL }),
      ];
  
      render(<JobsPage />);
  
      const newRow = (await screen.findByText("New Job")).closest("tr")!;
      const oldRow = screen.getByText("Old Job").closest("tr")!;
      expect(within(newRow).getByRole("img", { name: "New" })).toBeInTheDocument();
      expect(within(oldRow).queryByRole("img", { name: "New" })).not.toBeInTheDocument();
      expect(within(newRow).getByText("Untriaged")).toHaveClass("sr-only");
    });
  
    it("marks nothing as New when the latest crawl found nothing new", async () => {
      jobs = [job({ first_seen_at: "2026-09-14T13:00:00Z", last_seen_at: CRAWL })];
  
      render(<JobsPage />);
  
      const row = (await screen.findByText("New Job")).closest("tr")!;
      expect(within(row).queryByRole("img", { name: "New" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Filters" }));
      expect(screen.getByRole("button", { name: "New 0" })).toBeInTheDocument();
    });
  
    it("shows no status chip for an untriaged row", async () => {
      jobs = [job({ first_seen_at: CRAWL, last_seen_at: CRAWL })];
  
      render(<JobsPage />);
  
      const row = (await screen.findByText("New Job")).closest("tr")!;
      const label = within(row).getByText("Untriaged");
      expect(label).not.toHaveClass("status-chip");
      expect(within(row).getByRole("img", { name: "New" })).toBeInTheDocument();
    });
  
    it("keeps the chip for a row with a real status", async () => {
      jobs = [job({ status: "applied" })];
  
      render(<JobsPage />);
  
      const row = (await screen.findByText("New Job")).closest("tr")!;
      expect(within(row).getByRole("img", { name: "Applied" })).toHaveClass("status-chip");
      expect(within(row).queryByText("Applied")).not.toBeInTheDocument();
    });
  
    it("filters to jobs first seen in the latest crawl", async () => {
      jobs = [
        job({ first_seen_at: CRAWL, last_seen_at: CRAWL }),
        job({ job_id: "job-3", title: "Week Job", first_seen_at: "2026-09-10T00:00:00Z", last_seen_at: CRAWL }),
        job({ job_id: "job-2", title: "Old Job", first_seen_at: "2026-08-01T00:00:00Z", last_seen_at: CRAWL }),
      ];
  
      render(<JobsPage />);
  
      await screen.findByText("New Job");
      await userEvent.click(screen.getByRole("button", { name: "Filters" }));
      await userEvent.click(screen.getByRole("button", { name: "New 1" }));
      expect(screen.getByText("New Job")).toBeInTheDocument();
      expect(screen.queryByText("Week Job")).not.toBeInTheDocument();
      expect(screen.queryByText("Old Job")).not.toBeInTheDocument();
    });
  });
});

describe("jobs-salary", () => {
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "AI Engineer",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-09-15",
      is_remote: "False",
      status: "",
      status_updated_at: "",
      first_seen_at: "2026-09-15T13:00:00Z",
      last_seen_at: "2026-09-15T13:00:00Z",
      closed_at: "",
      closed_reason: "",
      min_amount: "100000",
      max_amount: "150000",
      currency: "AUD",
      interval: "yearly",
      ...overrides,
    };
  }
  
  let jobs: ReturnType<typeof job>[] = [];
  
  beforeEach(() => {
    jobs = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("/api/scrape/status")) {
          return { ok: true, status: 200, json: async () => ({ started_at: "2026-09-15T12:00:00Z" }) };
        }
        return { ok: true, status: 200, json: async () => jobs };
      })
    );
  });
  
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  
  describe("Jobs salary column", () => {
    it("shows a salary header and value on the desktop table", async () => {
      jobs = [job()];
  
      render(<JobsPage />);
  
      const header = await screen.findByRole("columnheader", { name: "Salary" });
      expect(header).not.toHaveClass("cell-mobile-only");
  
      const row = screen.getByText("AI Engineer").closest("tr")!;
      const cell = within(row).getByText("A$100k–150k/yr").closest("td")!;
      expect(cell).not.toHaveClass("cell-mobile-only");
      expect(cell).toHaveTextContent("A$100k–150k/yr");
    });
  
    it("shows a dash when the job has no salary", async () => {
      jobs = [job({ min_amount: "", max_amount: "" })];
  
      render(<JobsPage />);
  
      const row = (await screen.findByText("AI Engineer")).closest("tr")!;
      expect(within(row).getByText("—", { selector: "td[data-label='Salary']" })).toBeInTheDocument();
    });
  
    it("sorts by salary when the header is clicked", async () => {
      jobs = [
        job({ job_id: "lower", title: "Lower", min_amount: "100000", max_amount: "120000" }),
        job({ job_id: "higher", title: "Higher", min_amount: "180000", max_amount: "220000" }),
      ];
  
      render(<JobsPage />);
      await screen.findByText("Lower");
      const salary = screen.getByRole("button", { name: /Salary/ });
  
      await userEvent.click(salary);
      expect(screen.getByRole("columnheader", { name: "Salary" })).toHaveAttribute(
        "aria-sort",
        "descending"
      );
      let rows = screen.getAllByRole("row").filter((row) => /Lower|Higher/.test(row.textContent ?? ""));
      expect(rows[0]).toHaveTextContent("Higher");
  
      await userEvent.click(salary);
      expect(screen.getByRole("columnheader", { name: "Salary" })).toHaveAttribute(
        "aria-sort",
        "ascending"
      );
      rows = screen.getAllByRole("row").filter((row) => /Lower|Higher/.test(row.textContent ?? ""));
      expect(rows[0]).toHaveTextContent("Lower");
    });
  
    it("has no Last seen column", async () => {
      jobs = [job()];
  
      render(<JobsPage />);
      await screen.findByText("AI Engineer");
  
      expect(screen.queryByRole("columnheader", { name: /Last seen/ })).not.toBeInTheDocument();
    });
  
    it("keeps the body cells in the header order", async () => {
      jobs = [job()];
  
      render(<JobsPage />);
      await screen.findByText("AI Engineer");
  
      const row = screen.getByText("AI Engineer").closest("tr")!;
      const labels = within(row)
        .getAllByRole("cell")
        .map((cell) => cell.getAttribute("data-label"));
      expect(labels).toEqual([
        "Title",
        "Company",
        "Location",
        "Posted",
        "Salary",
        "Status",
        "Actions",
      ]);
    });
  });
  
  it("renders an ISO posted date with a short visible label and separates the status from actions", async () => {
    jobs = [job({ date_posted: "2025-11-29", region: "NSW", status: "shortlisted" })];
    render(<JobsPage />);
    const row = (await screen.findByText("AI Engineer")).closest("tr")!;
    expect(within(row).getByText("29 Nov 2025", { selector: "time" })).toHaveAttribute("datetime", "2025-11-29");
    expect(within(row).getByText("Sydney, NSW")).toBeInTheDocument();
    const status = row.querySelector("[data-label=Status]") as HTMLElement;
    expect(within(status).getByRole("img", { name: "Shortlisted" })).toBeInTheDocument();
    expect(within(status).queryByRole("button")).toBeNull();
    expect(within(row.lastElementChild as HTMLElement).getAllByRole("button").length).toBeGreaterThan(0);
    expect(screen.getByRole("columnheader", { name: "Actions" })).toBeInTheDocument();
  });
});

describe("jobs-status-action", () => {
  function job(status: Job["status"]): Job {
    return { job_id: "a", title: "Title a", company: "Co", status } as unknown as Job;
  }

  function renderTable(status: Job["status"]) {
    render(<TableView jobs={[job(status)]} crawlAt={null} pending={new Set()} onChange={vi.fn()} onOpen={() => {}} />);
    return screen.getByText("Title a").closest("tr")!;
  }

  describe("Status and Action column", () => {
    it("puts Salary before Status and keeps Actions in its own column at the end", () => {
      renderTable("applied");
      const names = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
      expect(names.indexOf("Salary")).toBeLessThan(names.indexOf("Status"));
      expect(names.at(-2)).toBe("Status");
      expect(names.at(-1)).toBe("Actions");
    });

    it("keeps the status icon and the row actions in separate cells", () => {
      const row = renderTable("applied");
      const statusCell = row.querySelector("td.job-status-cell")!;
      const actionsCell = row.querySelector("td.job-actions-cell")!;
      expect(within(statusCell as HTMLElement).getByRole("img", { name: "Applied" })).toBeInTheDocument();
      expect(within(actionsCell as HTMLElement).getByRole("button", { name: "Interview" })).toBeInTheDocument();
      expect(within(actionsCell as HTMLElement).getByRole("button", { name: /^Status of/ })).toBeInTheDocument();
    });
  });

  describe("Status menu", () => {
    it("shows an icon for each item, not a dot", async () => {
      render(<StatusMenu current="" jobTitle="T" onSelect={() => {}} />);
      await userEvent.click(screen.getByRole("button", { name: /^Status of/ }));
      expect(screen.getByRole("menu").parentElement).toBe(document.body);
      const items = screen.getAllByRole("menuitemradio");
      expect(items.length).toBeGreaterThan(5);
      for (const item of items) {
        expect(item.querySelector("svg")).not.toBeNull();
        expect(item.querySelector(".status-dot")).toBeNull();
      }
      expect(items[0].querySelector("svg")).toHaveClass("status-icon--shortlisted");

    });

    it("tabs from a portaled menu to the next control after its trigger", async () => {
      render(<><StatusMenu current="" jobTitle="T" onSelect={() => {}} /><button>Next control</button></>);
      await userEvent.click(screen.getByRole("button", { name: "Status of T" }));
      expect(screen.getByRole("menuitemradio", { checked: true })).toHaveFocus();
      await userEvent.tab();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Next control" })).toHaveFocus();
    });
  });

  describe("Row button styles", () => {
    it("makes the menu button square like the icon buttons", () => {
      const menu = rule(allCss, ".status-menu-button");
      expect(menu.width).toBe("32px");
      expect(menu.height).toBe("32px");
      expect(menu["min-width"]).toBe("32px");
    });

    it("keeps the posted date on one line and the salary in the normal face", () => {
      expect(rule(allCss, ".posted-cell")["white-space"]).toBe("nowrap");
      expect(rule(allCss, ".salary-display")["font-family"]).toBeUndefined();
    });

    it("closes the gap between the log and the run history", () => {
      expect(rule(allCss, ".disclosure:has(+ .disclosure)")["margin-bottom"]).toBe("12px");
    });

    it("keeps the column narrow", () => {
      expect(parseInt(rule(allCss, ".status-action-cell").width, 10)).toBeLessThanOrEqual(160);
    });
  });
});

describe("jobs-triage-default", () => {
  function job(id: string, status: string) {
    return {
      job_id: id,
      title: `Title ${id}`,
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-09-01",
      is_remote: "False",
      status,
      status_updated_at: "",
      first_seen_at: "2026-09-02T00:00:00Z",
      last_seen_at: "2026-09-02T00:00:00Z",
      closed_at: "",
      closed_reason: "",
    };
  }
  
  let patches: { url: string; body: unknown }[];
  
  beforeEach(() => {
    patches = [];
    const jobs = [job("raw", ""), job("short", "shortlisted"), job("app", "applied"), job("off", "offer")];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          patches.push({ url: String(input), body: JSON.parse(String(init.body)) });
          return { ok: true, status: 200, json: async () => ({ ...jobs[1], status: "applied" }) };
        }
        return { ok: true, status: 200, json: async () => jobs };
      })
    );
  });
  
  afterEach(() => vi.unstubAllGlobals());
  
  describe("Jobs as the triage inbox", () => {
    it("shows every job whatever its stage, with no filter on", async () => {
      render(<JobsPage />);
      for (const id of ["raw", "short", "app", "off"]) expect(await screen.findByText(`Title ${id}`)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
    });
  
    it("narrows to one stage when a status is picked", async () => {
      render(<JobsPage />);
      await userEvent.click(await screen.findByRole("button", { name: "Filters" }));
      await userEvent.click(screen.getByRole("button", { name: /^Untriaged/ }));
      expect(screen.getByText("Title raw")).toBeInTheDocument();
      expect(screen.queryByText("Title short")).not.toBeInTheDocument();
    });
  
    it("gives a tracked row the next stage and the status menu, and an untriaged row Shortlist and Skip", async () => {
      render(<JobsPage />);
      await screen.findByText("Title raw");
      const raw = screen.getByText("Title raw").closest("tr")!;
      expect(within(raw).getByRole("button", { name: "Shortlist" })).toBeInTheDocument();
      const short = screen.getByText("Title short").closest("tr")!;
      expect(within(short).getByRole("button", { name: "Apply" })).toBeInTheDocument();
      expect(within(short).queryByRole("button", { name: "Shortlist" })).not.toBeInTheDocument();
      const off = screen.getByText("Title off").closest("tr")!;
      expect(within(off).queryByRole("button", { name: /^(Apply|Interview|Offer)$/ })).not.toBeInTheDocument();
      expect(within(off).getByRole("button", { name: "Accept" })).toBeInTheDocument();
      expect(within(off).getByRole("button", { name: "Reject" })).toBeInTheDocument();
    });
  
    it("moves a tracked job to the next stage from the row", async () => {
      render(<JobsPage />);
      await screen.findByText("Title raw");
      const short = screen.getByText("Title short").closest("tr")!;
      await userEvent.click(within(short).getByRole("button", { name: "Apply" }));
      expect(patches[0].body).toEqual(expect.objectContaining({ status: "applied" }));
    });
  });
});

describe("jobs-filter-panel", () => {
  function job(overrides: Record<string, string> = {}) {
    return {
      job_id: "job-1",
      title: "Data Engineer",
      company: "Acme",
      location: "Sydney, Australia",
      date_posted: "2026-08-01",
      is_remote: "False",
      status: "",
      status_updated_at: "",
      first_seen_at: "2026-08-01T00:00:00Z",
      last_seen_at: "2026-08-01T00:00:00Z",
      closed_at: "",
      closed_reason: "",
      country: "Australia",
      city: "Sydney",
      work_mode: "hybrid",
      seniority: "senior",
      employment_type: "full_time",
      ...overrides,
    };
  }
  
  let jobs: ReturnType<typeof job>[] = [];
  
  beforeEach(() => {
    jobs = [
      job({ job_id: "1", title: "Data Engineer" }),
      job({ job_id: "2", title: "ML Engineer", country: "Vietnam", city: "Hanoi", location: "Hanoi, Vietnam", work_mode: "remote" }),
      job({ job_id: "3", title: "Platform Engineer", status: "shortlisted" }),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => jobs })));
  });
  
  afterEach(() => vi.unstubAllGlobals());
  
  const filtersButton = () => screen.getByRole("button", { name: /^Filters/ });
  const panel = () => screen.getByRole("region", { name: "Filters" });
  async function openPanel() {
    await screen.findByText("Data Engineer");
    await userEvent.click(filtersButton());
    return within(panel());
  }
  
  describe("Jobs toolbar", () => {
    it("marks the Jobs page as a shared table page", async () => {
      const { container } = render(<JobsPage />);
      await screen.findByRole("table");
      expect(container.querySelector(".jobs-page")).toHaveClass("table-page");
    });
  
    it("sizes the desktop table with the controls and pagination in the same viewport layout", async () => {
      const { container } = render(<JobsPage />);
      const table = (await screen.findByRole("table")).closest(".jobs-table-scroll");
      expect(table?.parentElement).toBe(container.querySelector(".jobs-page"));
      expect(table?.parentElement).toContainElement(screen.getByRole("search"));
  
      const desktop = allCss.replace(/^  /gm, "");
      expect(rule(desktop, ".table-page")).toMatchObject({
        display: "flex", "flex-direction": "column", height: "100%", "min-height": "0",
      });
      expect(rule(desktop, ".table-page .jobs-table-scroll")).toMatchObject({
        flex: "1 1 0", "max-height": "none", "min-height": "0", overflow: "auto",
      });
    });
  
    it("uses compact bottom padding below the mobile Jobs content", () => {
      expect(rule(allCss.replace(/^  /gm, ""), ".page-content.jobs-page")["padding-bottom"]).toBe("var(--page-pad-y)");
    });
  
    it("shows a search bar with a Search button and a Filters button, and no counter badge at zero", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      expect(screen.getByRole("searchbox", { name: "Search jobs" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
      expect(filtersButton()).toHaveAccessibleName("Filters");
      expect(filtersButton()).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("region", { name: "Filters" })).not.toBeInTheDocument();
    });
  
    it("keeps the status chips, Remote only and Group by location off the page", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      expect(screen.queryByRole("button", { name: /^Untriaged/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remote only" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Group by location" })).not.toBeInTheDocument();
    });
  
    it("searches only when the user submits", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      const box = screen.getByRole("searchbox", { name: "Search jobs" });
      await userEvent.type(box, "ml");
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Search" }));
      expect(screen.queryByText("Data Engineer")).not.toBeInTheDocument();
      expect(screen.getByText("ML Engineer")).toBeInTheDocument();
      expect(screen.getByText("1 of 3 jobs")).toBeInTheDocument();
      await userEvent.clear(box);
      await userEvent.type(box, "{Enter}");
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
    });
  
    it("shows the total when no filters are active", async () => {
      render(<JobsPage />);
      await screen.findByText("Data Engineer");
      expect(screen.getByText("3 jobs")).toBeInTheDocument();
    });
  });
  
  describe("Filters panel", () => {
    it("opens with one row per filter", async () => {
      render(<JobsPage />);
      await openPanel();
      expect(filtersButton()).toHaveAttribute("aria-expanded", "true");
      for (const name of ["Status", "Country", "City", "Work mode", "Seniority", "Employment type"]) {
        expect(within(panel()).getByRole("group", { name })).toBeInTheDocument();
      }
      await userEvent.click(filtersButton());
      expect(screen.queryByRole("region", { name: "Filters" })).not.toBeInTheDocument();
    });
  
    it("lists New and the statuses with counts, and no All", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      expect(view.getByRole("button", { name: "New 3" })).toBeInTheDocument();
      expect(view.getByRole("button", { name: "Untriaged 2" })).toHaveAttribute("aria-pressed", "false");
      expect(view.getByRole("button", { name: "Shortlisted 1" })).toHaveAttribute("aria-pressed", "false");
      for (const label of ["New", "Untriaged", "Shortlisted", "Applied", "Interview", "Offer", "Accepted", "Rejected"]) {
        expect(view.getByText(label, { selector: "button span" })).toBeVisible();
      }
      expect(view.queryByRole("button", { name: /^All/ })).not.toBeInTheDocument();
    });
  
    it("shows Remote as a Work mode value", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: "Remote" }));
      expect(screen.getByText("ML Engineer")).toBeInTheDocument();
      expect(screen.queryByText("Data Engineer")).not.toBeInTheDocument();
    });
  
    it("counts the filters in use on the Filters button", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: "Vietnam" }));
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
      await userEvent.click(view.getByRole("button", { name: "Australia" }));
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
      await userEvent.click(view.getByRole("button", { name: "Remote" }));
      expect(filtersButton()).toHaveAccessibleName("Filters 2");
      await userEvent.click(view.getByRole("button", { name: /^Shortlisted/ }));
      expect(filtersButton()).toHaveAccessibleName("Filters 3");
    });
  
    it("still shows the count when the panel is closed", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: "Vietnam" }));
      await userEvent.click(filtersButton());
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
    });
  
    it("counts the Status group once a status or New is picked", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: /^Untriaged/ }));
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
      expect(screen.queryByText("Platform Engineer")).not.toBeInTheDocument();
      await userEvent.click(view.getByRole("button", { name: /^New/ }));
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
      await userEvent.click(view.getByRole("button", { name: /^Untriaged/ }));
      await userEvent.click(view.getByRole("button", { name: /^New/ }));
      expect(filtersButton()).toHaveAccessibleName("Filters");
    });
  
    it("clears every filter, including the status", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: "Vietnam" }));
      await userEvent.click(view.getByRole("button", { name: /^Untriaged/ }));
      await userEvent.click(view.getByRole("button", { name: "Clear filters" }));
      expect(filtersButton()).toHaveAccessibleName("Filters");
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
      expect(screen.getByText("ML Engineer")).toBeInTheDocument();
      expect(screen.getByText("Platform Engineer")).toBeInTheDocument();
    });
  
    it("drops a city that no longer fits when the country changes", async () => {
      render(<JobsPage />);
      const view = await openPanel();
      await userEvent.click(view.getByRole("button", { name: "Vietnam" }));
      await userEvent.click(view.getByRole("button", { name: "Hanoi" }));
      await userEvent.click(view.getByRole("button", { name: "Vietnam" }));
      await userEvent.click(view.getByRole("button", { name: "Australia" }));
      expect(screen.getByText("Data Engineer")).toBeInTheDocument();
      expect(filtersButton()).toHaveAccessibleName("Filters 1");
    });
  
    it("shows the first twelve values and the rest on request", async () => {
      jobs = Array.from({ length: 15 }, (_, i) =>
        job({ job_id: `c${i}`, title: `Job ${i}`, country: `Country ${String(i).padStart(2, "0")}`, city: "X" })
      );
      render(<JobsPage />);
      await screen.findByText("Job 0");
      await userEvent.click(filtersButton());
      const row = within(within(panel()).getByRole("group", { name: "Country" }));
      expect(row.getAllByRole("button", { name: /^Country / })).toHaveLength(12);
      await userEvent.click(row.getByRole("button", { name: "Show all 15" }));
      expect(row.getAllByRole("button", { name: /^Country / })).toHaveLength(15);
    });
  });
  
  it("paginates filtered results and scrolls the table to the top", async () => {
    jobs = Array.from({ length: 52 }, (_, i) =>
      job({ job_id: String(i), title: `Result ${i}` })
    );
    jobs.push(job({ job_id: "other", title: "Other" }));
    const { container } = render(<JobsPage />);
    expect(await screen.findByText("Showing 1–50 of 53 jobs")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(51);
    const nav = within(screen.getByRole("navigation", { name: "Pagination" }));
    expect(nav.getByRole("button", { name: "Previous" })).toBeDisabled();
    const table = container.querySelector(".table-wrap")!;
    table.scrollTop = 300;
    fireEvent.click(nav.getByRole("button", { name: "Next" }));
    expect(table.scrollTop).toBe(0);
    expect(nav.getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByText("Showing 51–53 of 53 jobs")).toBeInTheDocument();
  
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Result" } });
    fireEvent.submit(screen.getByRole("search"));
    expect(screen.getByText("Showing 1–50 of 52 jobs")).toBeInTheDocument();
    fireEvent.click(nav.getByRole("button", { name: "2" }));
    fireEvent.click(screen.getByRole("button", { name: "Title" }));
    expect(nav.getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page");
    expect(within(screen.getAllByRole("row")[1]).getByRole("button", { name: "Result 0" })).toBeInTheDocument();
  
    fireEvent.click(nav.getByRole("button", { name: "2" }));
    fireEvent.click(filtersButton());
    fireEvent.click(within(panel()).getByRole("button", { name: "Australia" }));
    expect(nav.getByRole("button", { name: "1" })).toHaveAttribute("aria-current", "page");
  }, 15000);
  
  it("uses a singular count for a single job", async () => {
    jobs = [job()];
    render(<JobsPage />);
    expect(await screen.findByText("1 job")).toBeInTheDocument();
  });
});

describe("job-dialog-resume", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

  const job: Job = {
    job_id: "acme-ml-aaaa1111",
    title: "ML Engineer",
    company: "Acme",
    location: "Sydney, Australia",
    interval: "",
    min_amount: "",
    max_amount: "",
    currency: "",
    is_remote: "False",
    date_posted: "2026-11-01",
    job_url: "https://example.com/1",
    status: "applied",
    status_updated_at: "2026-11-02T00:00:00Z",
    first_seen_at: "2026-11-01T00:00:00Z",
    last_seen_at: "2026-11-02T00:00:00Z",
    closed_at: "",
    closed_reason: "",
    country: "Australia",
    city: "Sydney",
    work_mode: "",
    seniority: "",
    employment_type: "",
  };

  const meta = (tag: string, over: Record<string, unknown> = {}) => ({
    tag,
    ext: "txt",
    importedAt: "2026-11-01T00:00:00.000Z",
    version: 1,
    textHash: "h1",
    ...over,
  });

  const snapshot = (source: string, version: number, over: Record<string, unknown> = {}) =>
    meta(`${source}-v${version}`, { snapshotOf: source, locked: true, version, textHash: `h${version}`, ...over });

  type Handler = (init?: RequestInit) => Promise<ReturnType<typeof json>> | ReturnType<typeof json>;

  let routes: Record<string, Handler>;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    routes = {
      "GET /api/jobs/acme-ml-aaaa1111/match": () => json(200, { hasDescription: false, ranking: [] }),
      "GET /api/resumes": () =>
        json(200, { resumes: [meta("backend"), snapshot("backend", 1), meta("frontend")] }),
      "GET /api/jobs/acme-ml-aaaa1111/submitted": () => json(200, { submitted: null, changed: false }),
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

  const calls = (key: string) =>
    fetchMock.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key);

  function renderDialog() {
    return render(
      <ToastProvider>
        <JobDialog job={job} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
      </ToastProvider>
    );
  }

  describe("JobDialog resume field", () => {
    it("lists None plus current resumes only, excluding snapshots", async () => {
      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await userEvent.click(select);
      await waitFor(() =>
        expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
          "None",
          "backend",
          "frontend",
        ])
      );
      await userEvent.type(select, "FRONT");
      expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["frontend"]);
      expect(calls("PUT /api/jobs/acme-ml-aaaa1111/submitted")).toHaveLength(0);
      await userEvent.keyboard("{Escape}");
      expect(select).toHaveValue("None");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      const create = screen.getByRole("button", { name: "New resume" });
      expect(create).toHaveClass("btn");
      expect(create.closest("form")).toHaveAttribute("action", "/resume");
      expect(new FormData(create.closest("form")!).get("create")).toBe("1");
      expect(new FormData(create.closest("form")!).get("prefill")).toBe("ml-engineer-acme");
    });

    it("sends PUT with the tag when choosing a resume and shows version and link", async () => {
      routes["PUT /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, {
          submitted: { tag: "backend-v1", version: 1, textHash: "h1", at: "2026-11-02T00:00:00Z" },
          changed: false,
        });
      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await userEvent.click(select);
      await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));

      await userEvent.click(screen.getByRole("option", { name: "backend" }));

      await waitFor(() => expect(calls("PUT /api/jobs/acme-ml-aaaa1111/submitted")).toHaveLength(1));
      expect(JSON.parse(calls("PUT /api/jobs/acme-ml-aaaa1111/submitted")[0][1].body)).toEqual({ tag: "backend" });
      expect(select).toHaveValue("backend");
      expect(screen.getByText("v1")).toBeInTheDocument();
      expect(new FormData(screen.getByRole("button", { name: "Open resume" }).closest("form")!).get("tag")).toBe("backend-v1");
    });

    it("sends PUT with null when choosing None and clears version, link and Changed", async () => {
      routes["GET /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, {
          submitted: { tag: "backend-v1", version: 1, textHash: "h1", at: "2026-11-02T00:00:00Z" },
          changed: true,
        });
      routes["PUT /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, { submitted: null, changed: false });

      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await waitFor(() => expect(select).toHaveValue("backend"));
      expect(screen.getByText("v1")).toBeInTheDocument();
      expect(screen.getByText("Changed")).toBeInTheDocument();
      expect(new FormData(screen.getByRole("button", { name: "Open resume" }).closest("form")!).get("tag")).toBe("backend-v1");

      await userEvent.click(select);
      await userEvent.click(screen.getByRole("option", { name: "None" }));

      await waitFor(() => expect(calls("PUT /api/jobs/acme-ml-aaaa1111/submitted")).toHaveLength(1));
      expect(JSON.parse(calls("PUT /api/jobs/acme-ml-aaaa1111/submitted")[0][1].body)).toEqual({ tag: null });
      expect(select).toHaveValue("None");
      expect(screen.queryByText("v1")).not.toBeInTheDocument();
      expect(screen.queryByText("Changed")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open resume" })).not.toBeInTheDocument();
    });

    it("disables the typeahead while saving", async () => {
      let resolvePut!: (value: ReturnType<typeof json>) => void;
      routes["PUT /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        new Promise((resolve) => {
          resolvePut = resolve;
        });

      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await userEvent.click(select);
      await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));

      const selection = userEvent.click(screen.getByRole("option", { name: "backend" }));
      await waitFor(() => expect(select).toBeDisabled());

      resolvePut(
        json(200, {
          submitted: { tag: "backend-v1", version: 1, textHash: "h1", at: "2026-11-02T00:00:00Z" },
          changed: false,
        })
      );
      await selection;
      await waitFor(() => expect(select).toBeEnabled());
    });

    it("shows a toast and restores the previous value when save fails", async () => {
      routes["GET /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, {
          submitted: { tag: "backend-v1", version: 1, textHash: "h1", at: "2026-11-02T00:00:00Z" },
          changed: false,
        });
      routes["PUT /api/jobs/acme-ml-aaaa1111/submitted"] = () => json(500, { error: "boom" });

      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await waitFor(() => expect(select).toHaveValue("backend"));

      await userEvent.click(select);
      await userEvent.click(screen.getByRole("option", { name: "frontend" }));

      expect(await within(screen.getByRole("status")).findByText("Could not save the resume.")).toBeInTheDocument();
      expect(select).toHaveValue("backend");
      expect(select).toBeEnabled();
      expect(screen.getByRole("dialog").querySelector("[role='alert'], .alert")).toBeNull();
    });

    it("keeps a snapshot-only record selected when the live resume was deleted", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [snapshot("gone", 2), meta("frontend")] });
      routes["GET /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, {
          submitted: { tag: "gone-v2", version: 2, textHash: "h2", at: "2026-11-02T00:00:00Z" },
          changed: true,
        });

      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await waitFor(() => expect(select).toHaveValue("gone-v2"));
      await userEvent.click(select);
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "None",
        "gone-v2",
        "frontend",
      ]);
      expect(screen.getByText("v2")).toBeInTheDocument();
      expect(screen.getByText("Changed")).toBeInTheDocument();
      expect(new FormData(screen.getByRole("button", { name: "Open resume" }).closest("form")!).get("tag")).toBe("gone-v2");
    });

    it("keeps the live tag selected when PUT creates the first snapshot of a resume", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend"), meta("frontend")] });
      routes["PUT /api/jobs/acme-ml-aaaa1111/submitted"] = () =>
        json(200, {
          submitted: { tag: "backend-v1", version: 1, textHash: "h1", at: "2026-11-02T00:00:00Z" },
          changed: false,
        });

      renderDialog();
      const select = await screen.findByRole("combobox", { name: "Resume" });
      await userEvent.click(select);
      await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));

      await userEvent.click(screen.getByRole("option", { name: "backend" }));

      await waitFor(() => expect(screen.getByText("v1")).toBeInTheDocument());
      expect(select).toHaveValue("backend");
      await userEvent.click(select);
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
        "None",
        "backend",
        "frontend",
      ]);
    });

    it("does not render non-http(s) job_url or job_url_direct as links", async () => {
      render(
        <ToastProvider>
          <JobDialog
            job={{ ...job, job_url: "javascript:alert(1)", job_url_direct: "data:text/html,hi" }}
            busy={false}
            onClose={vi.fn()}
            onChange={vi.fn()}
          />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      expect(screen.queryByRole("link", { name: /ML Engineer/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Apply directly" })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "ML Engineer" })).toBeInTheDocument();
    });
  });

  describe("JobDialog compact layout", () => {
    it("renders header summary omitting empty parts and salary on its own line", async () => {
      const richJob = {
        ...job,
        is_remote: "True",
        job_type: "fulltime",
        job_level: "senior",
        min_amount: "140000",
        max_amount: "180000",
        currency: "AUD",
        interval: "yearly",
      } as Job;
      render(
        <ToastProvider>
          <JobDialog job={richJob} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      const header = screen.getByRole("dialog").querySelector(".drawer-header") as HTMLElement;
      expect(header.querySelector(".drawer-summary")).toHaveTextContent("Sydney · Remote · fulltime · senior");
      const salary = header.querySelector(".salary-display") as HTMLElement;
      expect(salary).toHaveTextContent(/AUD 140,000 – 180,000 \/ yearly/);
    });

    it("omits empty parts and hides summary line when all summary fields are empty", async () => {
      const sparseJob = { ...job, location: "", is_remote: "False", country: "", city: "" } as Job;
      render(
        <ToastProvider>
          <JobDialog job={sparseJob} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      const header = screen.getByRole("dialog").querySelector(".drawer-header") as HTMLElement;
      expect(header.querySelector(".drawer-summary")).toBeNull();
      expect(header.querySelector(".salary-display")).toBeNull();
    });

    it("orders body as Status, Resume fit, Documents, then secondary line with Details disclosure", async () => {
      const detailedJob = {
        ...job,
        site: "linkedin",
        date_posted: "2026-11-01",
      } as Job;
      render(
        <ToastProvider>
          <JobDialog job={detailedJob} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      const body = screen.getByRole("dialog").querySelector(".drawer-body") as HTMLElement;
      const statusEl = within(body).getByText("Status");
      const fitEl = within(body).getByRole("heading", { name: "Resume fit" });
      const resumeEl = within(body).getByLabelText("Resume");
      const coverEl = within(body).getByLabelText("Cover letter");
      const detailsBtn = within(body).getByRole("button", { name: "Details" });

      expect(statusEl.compareDocumentPosition(fitEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(fitEl.compareDocumentPosition(resumeEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(resumeEl.compareDocumentPosition(coverEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(coverEl.compareDocumentPosition(detailsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(body.querySelector(".drawer-meta-line")).toHaveTextContent(/linkedin · Posted /);
      expect(detailsBtn).toHaveAttribute("aria-expanded", "false");
    });

    it("expands Details to show lifecycle fields and industry, and resets when switching jobs", async () => {
      const closedJob = {
        ...job,
        job_id: "acme-ml-aaaa1111",
        site: "seek",
        first_seen_at: "2026-10-01T00:00:00Z",
        last_seen_at: "2026-10-05T00:00:00Z",
        date_posted: "2026-10-03",
        closed_at: "2026-10-10T00:00:00Z",
        closed_reason: "url_404",
        company_industry: "Software",
      } as Job;
      const otherJob = { ...job, job_id: "beta-ml-bbbb2222", title: "Platform Engineer" } as Job;
      routes["GET /api/jobs/beta-ml-bbbb2222/match"] = () => json(200, { hasDescription: false, ranking: [] });
      routes["GET /api/jobs/beta-ml-bbbb2222/submitted"] = () => json(200, { submitted: null, changed: false });

      const { rerender } = render(
        <ToastProvider>
          <JobDialog job={closedJob} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      const detailsBtn = screen.getByRole("button", { name: "Details" });
      expect(detailsBtn).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("First seen")).not.toBeInTheDocument();
      expect(screen.queryByText("Last seen")).not.toBeInTheDocument();
      expect(screen.queryByText("Software")).not.toBeInTheDocument();

      await userEvent.click(detailsBtn);
      expect(detailsBtn).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByText("First seen")).toBeInTheDocument();
      expect(screen.getByText("Last seen")).toBeInTheDocument();
      expect(screen.getByText("Closed", { selector: ".lifecycle-badge" })).toBeInTheDocument();
      expect(screen.getByText(/url_404/)).toBeInTheDocument();
      expect(screen.getByText("Later than the first sighting")).toBeInTheDocument();
      expect(screen.getByText("Software")).toBeInTheDocument();

      rerender(
        <ToastProvider>
          <JobDialog job={otherJob} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      expect(screen.getByRole("button", { name: "Details" })).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("First seen")).not.toBeInTheDocument();
      await waitFor(() => expect(calls("GET /api/jobs/beta-ml-bbbb2222/submitted")).toHaveLength(1));
      await screen.findByText("No description");
    });

    it("renders a sticky footer outside the scrolling body with triage/status left and Apply directly right", async () => {
      const untriagedDirect = {
        ...job,
        status: "" as const,
        job_url_direct: "https://company.example/apply",
      } as Job;
      render(
        <ToastProvider>
          <JobDialog job={untriagedDirect} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
        </ToastProvider>
      );
      await screen.findByRole("combobox", { name: "Resume" });
      const dialog = screen.getByRole("dialog");
      const body = dialog.querySelector(".drawer-body") as HTMLElement;
      const footer = dialog.querySelector(".drawer-footer") as HTMLElement;
      expect(footer).not.toBeNull();
      expect(body.contains(footer)).toBe(false);
      expect(within(footer).getByRole("button", { name: "Shortlist" })).toBeInTheDocument();
      expect(within(footer).getByRole("button", { name: "Skip" })).toBeInTheDocument();
      expect(within(footer).getByRole("button", { name: /^Status of/ })).toBeInTheDocument();
      const apply = within(footer).getByRole("link", { name: "Apply directly" });
      expect(apply).toHaveAttribute("href", "https://company.example/apply");
      expect(apply).toHaveClass("btn-primary");
    });
  });
});

describe("jobspy-update-notice", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("JobspyUpdateNotice", () => {
    it("warns with both versions and the update commands when JobSpy is outdated", async () => {
      fetchMock.mockResolvedValue(json(200, { installed: "1.4.1", latest: "1.6.0", outdated: true }));
      render(<JobspyUpdateNotice />);
      const notice = await screen.findByRole("status");
      expect(notice).toHaveTextContent("1.4.1");
      expect(notice).toHaveTextContent("1.6.0");
      expect(notice).toHaveTextContent("uv lock --upgrade-package python-jobspy");
      expect(notice).toHaveTextContent("uv sync");
      expect(fetchMock).toHaveBeenCalledWith("/api/jobspy-version");
    });

    it("shows nothing when JobSpy is current", async () => {
      fetchMock.mockResolvedValue(json(200, { installed: "1.6.0", latest: "1.6.0", outdated: false }));
      const { container } = render(<JobspyUpdateNotice />);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(container).toBeEmptyDOMElement();
    });

    it("shows nothing when the request fails", async () => {
      fetchMock.mockRejectedValue(new Error("offline"));
      const { container } = render(<JobspyUpdateNotice />);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
    });

    it("shows nothing when the server answers with an error", async () => {
      fetchMock.mockResolvedValue(json(500, { error: "boom" }));
      const { container } = render(<JobspyUpdateNotice />);
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
    });
  });
});
