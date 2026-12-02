import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@/tests/user-event";
import { chooseDocumentAction, linkDocumentJob } from "@/tests/document-ui";
import type { CoverLetterMeta } from "@/shared/types/cover-letters/meta-store";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { CoverLetterSheet } from "@/shared/ui/cover-letter-sheet";
import CoverLettersPage from "@/app/cover-letters/page";
import { CoverLetterEditor } from "@/features/cover-letters/ui/cover-letter-editor";
import { coverLetterFilename } from "@/shared/lib/cover-letter-filename";
import { printCoverLetter } from "@/features/cover-letters/lib/print";
import { JobDialog } from "@/shared/ui/job-dialog";
import { ToastProvider } from "@/shared/ui/toast";
import type { Job } from "@/shared/types/csv";
import { STANDARD_STARTER_TEXT } from "@/features/cover-letters/lib/templates";

const meta = (tag: string, over: Partial<CoverLetterMeta> = {}): CoverLetterMeta => ({
  tag,
  format: "standard",
  version: 1,
  textHash: "h1",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  versions: [],
  ...over,
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

type Call = { key: string; body?: Record<string, unknown> };
let calls: Call[];
let routes: Record<string, (body?: Record<string, unknown>) => Response>;

beforeEach(() => {
  push.mockClear();
  calls = [];
  routes = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input)}`;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ key, body });
      const handler = routes[key];
      return handler ? handler(body) : json(404, {});
    })
  );
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.title = "";
});

const called = (key: string) => calls.filter((c) => c.key === key);

describe("print export", () => {
  it("names the PDF by tag only", () => {
    expect(coverLetterFilename("uts-ai")).toBe("Cover-Letter-uts-ai");
  });

  it("swaps the title for the print and restores it after printing", () => {
    document.title = "JobNest";
    let during = "";
    vi.stubGlobal("print", vi.fn(() => { during = document.title; }));
    printCoverLetter("uts-ai");
    expect(during).toBe("Cover-Letter-uts-ai");
    window.dispatchEvent(new Event("afterprint"));
    expect(document.title).toBe("JobNest");
  });

  it("restores the title after a timeout when afterprint never fires", () => {
    vi.useFakeTimers();
    document.title = "JobNest";
    vi.stubGlobal("print", vi.fn());
    printCoverLetter("uts-ai");
    expect(document.title).toBe("Cover-Letter-uts-ai");
    vi.advanceTimersByTime(60_000);
    expect(document.title).toBe("JobNest");
  });
});

describe("CoverLetterSheet", () => {
  it("renders single-column semantic blocks", () => {
    render(<CoverLetterSheet text={"# Jane\n\nHello **world**.\n\n### Criterion\n\n- one\n- two"} />);
    const preview = screen.getByRole("article", { name: "Cover letter preview" });
    expect(within(preview).getByRole("heading", { level: 1, name: "Jane" })).toBeInTheDocument();
    expect(within(preview).getByRole("heading", { level: 3, name: "Criterion" })).toBeInTheDocument();
    expect(within(preview).getByText("world").tagName).toBe("STRONG");
    expect(within(preview).getAllByRole("listitem")).toHaveLength(2);
    expect(preview.querySelector(".letter-sheet")).not.toBeNull();
    expect(preview.querySelector(".resume-sheet")).toBeNull();
  });

  it("paginates from measured block heights", async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 600 });
    try {
      render(<CoverLetterSheet text={"One\n\nTwo\n\nThree"} />);
      expect(await screen.findByRole("region", { name: "Page 3" })).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "offsetHeight", original);
    }
  });
});

describe("CoverLettersPage", () => {
  const letters = [
    meta("uts-ai", { company: "UTS", roleTitle: "Research Engineer", refCode: "IRC351187", jobId: "j1", version: 2 }),
    meta("acme-ml", { company: "Acme", roleTitle: "ML Engineer", format: "selection-criteria" }),
  ];

  beforeEach(() => {
    routes["GET /api/cover-letters"] = () => json(200, letters);
    routes["GET /api/cover-letters/uts-ai"] = () => json(200, { meta: letters[0], text: "# UTS Letter" });
    routes["GET /api/jobs/j1"] = () => json(200, { title: "Lecturer", company: "University" });
    routes["GET /api/cover-letters/acme-ml"] = () => json(200, { meta: letters[1], text: "# Acme Letter" });
  });

  const letterTable = () => screen.findByRole("table", { name: "Cover letters" });

  it("renders only Tag, Imported and Version columns in the shared library table and the linked job in the detail head", async () => {
    render(<CoverLettersPage />);
    const table = await letterTable();
    expect(within(table).getAllByRole("columnheader").map((el) => el.textContent?.trim())).toEqual([
      "Tag",
      "Imported",
      "Version",
    ]);
    const uts = within(table).getByRole("button", { name: "uts-ai" });
    const row = uts.closest('[role="row"]') as HTMLElement;
    expect(within(row).getByRole("cell", { name: "1 Nov" })).toBeInTheDocument();
    expect(within(row).getByRole("cell", { name: "v2" })).toBeInTheDocument();
    expect(within(table).queryByRole("columnheader", { name: "Graph" })).not.toBeInTheDocument();
    expect(uts).toHaveAttribute("aria-current", "true");
    expect(await screen.findByRole("heading", { level: 1, name: "UTS Letter" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/cover-letters/uts-ai");
    expect(await screen.findByRole("link", { name: /University.*Lecturer/ })).toHaveAttribute("href", "/jobs/j1/review");
    expect(screen.queryByText("Standard")).not.toBeInTheDocument();
    expect(screen.queryByText("IRC351187")).not.toBeInTheDocument();
  });

  it("sorts table rows without changing the selected document", async () => {
    render(<CoverLettersPage />);
    const table = await letterTable();
    const sort = within(table).getByRole("button", { name: "Sort by Tag" });
    await userEvent.click(sort);
    const [, first] = within(table).getAllByRole("row");
    expect(within(first).getByRole("button", { name: "acme-ml" })).toBeInTheDocument();
    expect(sort.closest('[role="columnheader"]')).toHaveAttribute("aria-sort", "ascending");
    expect(within(table).getByRole("button", { name: "uts-ai" })).toHaveAttribute("aria-current", "true");
  });

  it("switches selection on row click and removes the previous letter?s job link", async () => {
    render(<CoverLettersPage />);
    const table = await letterTable();
    const acme = within(table).getByRole("button", { name: "acme-ml" });
    await userEvent.click(acme);
    expect(acme).toHaveAttribute("aria-current", "true");
    expect(await screen.findByRole("heading", { level: 1, name: "Acme Letter" })).toBeInTheDocument();
    expect(screen.queryByText("Selection criteria")).not.toBeInTheDocument();
    expect(screen.queryByText("ML Engineer", { exact: false })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /University.*Lecturer/ })).not.toBeInTheDocument();
  });

  it("filters by tag only", async () => {
    render(<CoverLettersPage />);
    await letterTable();
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter" }), "uts");
    expect(within(await letterTable()).getByRole("button", { name: "uts-ai" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /acme-ml/ })).not.toBeInTheDocument();
  });

  it("opens the frozen version selected in the library", async () => {
    const letter = { ...letters[0], versions: [{ version: 1, textHash: "frozen", lockedAt: "t" }] };
    routes["GET /api/cover-letters/uts-ai"] = () => json(200, { meta: letter, text: "# UTS Letter" });
    routes["GET /api/cover-letters/uts-ai/versions/1"] = () => json(200, { text: "# Frozen letter" });
    render(<CoverLettersPage />);
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Version" }), "1");
    expect(await screen.findByRole("heading", { name: "Frozen letter" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute("href", "/cover-letters/uts-ai?version=1");
  });

  it("selects the next letter when deleting from the library", async () => {
    routes["DELETE /api/cover-letters/uts-ai"] = () => json(200, { ok: true });
    render(<CoverLettersPage />);
    await chooseDocumentAction("Delete");
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: "Acme Letter" })).toBeInTheDocument();
  });

  it("uses q to filter the library on arrival", async () => {
    window.history.replaceState(null, "", "/cover-letters?q=irc351");
    render(<CoverLettersPage />);
    expect(await screen.findByRole("searchbox", { name: "Filter" })).toHaveValue("irc351");
    expect(screen.queryByRole("button", { name: /acme-ml/ })).not.toBeInTheDocument();
  });

  it("restores a deleted letter using Recently deleted", async () => {
    routes["GET /api/cover-letters"] = () => json(200, []);
    routes["GET /api/cover-letter-trash"] = () => json(200, {
      entries: [{ id: "deleted-letter", tags: ["uts-ai"], deletedAt: "2026-11-02T00:00:00.000Z" }],
    });
    routes["POST /api/cover-letter-trash/deleted-letter/restore"] = () => {
      routes["GET /api/cover-letters"] = () => json(200, [letters[0]]);
      routes["GET /api/cover-letter-trash"] = () => json(200, { entries: [] });
      return json(200, { tags: ["uts-ai"] });
    };
    render(<CoverLettersPage />);
    const trash = await screen.findByRole("region", { name: "Recently deleted" });
    await userEvent.click(within(trash).getByText("Recently deleted"));
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("heading", { name: "UTS Letter" })).toBeInTheDocument();
  });

  it("creates a letter from the standard starter using only Tag and opens it", async () => {
    routes["POST /api/cover-letters"] = () => json(201, { ok: true, meta: meta("new-one") });
    render(<CoverLettersPage />);
    await letterTable();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    const form = screen.getByRole("dialog", { name: "New cover letter" });
    expect(within(form).getAllByRole("textbox")).toEqual([within(form).getByLabelText("Tag")]);
    expect(within(form).queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.type(within(form).getByLabelText("Tag"), "new-one");
    await userEvent.click(within(screen.getByRole("dialog", { name: "New cover letter" })).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(called("POST /api/cover-letters")).toHaveLength(1));
    expect(called("POST /api/cover-letters")[0].body).toEqual({
      tag: "new-one",
      text: STANDARD_STARTER_TEXT,
      format: "standard",
    });
    expect(push).toHaveBeenCalledWith("/cover-letters/new-one");
  });

  it("offers the create form inline for an empty library", async () => {
    routes["GET /api/cover-letters"] = () => json(200, []);
    render(<CoverLettersPage />);
    expect(await screen.findByLabelText("Tag")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Create" })).toHaveLength(1);
  });

  it("shows the server reason when the tag is taken", async () => {
    routes["POST /api/cover-letters"] = () => json(409, { ok: false, reason: "exists" });
    render(<CoverLettersPage />);
    await letterTable();
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("dialog", { name: "New cover letter" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Tag"), "uts-ai");
    await userEvent.click(within(screen.getByRole("dialog", { name: "New cover letter" })).getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That tag is already in use.");
    expect(push).not.toHaveBeenCalled();
  });

  it("prefills the tag from the prefill query parameter", async () => {
    window.history.replaceState(null, "", "/cover-letters?newFor=j9&prefill=data-scientist-gamma");
    render(<CoverLettersPage />);
    const form = await screen.findByRole("dialog", { name: "New cover letter" });
    expect(within(form).getByLabelText("Tag")).toHaveValue("data-scientist-gamma");
  });

  it("opens the form linked to the job from newFor", async () => {
    window.history.replaceState(null, "", "/cover-letters?newFor=j9");
    routes["GET /api/jobs/j9"] = () => json(200, { job_id: "j9", title: "Data Scientist", company: "Gamma" });
    routes["POST /api/cover-letters"] = () => json(201, { ok: true, meta: meta("gamma-ds") });
    render(<CoverLettersPage />);
    await screen.findByRole("dialog", { name: "New cover letter" });
    await userEvent.type(screen.getByLabelText("Tag"), "gamma-ds");
    await userEvent.click(within(screen.getByRole("dialog", { name: "New cover letter" })).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(called("POST /api/cover-letters")).toHaveLength(1));
    expect(called("POST /api/cover-letters")[0].body).toEqual({ tag: "gamma-ds", text: STANDARD_STARTER_TEXT, format: "standard", jobId: "j9" });
    expect(called("GET /api/jobs/j9")).toHaveLength(0);
  });
});

describe("CoverLetterEditor", () => {
  let current: CoverLetterMeta;
  let text: string;

  beforeEach(() => {
    current = meta("uts-ai", { refCode: "IRC1" });
    text = "# Draft\n\nBody";
    routes["GET /api/cover-letters/uts-ai"] = () => json(200, { meta: current, text });
    routes["PUT /api/cover-letters/uts-ai"] = (body) => {
      text = String(body?.text);
      current = { ...current, version: current.lockedVersion === current.version ? current.version + 1 : current.version };
      return json(200, { ok: true, meta: current });
    };
    routes["POST /api/cover-letters/uts-ai/lock"] = () => {
      current = {
        ...current,
        lockedVersion: current.version,
        versions: [...current.versions, { version: current.version, textHash: "h", lockedAt: "t" }],
      };
      return json(200, { ok: true, meta: current });
    };
    routes["GET /api/cover-letters/uts-ai/versions/1"] = () => json(200, { version: 1, text: "# Frozen" });
  });

  const editor = () => screen.findByRole("textbox", { name: "Cover letter text editor" });

  it("opens an unlocked letter for editing with a live preview", async () => {
    render(<CoverLetterEditor tag="uts-ai" />);
    const input = await editor();
    expect(input).toHaveValue("# Draft\n\nBody");
    expect(input).not.toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
    await userEvent.type(input, "!");
    expect(screen.getByText("Body!")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved");
  });

  it("saves with Ctrl+S and with the button", async () => {
    render(<CoverLetterEditor tag="uts-ai" />);
    const input = await editor();
    await userEvent.type(input, "!");
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(called("PUT /api/cover-letters/uts-ai")).toHaveLength(1));
    expect(called("PUT /api/cover-letters/uts-ai")[0].body).toEqual({ text: "# Draft\n\nBody!" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
    await userEvent.type(input, "?");
    await chooseDocumentAction("Save (Ctrl+S)");
    await waitFor(() => expect(called("PUT /api/cover-letters/uts-ai")).toHaveLength(2));
  });

  it("reports a failed save", async () => {
    routes["PUT /api/cover-letters/uts-ai"] = () => json(500, { error: "disk full" });
    render(<CoverLetterEditor tag="uts-ai" />);
    await userEvent.type(await editor(), "!");
    await chooseDocumentAction("Save (Ctrl+S)");
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(screen.getByRole("status")).toHaveTextContent("Save failed");
  });

  it("locks the current version and then opens read-only until Edit", async () => {
    render(<CoverLetterEditor tag="uts-ai" />);
    await editor();
    await chooseDocumentAction("Lock");
    await waitFor(() => expect(called("POST /api/cover-letters/uts-ai/lock")).toHaveLength(1));
    expect(await screen.findByRole("button", { name: "Unlock" })).toBeInTheDocument();
    expect(await editor()).toHaveAttribute("readonly");
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start version 2" }));
    expect(await editor()).not.toHaveAttribute("readonly");
  });

  it("shows an in-use message when unlock is refused", async () => {
    current = meta("uts-ai", { lockedVersion: 1, versions: [{ version: 1, textHash: "h1", lockedAt: "t" }] });
    routes["DELETE /api/cover-letters/uts-ai/lock"] = () => json(409, { ok: false, reason: "in_use" });
    render(<CoverLetterEditor tag="uts-ai" />);
    expect(await editor()).toHaveAttribute("readonly");
    await userEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Attached to an application.");
    expect(screen.getByRole("button", { name: "Unlock" })).toBeInTheDocument();
  });

  it("reads a frozen version through the version dropdown", async () => {
    current = meta("uts-ai", { version: 2, lockedVersion: 1, versions: [{ version: 1, textHash: "h1", lockedAt: "t" }] });
    render(<CoverLetterEditor tag="uts-ai" />);
    const select = await screen.findByRole("combobox", { name: "Version" });
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["v2", "v1"]);
    await userEvent.selectOptions(select, "1");
    await waitFor(async () => expect(await editor()).toHaveValue("# Frozen"));
    expect(await editor()).toHaveAttribute("readonly");
  });

  it("opens a frozen version directly in read-only mode", async () => {
    window.history.replaceState(null, "", "/cover-letters/uts-ai?version=1");
    current = meta("uts-ai", { version: 2, lockedVersion: 1, versions: [{ version: 1, textHash: "h1", lockedAt: "t" }] });
    render(<CoverLetterEditor tag="uts-ai" />);
    expect(await screen.findByRole("heading", { name: "Frozen" })).toBeInTheDocument();
    expect(await editor()).toHaveAttribute("readonly");
    expect(screen.getByRole("combobox", { name: "Version" })).toHaveValue("1");
  });

  it("preserves an unsaved draft when returning from a frozen version", async () => {
    current = meta("uts-ai", { version: 2, lockedVersion: 1, versions: [{ version: 1, textHash: "h1", lockedAt: "t" }] });
    render(<CoverLetterEditor tag="uts-ai" />);
    await userEvent.type(await editor(), "!");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Version" }), "1");
    expect(await screen.findByRole("heading", { name: "Frozen" })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Version" }), "live");
    expect(await editor()).toHaveValue("# Draft\n\nBody!");
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved");
  });

  it("paginates a multi-page letter without showing a warning", async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 600 });
    try {
      text = "One\n\nTwo";
      render(<CoverLetterEditor tag="uts-ai" />);
      await screen.findByRole("region", { name: "Page 2" });
      expect(screen.queryByText("2 pages")).not.toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "offsetHeight", original);
    }
  });

  it("exports with the reference code in the PDF name", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    render(<CoverLetterEditor tag="uts-ai" />);
    await editor();
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(print).toHaveBeenCalled();
    expect(document.title).toBe("Cover-Letter-uts-ai");
    window.dispatchEvent(new Event("afterprint"));
  });

  it("links a job, renames and deletes from the overflow menu", async () => {
    routes["GET /api/jobs"] = () => json(200, [{ job_id: "j7", title: "Engineer", company: "Acme" }]);
    routes["PATCH /api/cover-letters/uts-ai"] = (body) => {
      if (typeof body?.tag === "string") current = { ...current, tag: body.tag };
      return json(200, { ok: true, meta: current });
    };
    routes["DELETE /api/cover-letters/uts-ai"] = () => json(200, { ok: true });
    render(<CoverLetterEditor tag="uts-ai" />);
    await editor();

    await linkDocumentJob("j7");
    await waitFor(() => expect(called("PATCH /api/cover-letters/uts-ai")).toHaveLength(1));
    expect(called("PATCH /api/cover-letters/uts-ai")[0].body).toEqual({ jobId: "j7" });

    await userEvent.click(screen.getByRole("button", { name: "uts-ai" }));
    const field = screen.getByLabelText("New tag for uts-ai");
    await userEvent.clear(field);
    await userEvent.type(field, "uts-ai-2");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/cover-letters/uts-ai-2"));
    expect(called("PATCH /api/cover-letters/uts-ai")[1].body).toEqual({ tag: "uts-ai-2" });

    await chooseDocumentAction("Delete");
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(called("DELETE /api/cover-letters/uts-ai")).toHaveLength(1));
    expect(push).toHaveBeenLastCalledWith("/cover-letters");
  });

  it("offers forced delete when an application pins the letter", async () => {
    routes["DELETE /api/cover-letters/uts-ai"] = () => json(409, { ok: false, reason: "in_use" });
    routes["DELETE /api/cover-letters/uts-ai?force=true"] = () => json(200, { ok: true });
    render(<CoverLetterEditor tag="uts-ai" />);
    await editor();
    await chooseDocumentAction("Delete");
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Attached to an application.");
    await userEvent.click(screen.getByRole("button", { name: "Delete anyway" }));
    await waitFor(() => expect(called("DELETE /api/cover-letters/uts-ai?force=true")).toHaveLength(1));
    expect(push).toHaveBeenLastCalledWith("/cover-letters");
  });

  it("shows an error when the letter cannot be opened", async () => {
    routes["GET /api/cover-letters/uts-ai"] = () => json(404, { reason: "not_found" });
    render(<CoverLetterEditor tag="uts-ai" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The cover letter could not be opened.");
  });
});

describe("JobDialog cover letter row", () => {
  const job = { job_id: "j1", title: "ML Engineer", company: "Acme", status: "applied", job_url: "", first_seen_at: "", last_seen_at: "" } as unknown as Job;
  const letters = [meta("uts-ai"), meta("acme-ml")];

  function renderDialog() {
    return render(
      <ToastProvider>
        <JobDialog job={job} busy={false} onClose={vi.fn()} onChange={vi.fn()} />
      </ToastProvider>
    );
  }

  beforeEach(() => {
    routes["GET /api/cover-letters"] = () => json(200, letters);
    routes["GET /api/jobs/j1/cover-letter"] = () => json(200, { submitted: null, changed: false });
  });

  it("sits directly below Resume and lists None plus the profile letters", async () => {
    renderDialog();
    const select = await screen.findByRole("combobox", { name: "Cover letter" });
    await userEvent.click(select);
    await waitFor(() =>
      expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["None", "uts-ai", "acme-ml"])
    );
    const rows = [...document.querySelectorAll(".drawer-field--resume")];
    expect(rows.map((row) => row.querySelector(".drawer-label")?.textContent)).toEqual(["Resume", "Cover letter"]);
    const create = screen.getByRole("button", { name: "New cover letter" });
    expect(create).toHaveClass("btn");
    expect(create.closest("form")).toHaveAttribute("action", "/cover-letters");
    expect(new FormData(create.closest("form")!).get("newFor")).toBe("j1");
    expect(new FormData(create.closest("form")!).get("prefill")).toBe("ml-engineer-acme");
  });

  it("attaches the chosen letter and shows its version and link", async () => {
    routes["PUT /api/jobs/j1/cover-letter"] = () =>
      json(200, { submitted: { tag: "uts-ai", version: 3, textHash: "h", at: "t" }, changed: false });
    renderDialog();
    const select = await screen.findByRole("combobox", { name: "Cover letter" });
    await userEvent.click(select);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
    await userEvent.type(select, "uts");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(called("PUT /api/jobs/j1/cover-letter")).toHaveLength(1));
    expect(called("PUT /api/jobs/j1/cover-letter")[0].body).toEqual({ tag: "uts-ai" });
    expect(await screen.findByText("v3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open cover letter" }).closest("form")).toHaveAttribute("action", "/cover-letters/uts-ai");
  });

  it("shows Changed for an edited attachment and detaches with None", async () => {
    routes["GET /api/jobs/j1/cover-letter"] = () =>
      json(200, { submitted: { tag: "uts-ai", version: 1, textHash: "h", at: "t" }, changed: true });
    routes["DELETE /api/jobs/j1/cover-letter"] = () => json(200, { submitted: null, changed: false });
    renderDialog();
    const select = await screen.findByRole("combobox", { name: "Cover letter" });
    await waitFor(() => expect(select).toHaveValue("uts-ai"));
    expect(screen.getByText("Changed")).toBeInTheDocument();
    await userEvent.click(select);
    await userEvent.click(screen.getByRole("option", { name: "None" }));
    await waitFor(() => expect(called("DELETE /api/jobs/j1/cover-letter")).toHaveLength(1));
    expect(screen.queryByText("Changed")).not.toBeInTheDocument();
  });
});
