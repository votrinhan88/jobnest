// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { ToastProvider } from "@/shared/ui/toast";
import { useDismiss } from "@/features/resumes/ui/use-dismiss";
import { NotificationBell } from "@/shared/ui/notification-bell";
import ScrapePage from "@/app/scrape/page";
import { RunHistory } from "@/features/scrape/ui/run-history";
import { ScrapeProgress } from "@/features/scrape/ui/run-output";
import { useScrapeRun } from "@/features/scrape/ui/use-scrape-run";
import JobsPage from "@/app/jobs/page";
import ProfilePage from "@/app/profile/page";
import StatisticsPage from "@/app/statistics/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function okJson(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body, text: async () => "" };
}

describe("G4 frontend fixes", () => {
  it("H9: cancels pending debounce PUT when ScrapePage unmounts", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (url === "/api/scrape/config") {
          return okJson({
            job: ["Engineer"],
            location: ["Sydney"],
            results_wanted: 20,
            site_name: ["linkedin"],
            workers: 4,
            title_exclude: [],
            exclude_companies: [],
            companies: [],
            providers: [],
            schedule: null,
            backfill_descriptions: false,
          });
        }
        if (url === "/api/scrape/status") return okJson({ status: "idle", started_at: null, finished_at: null, new_jobs: null, total_jobs: null, error: null, pid: null, source_runs: [] });
        if (url === "/api/scrape/history") return okJson([]);
        return okJson({});
      })
    );

    const { unmount } = render(<ScrapePage />);
    const locations = await screen.findByLabelText("Locations");
    vi.useFakeTimers();
    fireEvent.change(locations, { target: { value: "Melbourne" } });
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(calls.filter((c) => c === "PUT /api/scrape/config")).toEqual([]);
  });

  it("H10: does not start polling intervals if useScrapeRun unmounts while status fetch is in-flight", async () => {
    let resolveStatus!: (v: unknown) => void;
    let statusCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/scrape/status") {
          statusCalls++;
          if (statusCalls === 1) {
            return new Promise((resolve) => {
              resolveStatus = resolve;
            });
          }
          return Promise.resolve(okJson({ status: "running" }));
        }
        return Promise.resolve(okJson({}));
      })
    );

    function Harness() {
      const run = useScrapeRun();
      return <div>{run.status?.status ?? "none"}</div>;
    }

    const { unmount } = render(<Harness />);
    vi.useFakeTimers();
    unmount();
    await act(async () => {
      resolveStatus(okJson({ status: "running", started_at: null, finished_at: null, new_jobs: null, total_jobs: null, error: null, pid: 123, source_runs: [] }));
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(statusCalls).toBe(1);
  });

  it("H11: rolls back autosave toggle on PUT failure in ProfilePage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/profiles") return okJson({ profiles: ["work"], active: "work" });
        if (url.startsWith("/api/profile-settings") && init?.method === "PUT") {
          return okJson({ error: "fail" }, 500);
        }
        if (url.startsWith("/api/profile-settings")) return okJson({ autosave: true });
        return okJson({});
      })
    );

    render(
      <ToastProvider>
        <ProfilePage />
      </ToastProvider>
    );
    await userEvent.click(await screen.findByLabelText("Rename profile"));
    const toggle = await screen.findByRole("switch", { name: /autosave/i });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await userEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
  });

  it("M12: shows Add job button on JobsPage even when there are 0 jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/jobs") return okJson([]);
        return okJson({});
      })
    );

    render(
      <ToastProvider>
        <JobsPage />
      </ToastProvider>
    );
    expect(await screen.findByRole("button", { name: "Add job" })).toBeInTheDocument();
  });

  it("M12: formats RunHistory durations with floor minutes and handles 0/0 ScrapeProgress", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okJson([
          { status: "done", started_at: "2026-11-30T00:00:00.000Z", finished_at: "2026-11-30T00:01:35.000Z", new_jobs: 1, total_jobs: 1, error: null, pid: null, source_runs: [] },
          { status: "done", started_at: "2026-11-30T00:00:00.000Z", finished_at: "2026-11-30T00:01:59.600Z", new_jobs: 1, total_jobs: 1, error: null, pid: null, source_runs: [] },
        ])
      )
    );
    render(<RunHistory />);
    expect(await screen.findByText("1m 35s")).toBeInTheDocument();
    expect(screen.getByText("2m 0s")).toBeInTheDocument();

    const { container } = render(<ScrapeProgress log="[0/0] starting" isRunning />);
    const bar = container.querySelector(".scrape-progress-bar") as HTMLElement;
    expect(bar.style.transform).not.toContain("NaN");
  });

  it("M12: StatisticsPage still renders stats when /api/jobs/log rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === "/api/jobs") {
          return okJson([{ job_id: "1", title: "Eng", company: "Acme", location: "Sydney, Australia", status: "applied", status_updated_at: "2026-11-29T00:00:00Z" }]);
        }
        if (String(input) === "/api/jobs/log") throw new Error("network down");
        return okJson({});
      })
    );
    render(<StatisticsPage />);
    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(screen.queryByText("network down")).not.toBeInTheDocument();
  });

  it("L8: useDismiss ignores non-Element targets and NotificationBell sets progressbar aria bounds", async () => {
    const onDismiss = vi.fn();
    function DismissHarness() {
      const [open] = useState(true);
      useDismiss(open, ".box", onDismiss);
      return <div className="box">inside</div>;
    }
    render(<DismissHarness />);
    expect(() => document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))).not.toThrow();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okJson([{ id: "live-scrape", kind: "live-scrape", sources: ["linkedin"], newJobs: 2, percent: 50 }])
      )
    );
    render(<NotificationBell profile="work" />);
    const trigger = await screen.findByRole("button", { name: /Notifications \(1\)/ });
    await userEvent.click(trigger);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
  });
});
