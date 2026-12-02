import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { JobsToolbar } from "@/shared/ui/jobs-toolbar";
import { allCss, rule } from "@/tests/css";

import { Disclosure } from "@/shared/ui/disclosure";
import { Pagination } from "@/shared/ui/pagination";
import ProfilePage from "@/app/profile/page";
import { LogSpoiler } from "@/features/scrape/ui/run-output";
import { ScheduleSelect } from "@/features/scrape/ui/schedule-select";
import { SourceRunsTable } from "@/features/scrape/ui/source-runs-table";
import type { SourceRunStatus } from "@/server/scrape-status";
import { StatusChip } from "@/shared/ui/job-dialog";
import { TableView } from "@/features/applications/ui/table-view";
import { RunHistory } from "@/features/scrape/ui/run-history";
import type { Job } from "@/server/csv";
import { LIFECYCLE_ICON, LifecycleIcon, STATUS_ICON, StatusIcon } from "@/shared/ui/status-icon";
import { STATUSES } from "@/shared/lib/status";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import { THEME_INIT_SCRIPT } from "@/shared/lib/theme";
import { ToastProvider, type ToastOptions, useToast } from "@/shared/ui/toast";
import { TogglePill } from "@/shared/ui/toggle-pill";
import { ResumeNew } from "@/features/resumes/ui/resume-new";
import { Tooltip } from "@/shared/ui/tooltip";
import { useDismiss } from "@/shared/ui/use-dismiss";
import ScrapePage from "@/app/scrape/page";
import { useScrapeRun } from "@/features/scrape/ui/use-scrape-run";
import userEventLibrary from "@testing-library/user-event";
import { setupUserEvent, userEvent } from "@/tests/user-event";

describe("button-roles", () => {
  function toolbar() {
    render(
      <JobsToolbar query="" onSearch={vi.fn()} filterCount={0} open={false} onToggleFilters={vi.fn()} onAddJob={vi.fn()} />,
    );
  }

  describe("button roles on the jobs toolbar", () => {
    it("fills Add job as the primary action", () => {
      toolbar();
      expect(screen.getByRole("button", { name: "Add job" })).toHaveClass("btn-primary");
    });

    it("keeps Search, Filters and Export CSV secondary", () => {
      toolbar();
      expect(screen.getByRole("button", { name: "Search" })).toHaveClass("btn-secondary");
      expect(screen.getByRole("button", { name: "Filters" })).toHaveClass("btn-secondary");
      expect(screen.getByRole("link", { name: "Export CSV" })).toHaveClass("btn-secondary");
    });
  });

  describe("button palette", () => {
    it("reads primary button text from the panel token so it stays legible in both themes", () => {
      expect(rule(allCss, ".btn-primary").color).toBe("var(--app-panel)");
    });
  });
});

describe("disclosure", () => {
  describe("Disclosure", () => {
    it("is folded by default and opens on a click", async () => {
      render(
        <Disclosure title="Run history" meta="(3 runs)">
          <p>Body</p>
        </Disclosure>,
      );
      const details = screen.getByText("Run history").closest("details") as HTMLDetailsElement;
      expect(details).toHaveClass("disclosure");
      expect(details.open).toBe(false);
      expect(screen.getByText("(3 runs)")).toBeInTheDocument();
      await userEvent.click(screen.getByText("Run history"));
      expect(details.open).toBe(true);
      expect(screen.getByText("Body")).toBeInTheDocument();
    });
  });
});

describe("pagination-component", () => {
  describe("Pagination component", () => {
    it("renders nothing when there is only one page", () => {
      const { container, rerender } = render(<Pagination page={1} pageCount={1} onChange={() => {}} />);
      expect(container).toBeEmptyDOMElement();

      rerender(<Pagination page={1} pageCount={0} onChange={() => {}} />);
      expect(container).toBeEmptyDOMElement();
    });

    it("renders navigation, aria-current on the active page, and ellipses", () => {
      const { container } = render(<Pagination page={5} pageCount={10} onChange={() => {}} />);
      const nav = screen.getByRole("navigation", { name: "Pagination" });
      expect(nav).toHaveClass("pagination");

      const scoped = within(nav);
      const active = scoped.getByRole("button", { name: "5" });
      expect(active).toHaveAttribute("aria-current", "page");
      expect(active).toHaveClass("btn", "btn-primary");

      const other = scoped.getByRole("button", { name: "1" });
      expect(other).not.toHaveAttribute("aria-current");
      expect(other).toHaveClass("btn", "btn-secondary");

      const ellipses = container.querySelectorAll('span[aria-hidden="true"]');
      expect(ellipses).toHaveLength(2);
      ellipses.forEach((el) => expect(el).toHaveTextContent("…"));
    });

    it("disables Previous on page 1 and Next on the last page", () => {
      const { rerender } = render(<Pagination page={1} pageCount={5} onChange={() => {}} />);
      expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();

      rerender(<Pagination page={5} pageCount={5} onChange={() => {}} />);
      expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    });

    it("calls onChange with the target page on Previous, numbered, and Next clicks", async () => {
      const onChange = vi.fn();
      render(<Pagination page={3} pageCount={5} onChange={onChange} />);

      await userEvent.click(screen.getByRole("button", { name: "Previous" }));
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      await userEvent.click(screen.getByRole("button", { name: "5" }));

      expect(onChange.mock.calls).toEqual([[2], [4], [5]]);
    });
  });
});

describe("profile-active-tag", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/profiles") return { ok: true, json: async () => ({ profiles: ["alice", "bob"], active: "alice" }) };
        throw new Error(`Unexpected request: ${String(url)}`);
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  describe("profile list Active tag", () => {
    it("sits in the actions group so it right-aligns with the row's buttons", async () => {
      render(<ProfilePage />);
      const alice = (await screen.findByText("alice")).closest("li") as HTMLElement;
      const actions = alice.querySelector(".profile-actions") as HTMLElement;
      expect(within(actions).getByText("Active")).toBeInTheDocument();
      expect(actions.firstElementChild).toHaveTextContent("Active");
    });

    it("shows no tag on a profile that is not active", async () => {
      render(<ProfilePage />);
      const bob = (await screen.findByText("bob")).closest("li") as HTMLElement;
      expect(within(bob).queryByText("Active")).not.toBeInTheDocument();
    });
  });
});

describe("run-output", () => {
  it("scrolls the log container when a line arrives", () => {
    const { container, rerender } = render(<LogSpoiler log="first" isRunning />);
    const body = container.querySelector(".log-body") as HTMLElement;
    Object.defineProperty(body, "scrollHeight", { value: 100 });
    rerender(<LogSpoiler log={"first\nsecond"} isRunning />);
    expect(body.scrollTop).toBe(100);
  });
});

describe("schedule-select", () => {
  describe("ScheduleSelect", () => {
    it("shows Off for a null value", () => {
      render(<ScheduleSelect value={null} onChange={vi.fn()} />);
      expect(screen.getByLabelText("Schedule")).toHaveDisplayValue("Off");
    });
  
    it("shows the preset label for a preset expression", () => {
      render(<ScheduleSelect value="0 8 * * 1" onChange={vi.fn()} />);
      expect(screen.getByLabelText("Schedule")).toHaveDisplayValue("Monday 8 AM (server time)");
    });
  
    it("calls onChange with the cron string when a preset is picked", async () => {
      const onChange = vi.fn();
      render(<ScheduleSelect value={null} onChange={onChange} />);
      await userEvent.selectOptions(screen.getByLabelText("Schedule"), "Daily 8 AM (server time)");
      expect(onChange).toHaveBeenCalledWith("0 8 * * *");
    });
  
    it("calls onChange with null when Off is picked", async () => {
      const onChange = vi.fn();
      render(<ScheduleSelect value="0 8 * * *" onChange={onChange} />);
      await userEvent.selectOptions(screen.getByLabelText("Schedule"), "Off");
      expect(onChange).toHaveBeenCalledWith(null);
    });
  
    it("adds no explanatory prose under the schedule", () => {
      render(<ScheduleSelect value={null} onChange={() => {}} />);
      expect(screen.queryByText(/times use server time/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/only while the server is running/i)).not.toBeInTheDocument();
    });
  
    it("hides the cron input for presets", () => {
      render(<ScheduleSelect value="0 8 * * *" onChange={vi.fn()} />);
      expect(screen.queryByLabelText("Cron expression")).not.toBeInTheDocument();
    });
  
    it("shows Custom and the expression for an unknown value", () => {
      render(<ScheduleSelect value="*/15 * * * *" onChange={vi.fn()} />);
      expect(screen.getByLabelText("Schedule")).toHaveDisplayValue("Custom");
      expect(screen.getByLabelText("Cron expression")).toHaveValue("*/15 * * * *");
    });
  
    it("shows an empty cron input after Custom is picked, without calling onChange", async () => {
      const onChange = vi.fn();
      render(<ScheduleSelect value={null} onChange={onChange} />);
      await userEvent.selectOptions(screen.getByLabelText("Schedule"), "Custom");
      expect(screen.getByLabelText("Cron expression")).toHaveValue("");
      expect(onChange).not.toHaveBeenCalled();
    });
  
    it("calls onChange when the user types a custom expression", async () => {
      const onChange = vi.fn();
      render(<ScheduleSelect value="*/15 * * * *" onChange={onChange} />);
      await userEvent.type(screen.getByLabelText("Cron expression"), "0");
      expect(onChange).toHaveBeenLastCalledWith("*/15 * * * *0");
    });
  });
});

describe("source-runs-table", () => {
  const RUNS: SourceRunStatus[] = [
    {
      site: "linkedin",
      attempts: 2,
      succeeded: 2,
      failed: 0,
      skipped: 0,
      jobs: 20,
      duration_ms: 1500,
      error: null,
    },
    {
      site: "indeed",
      attempts: 1,
      succeeded: 0,
      failed: 1,
      skipped: 0,
      jobs: 0,
      duration_ms: 800,
      error: "blocked by the board",
    },
    {
      site: "google",
      attempts: 0,
      succeeded: 0,
      failed: 0,
      skipped: 1,
      jobs: 0,
      duration_ms: 0,
      error: null,
    },
  ];
  
  describe("SourceRunsTable", () => {
    it("shows each source with its result", () => {
      render(<SourceRunsTable runs={RUNS} />);
  
      expect(screen.getByRole("columnheader", { name: "Source" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Sources" })).not.toBeInTheDocument();
      expect(screen.getByText("LinkedIn")).toBeInTheDocument();
      expect(screen.getByText("Indeed")).toBeInTheDocument();
      expect(screen.getByText("Google Jobs")).toBeInTheDocument();
      expect(screen.getByText("OK")).toBeInTheDocument();
      expect(screen.getByText("Failed")).toBeInTheDocument();
      expect(screen.getByText("Skipped")).toBeInTheDocument();
    });
  
    it("shows the job count, duration and error", () => {
      render(<SourceRunsTable runs={RUNS} />);
  
      expect(screen.getByText("20")).toBeInTheDocument();
      expect(screen.getByText("1.5s")).toBeInTheDocument();
      expect(screen.getByText("blocked by the board")).toBeInTheDocument();
    });
  
    it("renders nothing when there is no run", () => {
      const { container } = render(<SourceRunsTable runs={[]} />);
      expect(container).toBeEmptyDOMElement();
    });
  });
});

describe("status-chip-icons", () => {
  function job(id: string, status: string): Job {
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
    } as unknown as Job;
  }

  function renderTable(jobs: Job[]) {
    render(<TableView jobs={jobs} crawlAt={null} pending={new Set()} onChange={vi.fn()} onOpen={() => {}} />);
  }

  describe("Icon-only status chip in the table", () => {
    it("names the chip by its word and shows only the icon", () => {
      renderTable([job("a", "applied")]);
      const row = screen.getByText("Title a").closest("tr")!;
      const chip = within(row).getByRole("img", { name: "Applied" });
      expect(chip).toHaveClass("status-chip", "status-chip--applied");
      expect(chip.querySelector("svg")).toHaveClass("lucide-send");
      expect(chip).toHaveTextContent("");
    });

    it("shows the word as a tooltip on hover", async () => {
      renderTable([job("a", "interview")]);
      const row = screen.getByText("Title a").closest("tr")!;
      await userEvent.hover(within(row).getByRole("img", { name: "Interview" }));
      expect(screen.getByRole("tooltip")).toHaveTextContent("Interview");
    });

    it("shows no chip and no tooltip for an untriaged row", () => {
      renderTable([job("a", "")]);
      const row = screen.getByText("Title a").closest("tr")!;
      expect(within(row).getByText("Untriaged")).toHaveClass("sr-only");
      expect(within(row).queryByRole("img", { name: "Untriaged" })).not.toBeInTheDocument();
    });
  });

  describe("Row action buttons", () => {
    it("keep the verb as the accessible name and show it as a tooltip", async () => {
      renderTable([job("a", "applied")]);
      const row = screen.getByText("Title a").closest("tr")!;
      const button = within(row).getByRole("button", { name: "Interview" });
      expect(button).toHaveClass("row-action-btn", "row-action-btn--icon", "status-chip--interview");
      expect(button.querySelector("svg")).toHaveClass("lucide-message-square");
      await userEvent.hover(button);
      expect(screen.getByRole("tooltip")).toHaveTextContent("Interview");
      expect(button).toHaveAttribute("aria-describedby", screen.getByRole("tooltip").id);
    });
  });

  describe("Status chip in the dialog", () => {
    it("shows the icon and the word", () => {
      const { container } = render(<StatusChip status="offer" />);
      const chip = screen.getByText("Offer");
      expect(chip).toHaveClass("status-chip", "status-chip--offer");
      expect(container.querySelector("svg")).toHaveClass("lucide-gift");
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });

  describe("Scrape run history status", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({
          ok: true,
          json: async () => [
            { started_at: "2026-09-01T10:00:00Z", finished_at: "2026-09-01T10:01:00Z", status: "done", new_jobs: 3, total_jobs: 9 },
            { started_at: "2026-09-02T10:00:00Z", finished_at: "2026-09-02T10:00:30Z", status: "error", new_jobs: 0, total_jobs: 0 },
          ],
        }))
      );
    });
    afterEach(() => vi.unstubAllGlobals());

    it("shows the status as plain text with no chip", async () => {
      const { container } = render(<RunHistory />);
      await screen.findAllByText("done");
      const done = screen.getByText("done");
      expect(done).not.toHaveClass("status-chip");
      expect(done.className).toBe("");
      expect(screen.getByText("error")).not.toHaveClass("status-chip");
      expect(container.querySelector(".status-chip")).toBeNull();
    });
  });

  describe("Filter panel status pills", () => {
    it("show the icon, label and count with an accessible name", async () => {
      const { FilterPanel } = await import("@/shared/ui/filter-panel");
      const { FACET_FILTERS } = await import("@/shared/lib/facets");
      const empty = Object.fromEntries(FACET_FILTERS.map(({ key }) => [key, []]));
      render(
        <FilterPanel
          counts={{ new: 3, "": 2, shortlisted: 1, applied: 4, interview: 0, offer: 0, accepted: 0, rejected: 0, skipped: 0 } as never}
          statuses={new Set()}
          newOnly={false}
          onToggleStatus={vi.fn()}
          onToggleNew={vi.fn()}
          choices={empty as never}
          facets={empty as never}
          onFacet={vi.fn()}
          canClear={false}
          onClear={vi.fn()}
        />
      );
      const applied = screen.getByRole("button", { name: "Applied 4" });
      expect(within(applied).getByText("Applied")).toBeVisible();
      expect(within(applied).getByText("4")).toBeVisible();
      expect(applied.querySelector("svg")).toHaveClass("lucide-send");
      expect(screen.getByRole("button", { name: "New 3" }).querySelector("svg")).toHaveClass("lucide-inbox");
      await userEvent.hover(applied);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });

  describe("Kanban column header", () => {
    it("shows the icon and the word", async () => {
      const { KanbanView } = await import("@/features/applications/ui/kanban-view");
      const { COLUMNS } = await import("@/shared/lib/applications-types");
      const byStatus = Object.fromEntries(COLUMNS.map((s) => [s, []]));
      render(<KanbanView byStatus={byStatus as never} pending={new Set()} onChange={vi.fn()} onOpen={() => {}} />);
      const header = screen.getByText("Applied", { selector: ".status-chip" });
      expect(header.querySelector("svg")).toHaveClass("lucide-send");
    });
  });
});

describe("status-icon", () => {
  describe("STATUS_ICON", () => {
    it("has an icon for every status, untriaged included", () => {
      for (const status of STATUSES) expect(STATUS_ICON[status]).toBeDefined();
    });

    it("uses one icon per status", () => {
      const icons = STATUSES.map((status) => STATUS_ICON[status]);
      expect(new Set(icons).size).toBe(STATUSES.length);
    });
  });

  describe("StatusIcon", () => {
    it("renders the mapped icon, hidden from assistive tech, with no text", () => {
      const { container } = render(<StatusIcon status="applied" />);
      const svg = container.querySelector("svg");
      expect(svg).toHaveClass("lucide-send");
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(container.textContent).toBe("");
    });

    it("falls back to the untriaged icon for an unknown status", () => {
      const { container } = render(<StatusIcon status={"mystery" as never} />);
      expect(container.querySelector("svg")).toHaveClass("lucide-circle-dashed");
    });

    it("takes a size", () => {
      const { container } = render(<StatusIcon status="offer" size={20} />);
      expect(container.querySelector("svg")).toHaveAttribute("width", "20");
    });
  });

  describe("LifecycleIcon", () => {
    it("maps new, stale, closed and remote to their icons", () => {
      expect(LIFECYCLE_ICON.new).toBeDefined();
      expect(LIFECYCLE_ICON.stale).toBeDefined();
      expect(LIFECYCLE_ICON.closed).toBeDefined();
      expect(LIFECYCLE_ICON.remote).toBeDefined();
      const expected = { new: "lucide-inbox", stale: "lucide-clock", closed: "lucide-lock", remote: "lucide-globe" };
      for (const kind of ["new", "stale", "closed", "remote"] as const) {
        const { container, unmount } = render(<LifecycleIcon kind={kind} />);
        expect(container.querySelector("svg")).toHaveClass(expected[kind]);
        expect(container.textContent).toBe("");
        unmount();
      }
    });
  });
});

describe("theme-toggle", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  describe("ThemeToggle", () => {
    it("starts on System and cycles Light, Dark, System", async () => {
      render(<ThemeToggle />);
      const button = screen.getByRole("button", { name: "System" });

      await userEvent.click(button);
      expect(button).toHaveAccessibleName("Light");
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
      expect(localStorage.getItem("theme")).toBe("light");

      await userEvent.click(button);
      expect(button).toHaveAccessibleName("Dark");
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

      await userEvent.click(button);
      expect(button).toHaveAccessibleName("System");
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
      expect(localStorage.getItem("theme")).toBe("system");
    });

    it("shows a sun, moon or monitor icon with no visible text", async () => {
      render(<ThemeToggle />);
      const button = screen.getByRole("button", { name: "System" });
      expect(button).toHaveTextContent("");
      expect(button.querySelector("svg")).toHaveAttribute("data-icon", "monitor");

      await userEvent.click(button);
      expect(button.querySelector("svg")).toHaveAttribute("data-icon", "sun");
      await userEvent.click(button);
      expect(button.querySelector("svg")).toHaveAttribute("data-icon", "moon");
    });

    it("restores the saved theme on mount", async () => {
      localStorage.setItem("theme", "dark");
      render(<ThemeToggle />);
      expect(await screen.findByRole("button", { name: "Dark" })).toBeInTheDocument();
    });
  });

  describe("THEME_INIT_SCRIPT", () => {
    it("applies a saved light or dark theme before paint", () => {
      localStorage.setItem("theme", "dark");
      new Function(THEME_INIT_SCRIPT)();
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    });

    it("leaves the attribute off for system or unknown values", () => {
      localStorage.setItem("theme", "system");
      new Function(THEME_INIT_SCRIPT)();
      expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    });
  });
});

describe("toast", () => {
  function Trigger({ options }: { options: ToastOptions }) {
    const toast = useToast();
    return (
      <button type="button" onClick={() => toast(options)}>
        Show
      </button>
    );
  }
  
  describe("ToastProvider", () => {
    it("renders a button action and dismisses on click", async () => {
      const onAction = vi.fn();
      render(
        <ToastProvider>
          <Trigger options={{ message: "Saved.", action: { label: "Undo", onAction } }} />
        </ToastProvider>
      );
      await userEvent.click(screen.getByRole("button", { name: "Show" }));
      expect(screen.getByText("Saved.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    });
  
    it("renders an action link when href is provided and dismisses on click", async () => {
      render(
        <ToastProvider>
          <Trigger
            options={{
              kind: "error",
              message: "Conflict in 2 places. Fork unchanged.",
              action: { label: "Resolve", href: "/resume/merge?tag=fork" },
            }}
          />
        </ToastProvider>
      );
      await userEvent.click(screen.getByRole("button", { name: "Show" }));
      const link = screen.getByRole("link", { name: "Resolve" });
      expect(link).toHaveAttribute("href", "/resume/merge?tag=fork");
      await userEvent.click(link);
      expect(screen.queryByRole("link", { name: "Resolve" })).not.toBeInTheDocument();
    });
  
    it("renders multiple lines with inline links", async () => {
      render(
        <ToastProvider>
          <Trigger
            options={{
              kind: "error",
              lines: [
                <span key="c1">
                  Conflict: <a href="/resume/merge?tag=f1">f1</a>
                </span>,
                <span key="c2">
                  Conflict: <a href="/resume/merge?tag=f2">f2</a>
                </span>,
                <span key="f">Failed: 1</span>,
              ],
            }}
          />
        </ToastProvider>
      );
      await userEvent.click(screen.getByRole("button", { name: "Show" }));
      const region = screen.getByRole("status");
      expect(region.querySelectorAll(".app-toast-line")).toHaveLength(3);
      expect(screen.getByRole("link", { name: "f1" })).toHaveAttribute("href", "/resume/merge?tag=f1");
      expect(screen.getByRole("link", { name: "f2" })).toHaveAttribute("href", "/resume/merge?tag=f2");
      expect(screen.getByText("Failed: 1")).toBeInTheDocument();
    });
    describe("queue", () => {
      afterEach(() => {
        vi.useRealTimers();
      });
  
      function Multi() {
        const toast = useToast();
        return (
          <button type="button" onClick={() => toast({ message: `Toast ${++Multi.count}` })}>
            Show
          </button>
        );
      }
      Multi.count = 0;
  
      function setup() {
        vi.useFakeTimers();
        Multi.count = 0;
        render(
          <ToastProvider>
            <Multi />
          </ToastProvider>
        );
        return () => fireEvent.click(screen.getByRole("button", { name: "Show" }));
      }
  
      it("stacks toasts in order instead of replacing the previous one", () => {
        const show = setup();
        show();
        show();
        const items = screen.getByRole("status").querySelectorAll(".app-toast");
        expect(items).toHaveLength(2);
        expect(items[0]).toHaveTextContent("Toast 1");
        expect(items[1]).toHaveTextContent("Toast 2");
      });
  
      it("keeps at most 3 toasts and drops the oldest", () => {
        const show = setup();
        for (let i = 0; i < 4; i++) show();
        const items = screen.getByRole("status").querySelectorAll(".app-toast");
        expect(items).toHaveLength(3);
        expect(screen.queryByText("Toast 1")).not.toBeInTheDocument();
        expect(screen.getByText("Toast 4")).toBeInTheDocument();
      });
  
      it("expires each toast on its own timer", () => {
        const show = setup();
        show();
        act(() => {
          vi.advanceTimersByTime(5000);
        });
        show();
        act(() => {
          vi.advanceTimersByTime(3000);
        });
        expect(screen.queryByText("Toast 1")).not.toBeInTheDocument();
        expect(screen.getByText("Toast 2")).toBeInTheDocument();
        act(() => {
          vi.advanceTimersByTime(5000);
        });
        expect(screen.queryByText("Toast 2")).not.toBeInTheDocument();
      });
  
      it("dismisses only the clicked toast", () => {
        const show = setup();
        show();
        show();
        fireEvent.click(screen.getAllByRole("button", { name: "Close message" })[0]);
        expect(screen.queryByText("Toast 1")).not.toBeInTheDocument();
        expect(screen.getByText("Toast 2")).toBeInTheDocument();
      });
  
      it("clears pending timers on unmount", () => {
        vi.useFakeTimers();
        const { unmount } = render(
          <ToastProvider>
            <Trigger options={{ message: "Bye" }} />
          </ToastProvider>
        );
        fireEvent.click(screen.getByRole("button", { name: "Show" }));
        expect(vi.getTimerCount()).toBe(1);
        unmount();
        expect(vi.getTimerCount()).toBe(0);
      });
    });
  });
});

describe("toggle-pill", () => {
  describe("TogglePill", () => {
    it("exposes pressed state and variant styling through one control", () => {
      render(
        <div>
          <TogglePill pressed={false}>Inactive</TogglePill>
          <TogglePill pressed variant="segment">Active</TogglePill>
        </div>,
      );

      expect(screen.getByRole("button", { name: "Inactive" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: "Active" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Inactive" })).toHaveClass("toggle-pill");
      expect(screen.getByRole("button", { name: "Active" })).toHaveClass("toggle-pill--segment");
    });

    it("keeps inactive controls transparent in both themes", () => {
      const inactive = rule(allCss, ".toggle-pill");
      expect(inactive.background).toBe("transparent");
      expect(inactive.border).toContain("var(--app-border)");
      expect(rule(allCss, '.toggle-pill[aria-pressed="true"]').background).toContain("var(--app-accent)");
      expect(rule(allCss, ".switch-track").background).toContain("color-mix");
    });

    it("uses the shared segmented control for resume source tabs", () => {
      render(<ResumeNew resumes={[]} onCancel={null} onCreated={() => {}} />);

      const selected = screen.getByRole("tab", { name: "Template" });
      const inactive = screen.getByRole("tab", { name: "Import" });
      expect(selected).toHaveClass("toggle-pill", "toggle-pill--segment");
      expect(selected).toHaveAttribute("aria-selected", "true");
      expect(selected).not.toHaveAttribute("aria-pressed");
      expect(inactive).toHaveAttribute("aria-selected", "false");
      expect(inactive).toHaveAttribute("tabindex", "-1");
    });
  });
});

describe("tooltip", () => {
  function setup() {
    return render(
      <Tooltip label="Shortlist">
        <button type="button">Go</button>
      </Tooltip>
    );
  }

  describe("Tooltip", () => {
    it("keeps the label out of the DOM until hover or focus", () => {
      setup();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      expect(screen.queryByText("Shortlist")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Go" })).not.toHaveAttribute("aria-describedby");
    });

    it("shows the label on hover and links it to the child", async () => {
      setup();
      const button = screen.getByRole("button", { name: "Go" });
      await userEvent.hover(button);
      const tip = screen.getByRole("tooltip");
      expect(tip.parentElement).toBe(document.body);
      expect(tip).toHaveTextContent("Shortlist");
      expect(button).toHaveAttribute("aria-describedby", tip.id);
    });

    it("hides on mouse leave", async () => {
      setup();
      await userEventLibrary.hover(screen.getByRole("button", { name: "Go" }));
      await userEventLibrary.unhover(screen.getByRole("button", { name: "Go" }));
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("clamps the bubble near the top and right of the viewport", async () => {
      const { container } = setup();
      const button = screen.getByRole("button", { name: "Go" });
      const width = document.documentElement.clientWidth || window.innerWidth;
      const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return this === container.firstElementChild ? new DOMRect(width - 10, 1, 10, 20) : new DOMRect(0, 0, 80, 20);
      });
      try {
        await userEvent.hover(button);
        expect(screen.getByRole("tooltip")).toHaveStyle({ left: `${width - 88}px`, top: "27px" });
      } finally {
        rect.mockRestore();
      }
    });

    it("shows on keyboard focus and hides on blur", async () => {
      setup();
      await userEvent.tab();
      expect(screen.getByRole("tooltip")).toHaveTextContent("Shortlist");
      await userEvent.tab();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("hides on Escape while the child keeps focus", async () => {
      setup();
      await userEvent.tab();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Go" })).toHaveFocus();
    });

    it("keeps the child's own handlers", async () => {
      let clicked = 0;
      render(
        <Tooltip label="Skip">
          <button type="button" onClick={() => clicked++}>
            Go
          </button>
        </Tooltip>
      );
      await userEvent.click(screen.getByRole("button", { name: "Go" }));
      expect(clicked).toBe(1);
    });
  });
});

describe("use-dismiss", () => {
  function Probe({ active, onDismiss }: { active: boolean; onDismiss: () => void }) {
    useDismiss(active, ".inside", onDismiss);
    return (
      <div>
        <button className="inside">in</button>
        <button className="outside">out</button>
      </div>
    );
  }

  describe("useDismiss", () => {
    it("dismisses on a mousedown outside", () => {
      const onDismiss = vi.fn();
      const { container } = render(<Probe active onDismiss={onDismiss} />);
      fireEvent.mouseDown(container.querySelector(".outside")!);
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("ignores a mousedown inside", () => {
      const onDismiss = vi.fn();
      const { container } = render(<Probe active onDismiss={onDismiss} />);
      fireEvent.mouseDown(container.querySelector(".inside")!);
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("dismisses on Escape only", () => {
      const onDismiss = vi.fn();
      render(<Probe active onDismiss={onDismiss} />);
      fireEvent.keyDown(document, { key: "a" });
      expect(onDismiss).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("does nothing while inactive", () => {
      const onDismiss = vi.fn();
      const { container } = render(<Probe active={false} onDismiss={onDismiss} />);
      fireEvent.mouseDown(container.querySelector(".outside")!);
      fireEvent.keyDown(document, { key: "Escape" });
      expect(onDismiss).not.toHaveBeenCalled();
    });
  });
});

describe("scrape-keywords", () => {
  const config = {
    job: ["Current Role"],
    location: ["Australia"],
    results_wanted: 20,
    site_name: ["linkedin"],
    workers: 4,
    title_exclude: [],
    exclude_companies: [],
    companies: [],
    providers: [],
    schedule: null,
  };
  const idle = {
    status: "idle",
    started_at: null,
    finished_at: null,
    new_jobs: null,
    total_jobs: null,
    error: null,
    pid: null,
    source_runs: [],
  };
  
  let calls: { url: string; method: string; body?: unknown }[];
  let keywordsReply: { ok: boolean; status: number; body: unknown };
  let configPutGate: Promise<void> | null;
  let releaseConfigPut: (() => void) | null;
  
  beforeEach(() => {
    config.job = ["Current Role"];
    config.location = ["Australia"];
    calls = [];
    keywordsReply = { ok: true, status: 200, body: { keywords: ["Saved A", "Saved B"] } };
    configPutGate = null;
    releaseConfigPut = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const reply = (body: unknown, status = 200) => ({
          ok: status < 400,
          status,
          json: async () => body,
          text: async () => "",
        });
        if (url === "/api/scrape/config" && method === "PUT" && configPutGate) await configPutGate;
        if (url === "/api/keywords" && method === "GET") {
          return reply(keywordsReply.body, keywordsReply.status);
        }
        if (url === "/api/keywords") return reply(init?.body ? JSON.parse(String(init.body)) : { keywords: [] });
        if (url === "/api/scrape/config") return reply(config);
        if (url === "/api/scrape/status") return reply(idle);
        if (url === "/api/scrape/history") return reply([]);
        return reply({});
      })
    );
  });
  
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  
  describe("Job titles save and load", () => {
    it("gives the latest notice its full duration", async () => {
      render(<ScrapePage />);
      const save = await screen.findByLabelText("Save job titles");
      vi.useFakeTimers();
      try {
        await act(async () => { fireEvent.click(save); });
        act(() => vi.advanceTimersByTime(2000));
        await act(async () => { fireEvent.click(save); });
        act(() => vi.advanceTimersByTime(1000));
        expect(screen.getByText("1 job title saved")).toBeInTheDocument();
        act(() => vi.advanceTimersByTime(2000));
        expect(screen.queryByText("1 job title saved")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  
    it("has no import button", async () => {
      render(<ScrapePage />);
      await screen.findByLabelText("Save job titles");
      expect(screen.queryByText(/import from keywords\.txt/i)).not.toBeInTheDocument();
    });
  
    it("saves the current titles through the icon", async () => {
      render(<ScrapePage />);
      await userEventLibrary.click(await screen.findByLabelText("Save job titles"));
  
      const save = calls.find((c) => c.url === "/api/keywords" && c.method === "PUT");
      expect(save?.body).toEqual({ keywords: ["Current Role"] });
      expect(await screen.findByText("1 job title saved")).toBeInTheDocument();
    });
  
    it("keeps spaces and a trailing newline while typing job titles", async () => {
      config.job = [];
      render(<ScrapePage />);
      const input = await screen.findByPlaceholderText(/AI Engineer/);
      await userEvent.type(input, "AI Engineer{enter}");
      expect(input).toHaveValue("AI Engineer\n");
    });
  
    it("keeps spaces and a trailing newline while typing locations", async () => {
      config.location = [];
      render(<ScrapePage />);
      const input = await screen.findByLabelText("Locations");
      await userEvent.type(input, "AI Engineer{enter}");
      expect(input).toHaveValue("AI Engineer\n");
    });
  
    it("waits for the latest config save before starting a scrape", async () => {
      configPutGate = new Promise<void>((resolve) => { releaseConfigPut = resolve; });
      render(<ScrapePage />);
      const locations = await screen.findByLabelText("Locations");
      await userEvent.clear(locations);
      await userEvent.type(locations, "Melbourne");
      await userEvent.click(screen.getByRole("button", { name: "Run scrape" }));
      await waitFor(() => expect(calls.some((call) => call.url === "/api/scrape/config" && call.method === "PUT")).toBe(true));
      expect(calls.some((call) => call.url === "/api/scrape/run")).toBe(false);
      releaseConfigPut?.();
      await waitFor(() => expect(calls.some((call) => call.url === "/api/scrape/run")).toBe(true));
    });
  
    it("starts with the loaded config when no edit is pending", async () => {
      render(<ScrapePage />);
      await screen.findByLabelText("Locations");
      await userEvent.click(screen.getByRole("button", { name: "Run scrape" }));
      await waitFor(() => expect(calls.some((call) => call.url === "/api/scrape/run")).toBe(true));
    });
  
    it("loads the saved titles through the icon and keeps them in the config", async () => {
      render(<ScrapePage />);
      await userEvent.click(await screen.findByLabelText("Load job titles"));
  
      await waitFor(() =>
        expect(screen.getByPlaceholderText(/AI Engineer/)).toHaveValue("Saved A\nSaved B")
      );
      expect(await screen.findByText("2 job titles loaded")).toBeInTheDocument();
      await waitFor(() => {
        const put = calls.filter((c) => c.url === "/api/scrape/config" && c.method === "PUT").at(-1);
        expect((put?.body as { job: string[] }).job).toEqual(["Saved A", "Saved B"]);
      });
    });
  
    it("says so when the profile has no saved list, and keeps the titles", async () => {
      keywordsReply = { ok: false, status: 404, body: { error: "No saved job titles for this profile" } };
      render(<ScrapePage />);
      await userEvent.click(await screen.findByLabelText("Load job titles"));
  
      expect(await screen.findByText("No saved job titles")).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/AI Engineer/)).toHaveValue("Current Role");
    });
  });
});

describe("scrape-layout", () => {
  const config = {
    job: ["A"],
    location: ["Australia"],
    results_wanted: 20,
    site_name: ["linkedin"],
    workers: 4,
    title_exclude: [],
    exclude_companies: [],
    companies: [],
    providers: [],
    schedule: null,
  };
  const done = {
    status: "done",
    started_at: "2026-08-01T00:00:00Z",
    finished_at: "2026-08-01T00:01:00Z",
    new_jobs: 3,
    total_jobs: 9,
    error: null,
    pid: null,
    source_runs: [],
  };
  
  let calls: { url: string; method: string; body?: unknown }[];
  let runStatus: Record<string, unknown>;
  let boards: { entry: string; name: string; jobs: number }[];
  let putOk: boolean;
  let getOk: boolean;
  let runOffline: boolean;
  let cancelResponse: Promise<Response>;
  
  beforeEach(() => {
    calls = [];
    runStatus = done;
    putOk = true;
    getOk = true;
    runOffline = false;
    cancelResponse = Promise.resolve(Response.json({ status: "cancelled" }));
    boards = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url === "/api/scrape/cancel") return cancelResponse;
        if (url === "/api/scrape/run" && runOffline) throw new TypeError("Offline");
        if (url === "/api/scrape/config" && method === "GET" && !getOk) return new Response(null, { status: 500 });
        if (url === "/api/jobspy-version") return Response.json({ installed: "1", latest: "2", outdated: true });
        if (url === "/api/scrape/config" && method === "PUT") {
          return { ok: putOk, status: putOk ? 200 : 500, json: async () => ({ error: "disk full" }), text: async (): Promise<string> => "" };
        }
        const body =
          url === "/api/scrape/config"
            ? config
            : url === "/api/scrape/status"
              ? runStatus
              : url === "/api/scrape/history"
                ? []
                : url === "/api/boards/discovered"
                  ? { boards }
                  : {};
        return { ok: true, status: 200, json: async () => body, text: async (): Promise<string> => "" };
      })
    );
  });
  
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  
  describe("Scrape layout", () => {
    it("reserves a fixed Cancel slot even while idle", async () => {
      const { container } = render(<ScrapePage />);
      await screen.findByRole("button", { name: "Run scrape" });
      expect(screen.queryByRole("button", { name: "Cancel scrape" })).toBeNull();
      expect(container.querySelector(".scrape-cancel-slot")).toBeEmptyDOMElement();
      expect(rule(allCss, ".scrape-cancel-slot")["inline-size"]).toBeTruthy();
      expect(rule(allCss, ".scrape-actions")["display"]).toBe("flex");
      expect(allCss).toMatch(/\.settings-head \.scrape-actions \{\s*grid-column: 1 \/ -1;/);
    });
  
    it("keeps Run scrape flush right: the reserved Cancel slot sits before it, never after", async () => {
      const { container } = render(<ScrapePage />);
      const run = await screen.findByRole("button", { name: "Run scrape" });
      const actions = container.querySelector(".scrape-actions") as HTMLElement;
      expect(actions.lastElementChild).toBe(run);
      expect(rule(allCss, ".scrape-actions")["justify-content"]).toBe("flex-end");
    });
  
    it("cancels once on repeat clicks, reports cancellation and re-enables Run scrape", async () => {
      const pending = Promise.withResolvers<Response>();
      cancelResponse = pending.promise;
      render(<ScrapePage />);
      await userEvent.click(await screen.findByRole("button", { name: "Run scrape" }));
      const cancel = await screen.findByRole("button", { name: "Cancel scrape" });
      expect(cancel).toHaveTextContent("Cancel");
      fireEvent.click(cancel);
      expect(cancel).toBeDisabled();
      fireEvent.click(cancel);
      expect(calls.filter(({ url, method }) => url === "/api/scrape/cancel" && method === "POST")).toHaveLength(1);
      pending.resolve(Response.json({ status: "cancelled" }));
      expect(await screen.findByText("Scrape cancelled")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Run scrape" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Cancel scrape" })).toBeNull();
    });
  
    it("deduplicates cancel calls made before the hook re-renders", async () => {
      runStatus = { ...done, status: "running" };
      const pending = Promise.withResolvers<Response>();
      cancelResponse = pending.promise;
      const { result } = renderHook(useScrapeRun);
      await waitFor(() => expect(result.current.isRunning).toBe(true));
      act(() => {
        void result.current.cancel();
        void result.current.cancel();
      });
      expect(calls.filter(({ url }) => url === "/api/scrape/cancel")).toHaveLength(1);
      expect(result.current.isCancelling).toBe(true);
      await act(async () => pending.resolve(Response.json({ status: "cancelled" })));
      expect(result.current.isRunning).toBe(false);
    });
  
    it("shows the cancellation error and lets the user try again", async () => {
      runStatus = { ...done, status: "running" };
      cancelResponse = Promise.resolve(Response.json({ error: "Could not stop scrape" }, { status: 500 }));
      render(<ScrapePage />);
      const cancel = await screen.findByRole("button", { name: "Cancel scrape" });
      await userEvent.click(cancel);
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not stop scrape");
      expect(cancel).toBeEnabled();
    });
  
    it("keeps the version notice below the settings", async () => {
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      const version = await screen.findByText(/python-jobspy 1 is out of date/);
      expect(frame.compareDocumentPosition(version) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  
    it("offers a retry after configuration loading fails", async () => {
      getOk = false;
      render(<ScrapePage />);
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not load scrape settings");
      getOk = true;
      await userEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("group", { name: "Scrape settings" })).toBeInTheDocument();
    });
  
    it("re-enables Run scrape after a network failure", async () => {
      runOffline = true;
      render(<ScrapePage />);
      await userEvent.click(await screen.findByRole("button", { name: "Run scrape" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Failed to start scrape");
      expect(screen.getByRole("button", { name: "Run scrape" })).toBeEnabled();
    });
  
    it("encloses the settings and the run button in one frame", async () => {
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
  
      expect(within(frame).getByLabelText("Job titles")).toBeInTheDocument();
      expect(within(frame).getByRole("checkbox", { name: "Fill descriptions after scrape" })).toBeChecked();
      expect(within(frame).getByLabelText("Locations")).toBeInTheDocument();
      expect(within(frame).getByLabelText("Results per search")).toBeInTheDocument();
      const run = within(frame).getByRole("button", { name: "Run scrape" });
      expect(run.closest(".settings-head")).toBeInTheDocument();
      expect(rule(allCss.slice(allCss.indexOf("\n  .settings-head {")).replace(/^  /gm, ""), ".settings-head")["grid-template-columns"]).toBeTruthy();
    });
  
    it("keeps the status and the log outside the frame", async () => {
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      const outputs = screen.getByRole("region", { name: "Scrape output" });
  
      expect(frame).not.toContainElement(outputs);
      expect(within(outputs).getByText(/new/i)).toBeInTheDocument();
      expect(within(outputs).getByText("Show log")).toBeInTheDocument();
    });
  
    it("shows the source table above the log", async () => {
      runStatus = {
        ...done,
        source_runs: [{ site: "linkedin", attempts: 1, failed: 0, skipped: 0, jobs: 5, duration_ms: 1000, error: null }],
      };
      render(<ScrapePage />);
      const outputs = await screen.findByRole("region", { name: "Scrape output" });
      const table = await within(outputs).findByRole("table", { name: "" }).catch(() => within(outputs).getAllByRole("table")[0]);
      const log = within(outputs).getByText("Show log");
  
      expect(table.compareDocumentPosition(log) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(table.closest(".source-runs")?.nextElementSibling).toBe(log.closest(".disclosure"));
      expect(rule(allCss, ".scrape-output > .source-runs + .disclosure")["margin-top"]).toBe("8px");
      expect(rule(allCss, ".scrape-output > .disclosure")["margin-bottom"]).toBe("0");
    });
  
    it("puts the job sites above the job titles", async () => {
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      const sites = within(frame).getByText("Job sites");
      const titles = within(frame).getByLabelText("Job titles");
  
      expect(sites.compareDocumentPosition(titles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  
    it("shows busy feedback on the same disabled Run button", async () => {
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      const header = within(frame.querySelector(".settings-head") as HTMLElement);
      const run = header.getByRole("button", { name: "Run scrape" });
      await userEvent.click(run);
  
      expect(await header.findByRole("button", { name: "Running…" })).toBe(run);
      expect(run).toBeDisabled();
      expect(run).toHaveAttribute("aria-busy", "true");
      expect(run.querySelector(".spinner")).toHaveAttribute("aria-hidden", "true");
      await userEvent.click(run);
      expect(calls.filter(({ url }) => url === "/api/scrape/run")).toHaveLength(1);
    });
  
    it("fixes the Run button width and keeps the running state fully opaque", () => {
      expect(rule(allCss, ".scrape-run-btn")["inline-size"]).toBeTruthy();
      expect(rule(allCss, '.scrape-run-btn[aria-busy="true"]')).toMatchObject({
        opacity: "1",
        cursor: "progress",
      });
    });
  
    it("uses compact scrollable fields and tighter settings spacing", async () => {
      render(<ScrapePage />);
      expect(await screen.findByLabelText("Job titles")).toHaveAttribute("rows", "5");
      expect(screen.getByLabelText("Locations")).toHaveAttribute("rows", "3");
      expect(rule(allCss, ".settings-grid").gap).toBe("16px");
      expect(rule(allCss, ".settings-frame .input--textarea")["overflow-y"]).toBe("auto");
    });
  
    it("does not reserve schedule height for an empty custom expression", () => {
      expect(rule(allCss, ".settings-grid .schedule-custom:empty")).toMatchObject({
        display: "none",
        "min-height": "0",
      });
    });
  
    it("stretches the paired title and location fields with aligned three row minimums", () => {
      expect(rule(allCss, ".settings-grid .settings-textarea-field")).toMatchObject({
        display: "grid",
        "grid-template-rows": "44px minmax(3lh, 1fr) 1lh",
      });
      expect(rule(allCss, ".settings-grid .settings-textarea-field .input--textarea")).toMatchObject({
        "min-height": "3lh",
        "width": "100%",
      });
      expect(rule(allCss, ".settings-grid .form-field-head")["min-height"]).toBe("44px");
      expect(rule(allCss, ".scrape-entry-count").height).toBe("1lh");
    });
  
    it("keeps the Advanced settings touch target at least 44 pixels on mobile", () => {
      expect(allCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.settings-advanced \.switch-row \{\s*min-height: 44px;/);
    });
  
    it("uses the full mobile action row while reserving the Cancel slot", () => {
      expect(allCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.settings-head \.scrape-actions \{[^}]*width: 100%;/);
      expect(allCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.settings-head \.scrape-run-btn \{[^}]*flex: 1 1 auto;[^}]*inline-size: auto;/);
    });
  
    it("styles settings labels and supporting text with the appropriate ink tokens", () => {
      for (const selector of [".settings-title", ".settings-frame .form-label", ".settings-advanced .switch-row"]) {
        expect(rule(allCss, selector)).toMatchObject({ color: "var(--app-ink)", "font-weight": "600" });
      }
      for (const selector of [".save-state", ".muted", ".scrape-entry-count"]) {
        expect(rule(allCss, selector).color).toBe("var(--app-ink-muted)");
      }
    });
  
    it.each([
      ["Job titles", " Engineer \nengineer\n\nDesigner", "3 entries", "1 duplicate"],
      ["Locations", " Sydney \nsydney\nSYDNEY", "3 entries", "2 duplicates"],
    ])("counts trimmed, case-insensitive duplicates in %s without blocking a run", async (label, value, count, warning) => {
      render(<ScrapePage />);
      const input = await screen.findByLabelText(label);
      const field = within(input.closest(".form-field") as HTMLElement);
      const row = (await field.findByText("1 entry")).parentElement;
      fireEvent.change(input, { target: { value } });
      expect(row).toContainElement(field.getByText(count));
      expect(row).toContainElement(field.getByText(warning));
      fireEvent.blur(input);
      await userEvent.click(screen.getByRole("button", { name: "Run scrape" }));
      expect(await screen.findByRole("button", { name: "Running…" })).toBeDisabled();
    });
  
    it("reserves a count row and uses the warning ink for duplicates", () => {
      expect(rule(allCss, ".scrape-entry-count")["min-height"]).toBe("1lh");
      expect(rule(allCss, ".scrape-duplicate-count").color).toBe("var(--app-warning-text)");
    });
  
    it("uses accessible icon labels and omits redundant text", async () => {
      const { container } = render(<ScrapePage />);
      await screen.findByLabelText("Job titles");
      expect(container).not.toHaveTextContent(/one (entry )?per line/i);
      for (const label of ["Save job titles", "Load job titles"]) {
        const button = screen.getByRole("button", { name: label });
        expect(button).toHaveAttribute("aria-label", label);
        expect(button).not.toHaveAttribute("title");
      }
    });
  
    it("hides the optional settings behind an Advanced switch that shows them when on", async () => {
      const user = setupUserEvent();
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      const toggle = within(frame).getByRole("switch", { name: /Advanced settings/ });
  
      expect(toggle).toHaveAttribute("aria-checked", "false");
      expect(within(frame).getByText("0 configured")).toBeInTheDocument();
      expect(within(frame).queryByRole("group", { name: "Advanced settings" })).not.toBeInTheDocument();
  
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-checked", "true");
      const advanced = within(frame).getByRole("group", { name: "Advanced settings" });
      expect(within(advanced).getByLabelText("Company boards")).toBeInTheDocument();
      expect(within(advanced).getByLabelText("Exclude companies")).toBeInTheDocument();
      expect(within(advanced).getByText("ATS crawlers")).toBeInTheDocument();
      expect(within(advanced).getByRole("checkbox", { name: "Lever" })).toBeInTheDocument();
      expect(within(advanced).queryByText("Fetch LinkedIn descriptions")).not.toBeInTheDocument();
      expect(within(frame).queryByText("Fetch LinkedIn descriptions")).not.toBeInTheDocument();
      expect(advanced).not.toContainElement(within(frame).getByText("Job sites"));
      expect(advanced).not.toContainElement(within(frame).getByLabelText("Job titles"));
  
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-checked", "false");
      expect(within(frame).queryByRole("group", { name: "Advanced settings" })).not.toBeInTheDocument();
    });
  
    it("shows whether the settings are saved", async () => {
      const user = setupUserEvent();
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      expect(within(frame).getByRole("status")).toHaveTextContent("All changes saved");
  
      await user.type(within(frame).getByLabelText("Locations"), "x");
      expect(within(frame).getByRole("status")).toHaveTextContent("Unsaved changes");
      await user.tab();
      await waitFor(() => expect(within(frame).getByRole("status")).toHaveTextContent("All changes saved"));
    });
  
    it("shows a save error with a retry", async () => {
      putOk = false;
      const user = setupUserEvent();
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
  
      await user.type(within(frame).getByLabelText("Locations"), "x");
      await user.tab();
      await waitFor(() => expect(within(frame).getByRole("status")).toHaveTextContent("Could not save changes"));
      expect(within(frame).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });
  
    it("lists suggested boards inside Advanced and adds one", async () => {
      boards = [{ entry: "ashby:xero", name: "Xero", jobs: 3 }];
      const user = setupUserEvent();
      render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      await user.click(within(frame).getByRole("switch", { name: /Advanced settings/ }));
      const suggestions = await screen.findByRole("region", { name: "Suggested company boards" });
  
      expect(within(frame).getByRole("group", { name: "Advanced settings" })).toContainElement(suggestions);
      expect(within(suggestions).getByText("Xero")).toBeInTheDocument();
      expect(within(suggestions).getByText("3 saved jobs · Ashby")).toBeInTheDocument();
  
      await user.click(within(suggestions).getByRole("button", { name: "Add Xero" }));
      await waitFor(() =>
        expect(calls.some((c) => c.method === "PUT" && c.url === "/api/scrape/config" &&
          JSON.stringify((c.body as { companies: string[] }).companies) === JSON.stringify(["ashby:xero:Xero"]))).toBe(true)
      );
      expect(within(suggestions).queryByText("Xero")).not.toBeInTheDocument();
    });
  
    it("dismisses a suggestion and previews ten in two columns", async () => {
      boards = Array.from({ length: 12 }, (_, i) => ({ entry: `lever:co${i}`, name: `Co${i}`, jobs: 12 - i }));
      const user = setupUserEvent();
      render(<ScrapePage />);
      await user.click(await screen.findByRole("switch", { name: /Advanced settings/ }));
      const suggestions = await screen.findByRole("region", { name: "Suggested company boards" });
  
      expect(within(suggestions).getAllByRole("listitem")).toHaveLength(10);
      expect(within(suggestions).queryByText(/Companies from your saved jobs/)).not.toBeInTheDocument();
      await user.click(within(suggestions).getByRole("button", { name: "View all 12 suggestions" }));
      expect(within(suggestions).getAllByRole("listitem")).toHaveLength(12);
  
      const dismiss = within(suggestions).getByRole("button", { name: "Dismiss Co0" });
      expect(dismiss).toHaveClass("btn-secondary");
      await user.click(dismiss);
      expect(within(suggestions).queryByText("Co0")).not.toBeInTheDocument();
      expect(calls).toContainEqual({ url: "/api/boards/discovered", method: "POST", body: { dismiss: "lever:co0" } });
    });
  
    it("hides the suggestions when there are none", async () => {
      render(<ScrapePage />);
      await screen.findByRole("group", { name: "Scrape settings" });
      expect(screen.queryByRole("region", { name: "Suggested company boards" })).not.toBeInTheDocument();
    });
    it("reserves the run history slot before and without data", async () => {
      const { container } = render(<ScrapePage />);
      await screen.findByRole("group", { name: "Scrape settings" });
      const slot = container.querySelector(".run-history-slot");
      expect(slot).not.toBeNull();
      expect(slot?.querySelector(".disclosure")).toBeNull();
      expect(rule(allCss, ".run-history-slot")["min-height"]).toBeTruthy();
    });
  
    it("reserves the suggested boards slot until the fetch settles, then drops it when empty", async () => {
      const user = setupUserEvent();
      const { container } = render(<ScrapePage />);
      const frame = await screen.findByRole("group", { name: "Scrape settings" });
      await user.click(within(frame).getByRole("switch", { name: /Advanced settings/ }));
      expect(rule(allCss, ".suggested-boards--pending")["min-height"]).toBeTruthy();
      await waitFor(() => expect(container.querySelector(".suggested-boards")).toBeNull());
    });
  });
});

describe("profile-page-settings", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/profiles") return { ok: true, json: async () => ({ profiles: ["alice", "bob"], active: "alice" }) };
      if (String(url).includes("profile-settings") && !init?.method) return { ok: true, json: async () => ({ autosave: true }) };
      if (String(url).includes("profile-settings") && init?.method === "PUT") return { ok: true, json: async () => ({ autosave: false }) };
      if (init?.method === "PATCH") return { ok: true, json: async () => ({ name: "bobby" }) };
      throw new Error(`Unexpected request: ${String(url)}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  
  describe("profile edit card", () => {
    it("opens on the pencil and saves autosave for that profile", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      const card = await within(row).findByLabelText("New profile name");
      expect(card).toHaveValue("bob");
      await userEvent.click(within(row).getByRole("switch", { name: "Autosave" }));
      expect(fetchMock).toHaveBeenCalledWith("/api/profile-settings?profile=bob", expect.objectContaining({ method: "PUT" }));
    });
  
    it("renames on Enter and cancels on Escape", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      const input = within(row).getByRole("textbox", { name: "New profile name" });
      await userEvent.clear(input);
      await userEvent.type(input, "bobby{Enter}");
      expect(await screen.findByText("bobby")).toBeInTheDocument();
      const alice = screen.getByText("alice").closest("li") as HTMLElement;
      await userEvent.click(within(alice).getByRole("button", { name: "Rename profile" }));
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("textbox", { name: "New profile name" })).not.toBeInTheDocument();
      expect(within(alice).getByRole("button", { name: "Rename profile" })).toHaveFocus();
    });
  
    it("closes the card on an outside click", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      await userEvent.click(screen.getByRole("heading", { name: "Profiles" }));
      expect(screen.queryByRole("switch", { name: "Autosave" })).not.toBeInTheDocument();
    });
  });
  
  it("shows loading while profiles are pending", async () => {
    render(<ProfilePage />);
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
    expect(screen.queryByText(/No profiles yet/)).not.toBeInTheDocument();
    await screen.findByText("bob");
  });
  
  it("offers a retry when the profile list fails to load", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(<ProfilePage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load profiles");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("bob")).toBeInTheDocument();
  });
  
  it("announces a profile notification in the shared toast region", async () => {
    sessionStorage.setItem("profile_notif", JSON.stringify({ kind: "success", msg: "Profile switched" }));
    render(<ToastProvider><ProfilePage /></ToastProvider>);
    await screen.findByText("bob");
    expect(screen.getByRole("status")).toHaveTextContent("Profile switched");
  });
  
  describe("profile row expansion", () => {
    it("expands the row itself and focuses the name", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      const other = screen.getByText("alice").closest("li") as HTMLElement;
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      expect(row.querySelector(".profile-edit")).toHaveClass("profile-edit--open");
      expect(other.querySelector(".profile-edit")).not.toHaveClass("profile-edit--open");
      expect(within(row).getByRole("textbox", { name: "New profile name" })).toHaveFocus();
    });
  
    it("renders Autosave as a standard switch row", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      const toggle = within(row).getByRole("switch", { name: "Autosave" });
      expect(toggle).toHaveClass("switch-row");
      expect(toggle).toHaveAttribute("aria-checked", "true");
      expect(row.querySelector(".profile-autosave-pill")).toBeNull();
    });
  
    it("keeps the collapsed panel out of the keyboard and accessibility tree", async () => {
      render(<ProfilePage />);
      const row = await screen.findByText("bob").then((node) => node.closest("li") as HTMLElement);
      const panel = row.querySelector(".profile-edit") as HTMLElement;
      expect(panel).toHaveAttribute("inert");
      expect(panel).toHaveAttribute("aria-hidden", "true");
      await userEvent.click(within(row).getByRole("button", { name: "Rename profile" }));
      expect(panel).not.toHaveAttribute("inert");
    });
  
    it("does not focus a name on page load", async () => {
      render(<ProfilePage />);
      await screen.findByText("bob");
      expect(screen.queryByRole("textbox", { name: "New profile name" })).not.toBeInTheDocument();
      expect(document.activeElement).not.toHaveProperty("type", "text");
    });
  });
});
