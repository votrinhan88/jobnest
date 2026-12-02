import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildMergeTemplate } from "@/shared/lib/resumes/merge";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json>>;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  routes = {};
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

async function loadComponent() {
  return (await import("@/features/resumes/ui/merge-resolver")).MergeResolver;
}

describe("MergeResolver page", () => {
  it("shows the fork and parent version transitions separately", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
    routes["GET /api/resumes/ml-engineer/merge"] = () =>
      json(200, {
        tag: "ml-engineer",
        forkFromVersion: 1,
        forkVersion: 2,
        baseTag: "base-v3",
        parentTag: "base-v4",
        forkHash: "h1",
        template,
      });

    render(<MergeResolver tag="ml-engineer" />);

    expect(await screen.findByText("Fork: ml-engineer v1 → v2")).toBeInTheDocument();
    expect(screen.getByText("Base: base-v3 → base-v4")).toBeInTheDocument();
  });

  it("disables Apply until every conflict has a pick, fills Result on pick, and counts typed Result as a pick", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate(
      "# Name\n## Work\n- a\n- b\n\n## Skills\n- s1\n- s2",
      "# Name\n## Work\n- A1\n- b\n\n## Skills\n- s1\n- S2-ours",
      "# Name\n## Work\n- A2\n- b\n\n## Skills\n- s1\n- S2-theirs"
    );
    routes["GET /api/resumes/fork/merge"] = () =>
      json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: "h1", template });
    routes["POST /api/resumes/fork/resolve"] = () =>
      json(200, { changed: true, version: 2, parent: "base-v2", moved: 0 });

    render(<MergeResolver tag="fork" />);
    const apply = await screen.findByRole("button", { name: "Apply" });
    expect(apply).toBeDisabled();
    expect(screen.getByText("0 of 2")).toBeInTheDocument();

    const cards = within(screen.getByRole("list", { name: "Conflicts" })).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    await userEvent.click(within(cards[0]).getByRole("button", { name: "Old fork" }));
    expect(within(cards[0]).getByLabelText("New fork for conflict 1")).toHaveValue("- A1");
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(apply).toBeDisabled();

    const secondResult = within(cards[1]).getByLabelText("New fork for conflict 2");
    await userEvent.type(secondResult, "- Custom skill");
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    expect(apply).toBeEnabled();

    await userEvent.click(apply);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/resume?tag=fork"));
    const postCall = fetchMock.mock.calls.find(([url, init]) => init?.method === "POST" && url === "/api/resumes/fork/resolve");
    expect(JSON.parse(postCall?.[1]?.body as string)).toEqual({
      forkHash: "h1",
      parentTag: "base-v2",
      picks: [
        { id: "conflict-1", pick: "fork" },
        { id: "conflict-2", pick: "custom", text: "- Custom skill" },
      ],
    });
  });

  it("labels delete-versus-edit conflicts as Keep section and Delete section", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate(
      "## A\n- a\n- a2\n\n## B\n- b\n- b2\n\n## C\n- c",
      "## A\n- a\n- a2\n\n## B\n- b\n- B2\n\n## C\n- c",
      "## A\n- a\n- a2\n\n## C\n- c\n- t"
    );
    routes["GET /api/resumes/fork/merge"] = () =>
      json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: "h1", template });

    render(<MergeResolver tag="fork" />);
    const card = (await within(await screen.findByRole("list", { name: "Conflicts" })).findAllByRole("listitem"))[0];
    expect(within(card).getByRole("button", { name: "Keep section" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Delete section" })).toBeInTheDocument();

    await userEvent.click(within(card).getByRole("button", { name: "Delete section" }));
    expect(within(card).getByLabelText("New fork for conflict 1")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("toggles between Diff-only and Result, with a live preview", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
    routes["GET /api/resumes/fork/merge"] = () =>
      json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: "h1", template });
    routes["POST /api/resumes/fork/resolve"] = () =>
      json(200, { changed: true, version: 2, parent: "base-v2", moved: 0 });

    render(<MergeResolver tag="fork" />);
    await screen.findByRole("list", { name: "Conflicts" });

    expect(screen.queryByRole("button", { name: "Stacked" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Columns" })).not.toBeInTheDocument();
    const card = within(screen.getByRole("list", { name: "Conflicts" })).getAllByRole("listitem")[0];
    const labels = Array.from(card.querySelectorAll(".resume-merge-pane .muted")).map((node) => node.textContent);
    expect(labels).toEqual(["Old parent", "Old fork", "New parent", "New fork"]);

    await userEvent.click(screen.getByRole("button", { name: "Result" }));
    const docBox = screen.getByRole("textbox", { name: "Merged document" });
    expect(document.querySelector(".resume-editor-panes .resume-sheet-frame")).not.toBeNull();
    expect((docBox as HTMLTextAreaElement).value).toContain("<<<<<<< UNRESOLVED:");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

    await userEvent.clear(docBox);
    await userEvent.type(docBox, "a\nMANUAL\nc");
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/resume?tag=fork"));
    const postCall = fetchMock.mock.calls.find(([url, init]) => init?.method === "POST" && url === "/api/resumes/fork/resolve");
    expect(JSON.parse(postCall?.[1]?.body as string)).toEqual({
      forkHash: "h1",
      parentTag: "base-v2",
      document: "a\nMANUAL\nc",
    });
  });

  it("warns on beforeunload when picks exist and confirms on Cancel", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
    routes["GET /api/resumes/fork/merge"] = () =>
      json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: "h1", template });

    render(<MergeResolver tag="fork" />);
    await screen.findByRole("list", { name: "Conflicts" });

    const cleanEvent = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: "Old fork" }));
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    fireEvent(window, dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    const cancel = screen.getByRole("button", { name: "Cancel" });
    await userEvent.click(cancel);
    expect(cancel).toBeInTheDocument();
    expect(screen.getByText("Discard changes?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByText("Discard changes?")).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(push).toHaveBeenCalledWith("/resume?tag=fork");
  });

  it.each([
    [409, { reason: "locked", error: "Locked. Cannot change." }, "Locked. Cannot change."],
    [422, { reason: "no_parent", error: "This resume has no parent." }, "This resume has no parent."],
    [409, { reason: "no_conflicts", error: "No conflicts to resolve." }, "No conflicts to resolve."],
    [404, { reason: "not_found", error: "Resume not found." }, "Resume not found."],
  ])("shows an actionable state and Back link on GET %i", async (status, body, expectedText) => {
    const MergeResolver = await loadComponent();
    routes["GET /api/resumes/fork/merge"] = () => json(status, body);

    render(<MergeResolver tag="fork" />);
    expect(await screen.findByText(expectedText)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Resume" })).toHaveAttribute("href", "/resume?tag=fork");
  });

  it("shows stale error with Reload button when Apply returns 409 stale", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate("a\nb\nc", "a\nOURS\nc", "a\nTHEIRS\nc");
    let fetches = 0;
    routes["GET /api/resumes/fork/merge"] = () => {
      fetches++;
      return json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: `h${fetches}`, template });
    };
    routes["POST /api/resumes/fork/resolve"] = () =>
      json(409, { reason: "stale", error: "The fork or parent changed. Reload the page." });

    render(<MergeResolver tag="fork" />);
    await screen.findByRole("list", { name: "Conflicts" });
    await userEvent.click(screen.getByRole("button", { name: "Old fork" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The fork or parent changed. Reload the page.");
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(fetches).toBe(2));
    expect(screen.getByText("0 of 1")).toBeInTheDocument();
  });

  it("handles both-reordered sections with Fork and New parent choices", async () => {
    const MergeResolver = await loadComponent();
    const template = buildMergeTemplate(
      "## A\n- a\n\n## B\n- b\n\n## C\n- c",
      "## B\n- b\n\n## A\n- a\n\n## C\n- c",
      "## C\n- c\n\n## A\n- a\n\n## B\n- b"
    );
    routes["GET /api/resumes/fork/merge"] = () =>
      json(200, { tag: "fork", baseTag: "base-v1", parentTag: "base-v2", forkHash: "h1", template });

    render(<MergeResolver tag="fork" />);
    const card = (await within(await screen.findByRole("list", { name: "Conflicts" })).findAllByRole("listitem"))[0];
    expect(within(card).getByText("Section order")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Both" })).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "New parent" }));
    expect(within(card).getByLabelText("New fork for conflict 1")).toHaveValue("## C\n## A\n## B");
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });
});
