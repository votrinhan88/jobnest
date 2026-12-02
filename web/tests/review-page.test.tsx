import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";


vi.mock("@/features/jobs/ui/fit-report", () => ({
  FitReport: ({ jobId, tag }: { jobId: string; tag: string }) => <div data-testid="fit-report">{`${jobId}:${tag}`}</div>,
}));

import ReviewPage from "@/app/jobs/[jobId]/review/page";
import { userEvent } from "@/tests/user-event";

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

const meta = (
  tag: string,
  ext = "pdf",
  extra: Partial<{ snapshotOf: string; locked: boolean; version: number }> = {}
) => ({
  tag,
  ext,
  importedAt: "2026-11-02T10:00:00.000Z",
  version: extra.version ?? 1,
  textHash: "h",
  ...extra,
});

let routes: Record<string, () => ReturnType<typeof json>>;
const fetchMock = vi.fn();

const renderPage = (jobId = "job-1") =>
  render(
    <Suspense fallback="loading">
      <ReviewPage params={Promise.resolve({ jobId })} />
    </Suspense>
  );

beforeEach(() => {
  vi.clearAllMocks();
  routes = {
    "/api/jobs/job-1": () =>
      json(200, {
        job_id: "job-1",
        title: "ML Engineer",
        company: "Acme",
        description: "Build ML systems.",
        job_url: "https://example.com/jobs/1",
      }),
    "/api/resumes": () => json(200, { resumes: [meta("backend"), meta("notes", "md")] }),
    "/api/jobs/job-1/match": () =>
      json(200, {
        hasDescription: true,
        ranking: [
          { tag: "notes", score: 70, matched: [], missing: [] },
          { tag: "backend", score: 40, matched: [], missing: [] },
        ],
      }),
    "/api/jobs/job-1/submitted": () => json(200, { submitted: null, changed: false }),
    "/api/resumes/notes": () => json(200, { meta: meta("notes", "md"), text: "Notes text" }),
  };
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

describe("Review page", () => {
  it("links the attached cover letter in the header", async () => {
    routes["/api/jobs/job-1/cover-letter"] = () =>
      json(200, { submitted: { tag: "uts-ai", version: 2, textHash: "h", at: "t" }, changed: false });
    renderPage();
    const link = await screen.findByRole("link", { name: /uts-ai/ });
    expect(link).toHaveAttribute("href", "/cover-letters/uts-ai");
    expect(link).toHaveTextContent("v2");
  });

  it("shows the job title as the posting link, company, and Back to jobs in the header", async () => {
    renderPage();
    const heading = await screen.findByRole("heading", { level: 1, name: /ml engineer/i });
    expect(heading).toHaveTextContent("Acme");
    expect(heading).not.toHaveClass("page-title");
    expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
    const posting = screen.getByRole("link", { name: /ml engineer/i });
    expect(posting).toHaveAttribute("href", "https://example.com/jobs/1");
  });

  it("leaves the title unlinked when job_url is absent", async () => {
    routes["/api/jobs/job-1"] = () => json(200, { job_id: "job-1", title: "ML Engineer", company: "Acme" });
    renderPage();
    await screen.findByRole("heading", { level: 1, name: /ml engineer/i });
    expect(screen.queryByRole("link", { name: /ml engineer/i })).not.toBeInTheDocument();
  });

  it("leaves the title unlinked when job_url is not http(s)", async () => {
    routes["/api/jobs/job-1"] = () =>
      json(200, { job_id: "job-1", title: "ML Engineer", company: "Acme", job_url: "javascript:alert(1)" });
    renderPage();
    await screen.findByRole("heading", { level: 1, name: /ml engineer/i });
    expect(screen.queryByRole("link", { name: /ml engineer/i })).not.toBeInTheDocument();
  });

  it("selects the best matching tag, shows a labelled Resume select and Edit link", async () => {
    renderPage();
    expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Notes text");
    const select = screen.getByLabelText("Resume");
    expect(select).toHaveDisplayValue(/notes/);
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/resume?tag=notes&mode=edit");
    expect(screen.getByTestId("fit-report")).toHaveTextContent("job-1:notes");
  });

  it("switches the resume, Edit link, and report when another tag is picked", async () => {
    renderPage();
    await screen.findByLabelText("Resume preview");
    await userEvent.selectOptions(screen.getByLabelText("Resume"), "backend");
    expect(screen.getByTitle("Resume viewer")).toHaveAttribute(
      "src",
      "/api/resumes/backend/file#toolbar=0&navpanes=0&view=FitH"
    );
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/resume?tag=backend&mode=edit");
    expect(screen.getByTestId("fit-report")).toHaveTextContent("job-1:backend");
  });

  it("hides snapshots from the select and keeps a locked tag only when it is the job's submitted tag with no live match", async () => {
    routes["/api/resumes"] = () =>
      json(200, {
        resumes: [
          meta("backend"),
          meta("backend-v1", "pdf", { snapshotOf: "backend", locked: true }),
          meta("old-v1", "md", { snapshotOf: "old", locked: true }),
          meta("orphan-v1", "md", { snapshotOf: "orphan", locked: true }),
        ],
      });
    routes["/api/jobs/job-1/submitted"] = () =>
      json(200, { submitted: { tag: "old-v1", version: 1, textHash: "h", at: "t" }, changed: false });
    routes["/api/jobs/job-1/match"] = () =>
      json(200, { hasDescription: true, ranking: [{ tag: "backend", score: 50, matched: [], missing: [] }] });

    renderPage();
    const select = await screen.findByLabelText("Resume");
    const options = within(select)
      .getAllByRole("option")
      .map((opt) => opt.textContent);
    expect(options).toEqual(["backend", "old-v1"]);
  });

  it("uses the first resume when the job has no description", async () => {
    routes["/api/jobs/job-1/match"] = () => json(200, { hasDescription: false, ranking: [] });
    renderPage();
    expect(await screen.findByLabelText("Resume")).toHaveDisplayValue(/backend/);
  });

  it("renders a collapsed Job description disclosure in the report column before the viewer column", async () => {
    const { container } = renderPage();
    await screen.findByLabelText("Resume preview");
    await screen.findByTestId("fit-report");
    const summary = screen.getByText("Job description");
    const details = summary.closest("details");
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute("open");
    expect(details).toHaveTextContent("Build ML systems.");

    const layout = container.querySelector(".review-layout");
    expect(layout?.children[0]).toContainElement(screen.getByTestId("fit-report"));
    expect(layout?.children[1]).toContainElement(screen.getByLabelText("Resume preview"));
  });

  it("points to the Resume page inside an empty-card when there are no resumes", async () => {
    routes["/api/resumes"] = () => json(200, { resumes: [] });
    const { container } = renderPage();
    const link = await screen.findByRole("link", { name: /resume page/i });
    expect(link).toHaveAttribute("href", "/resume");
    expect(link.closest(".empty-card")).not.toBeNull();
    expect(container.querySelector(".empty-card")).not.toBeNull();
    expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
    expect(screen.queryByTestId("fit-report")).not.toBeInTheDocument();
  });

  it("shows an empty-card with Back to jobs when the job is not found", async () => {
    routes["/api/jobs/job-1"] = () => json(404, { error: "Job not found" });
    renderPage();
    const msg = await screen.findByText(/job was not found/i);
    expect(msg.closest(".empty-card")).not.toBeNull();
    expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
  });

  it("shows a Retry button inside empty-card when loading fails and reloads on click", async () => {
    let attempts = 0;
    routes["/api/jobs/job-1"] = () => {
      attempts += 1;
      return attempts === 1
        ? json(500, { error: "Server error" })
        : json(200, { job_id: "job-1", title: "ML Engineer", company: "Acme" });
    };
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert.closest(".empty-card")).not.toBeNull();
    expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: /ml engineer/i })).toBeInTheDocument();
  });

  it("shows a no-active-profile state linking to /profile and Back to jobs", async () => {
    routes["/api/jobs/job-1"] = () => json(400, { error: "No active profile" });
    routes["/api/resumes"] = () => json(400, { error: "No active profile" });
    renderPage();
    const profileLink = await screen.findByRole("link", { name: /create a profile/i });
    expect(profileLink).toHaveAttribute("href", "/profile");
    expect(profileLink.closest(".empty-card")).not.toBeNull();
    expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
  });

  it("encodes jobId in every fetch URL", async () => {
    const rawId = "job/with spaces";
    const encoded = encodeURIComponent(rawId);
    routes[`/api/jobs/${encoded}`] = () =>
      json(200, { job_id: rawId, title: "ML Engineer", company: "Acme", site: "linkedin", description: "" });
    routes[`/api/jobs/${encoded}/match`] = () => json(200, { hasDescription: false, ranking: [] });
    routes[`/api/jobs/${encoded}/submitted`] = () => json(200, { submitted: null, changed: false });
    routes[`/api/jobs/${encoded}/description`] = () => json(200, { ok: true });

    renderPage(rawId);
    await screen.findByRole("heading", { level: 1, name: /ml engineer/i });

    const requestedUrls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requestedUrls).toContain(`/api/jobs/${encoded}`);
    expect(requestedUrls).toContain(`/api/jobs/${encoded}/match`);
    expect(requestedUrls).toContain(`/api/jobs/${encoded}/submitted`);
    expect(requestedUrls).toContain(`/api/jobs/${encoded}/description`);
    expect(requestedUrls.some((u) => u.includes("with spaces"))).toBe(false);
  });

  it("keeps Back to jobs visible while loading", async () => {
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("link", { name: /back to jobs/i })).toHaveAttribute("href", "/jobs");
    });
    expect(screen.getByText(/loading/i).closest(".empty-card")).not.toBeNull();
  });
});
