import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@/tests/user-event";
import { linkDocumentJob } from "@/tests/document-ui";
import ResumePage from "@/app/resume/page";
import { ToastProvider } from "@/shared/ui/toast";
import { ResumeDetailHead } from "@/features/resumes/ui/resume-detail-head";
import type { ResumeMeta } from "@/server/resumes/library";

describe("resume-lock-page", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const meta = (tag: string, over: Record<string, unknown> = {}) => ({
    tag,
    ext: "txt",
    importedAt: "2026-11-02T10:00:00.000Z",
    version: 1,
    textHash: "h",
    ...over,
  });

  const snapshot = (source: string, version: number, over: Record<string, unknown> = {}) =>
    meta(`${source}-v${version}`, { snapshotOf: source, locked: true, version, textHash: `h${version}`, ...over });


  let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json>>;

  const fetchMock = vi.fn();


  beforeEach(() => {
    vi.clearAllMocks();
    routes = {
      "GET /api/resumes": () => json(200, { resumes: [meta("backend", { textHash: "h1" }), snapshot("backend", 1)] }),
      "GET /api/resumes/trash": () => json(200, { entries: [] }),
      "GET /api/resumes/backend": () => json(200, { meta: meta("backend"), text: "Backend text" }),
      "GET /api/resumes/backend-v1": () => json(200, { meta: snapshot("backend", 1), text: "Snapshot text" }),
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

  const row = async (tag: string) =>
    within(await screen.findByRole("group", { name: "Resume forks" })).getByRole("button", { name: tag });

  const detail = () => document.querySelector(".resume-preview") as HTMLElement;


  describe("snapshots in the library", () => {
    it("hides the locked copies from the graph", async () => {
      render(<ResumePage />);
      await row("backend");
      expect(screen.queryByRole("button", { name: "backend-v1" })).not.toBeInTheDocument();
    });

    it("shows a locked copy whose resume was deleted", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [snapshot("gone", 1)] });
      render(<ResumePage />);
      expect(await row("gone-v1")).toBeInTheDocument();
    });
  });


  it("keeps the Jobs count when the action menu reopens", async () => {
    routes["GET /api/resumes/backend/jobs"] = () => json(200, {
      jobs: [{ jobId: "job", title: "Engineer", company: "Acme", tag: "backend-v1", version: 1 }],
    });
    render(<ResumePage />);
    await row("backend");
    const menu = await within(detail()).findByRole("button", { name: "More actions" });
    await userEvent.click(menu);
    expect(await screen.findByRole("menuitem", { name: "Jobs (1)" })).toBeInTheDocument();
    await userEvent.click(menu);
    await userEvent.click(menu);
    expect(screen.getByRole("menuitem", { name: "Jobs (1)" })).toBeInTheDocument();
    expect(calls("GET /api/resumes/backend/jobs")).toHaveLength(1);
  });


  it("links a job to the current resume from the editor menu", async () => {
    routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend")] });
    routes["GET /api/jobs"] = () => json(200, [{ job_id: "job", title: "Engineer", company: "Acme" }]);
    routes["PUT /api/jobs/job/submitted"] = () => json(200, { submitted: { tag: "backend-v1" } });
    render(<ResumePage />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await linkDocumentJob("job");
    await waitFor(() => expect(calls("PUT /api/jobs/job/submitted")).toHaveLength(1));
    expect(JSON.parse(calls("PUT /api/jobs/job/submitted")[0][1].body)).toEqual({ tag: "backend" });
  });

  describe("Lock button", () => {
    it("reads Unlock and is enabled when the text matches the newest snapshot", async () => {
      render(<ResumePage />);
      await row("backend");
      const button = await within(detail()).findByRole("button", { name: "Unlock" });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("data-state", "locked");
      expect(within(detail()).queryByRole("button", { name: "Lock" })).not.toBeInTheDocument();
    });

    it("sits with the version selector next to the title, apart from the action buttons", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend", { version: 2, textHash: "h9" }), snapshot("backend", 1)] });
      render(<ResumePage />);
      await row("backend");
      const lock = await within(detail()).findByRole("button", { name: "Lock" });
      const select = within(detail()).getByRole("combobox", { name: "Version" });
      for (const status of [lock, select]) {
        expect(status.closest(".resume-title-line")).not.toBeNull();
        expect(status.closest(".resume-actions")).toBeNull();
      }
      const title = within(detail()).getByRole("button", { name: "backend" });
      const line = title.closest(".resume-title-line") as HTMLElement;
      expect([...line.querySelectorAll("button, select")]).toEqual([title, lock, select]);
    });

    it("reads Lock and is enabled when the text differs from every snapshot", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend", { textHash: "h9" }), snapshot("backend", 1)] });
      render(<ResumePage />);
      await row("backend");
      const button = await within(detail()).findByRole("button", { name: "Lock" });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("data-state", "unlocked");
    });

    it("unlocks the newest snapshot and reloads the list", async () => {
      let unlocked = false;
      routes["GET /api/resumes"] = () =>
        json(200, { resumes: unlocked ? [meta("backend", { textHash: "h1" })] : [meta("backend", { textHash: "h1" }), snapshot("backend", 1)] });
      routes["DELETE /api/resumes/backend/lock"] = () => {
        unlocked = true;
        return json(200, { tag: "backend-v1" });
      };
      render(<ResumePage />);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Unlock" }));
      expect(calls("DELETE /api/resumes/backend/lock")).toHaveLength(1);
      expect(await within(detail()).findByRole("button", { name: "Lock" })).toBeEnabled();
      expect(within(detail()).queryByRole("combobox", { name: "Version" })).not.toBeInTheDocument();
    });

    it("shows an error when a fork uses the snapshot", async () => {
      routes["DELETE /api/resumes/backend/lock"] = () => json(409, { error: "x", reason: "in_use" });
      render(<ToastProvider><ResumePage /></ToastProvider>);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Unlock" }));
      expect(await screen.findByText("A fork uses this snapshot.")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(detail()).getByRole("button", { name: "Unlock" })).toBeInTheDocument();
    });

    it("shows an error when the unlock fails", async () => {
      routes["DELETE /api/resumes/backend/lock"] = () => json(500, { error: "boom" });
      render(<ToastProvider><ResumePage /></ToastProvider>);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Unlock" }));
      expect(await screen.findByText("The resume could not be unlocked.")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("locks the resume and reloads the list", async () => {
      let locked = false;
      routes["GET /api/resumes"] = () =>
        json(200, {
          resumes: locked ? [meta("backend", { textHash: "h1" }), snapshot("backend", 1)] : [meta("backend", { textHash: "h9" })],
        });
      routes["POST /api/resumes/backend/lock"] = () => {
        locked = true;
        return json(200, { tag: "backend-v1", created: true });
      };
      render(<ResumePage />);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Lock" }));
      expect(calls("POST /api/resumes/backend/lock")).toHaveLength(1);
      expect(await within(detail()).findByRole("button", { name: "Unlock" })).toBeEnabled();
    });

    it("shows an error when the lock fails", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend", { textHash: "h9" })] });
      routes["POST /api/resumes/backend/lock"] = () => json(500, { error: "boom" });
      render(<ToastProvider><ResumePage /></ToastProvider>);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Lock" }));
      expect(await screen.findByText("The resume could not be locked.")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
    });
  });


  describe("Version shown while editing", () => {
    beforeEach(() => {
    });

    it("shows the next version after the dialog when the text is locked", async () => {
      render(<ResumePage />);
      await row("backend");
      expect(detail()).not.toHaveTextContent("version 1");
      await userEvent.click(await within(detail()).findByRole("button", { name: "View" }));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Edit" }));
      await userEvent.click(await screen.findByRole("button", { name: "Start version 2" }));
      await waitFor(() => expect(detail().querySelector(".resume-version")).toHaveTextContent("v2"));
    });

    it("keeps the version when the text is not locked", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend", { textHash: "h9" }), snapshot("backend", 1)] });
      render(<ResumePage />);
      await row("backend");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Edit" }));
      await waitFor(() => expect(within(detail()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument());
      expect(detail()).not.toHaveTextContent(/version \d/);
    });
  });


  describe("Version dropdown", () => {
    beforeEach(() => {
      routes["GET /api/resumes"] = () =>
        json(200, { resumes: [meta("backend", { version: 2, textHash: "h9" }), snapshot("backend", 1)] });
    });

    it("lists the snapshots and opens one read-only", async () => {
      render(<ResumePage />);
      await row("backend");
      const select = await within(detail()).findByRole("combobox", { name: "Version" });
      expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["v2", "v1"]);
      await userEvent.selectOptions(select, "v1");
      await waitFor(() => expect(detail()).toHaveTextContent("backend-v1"));
      expect(within(detail()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
      expect(await within(detail()).findByText("Snapshot text")).toBeInTheDocument();
      const button = within(detail()).getByRole("button", { name: "Unlock" });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("data-state", "locked");
    });

    it("opens a snapshot with View and has no Edit button", async () => {
      render(<ResumePage />);
      await row("backend");
      await userEvent.selectOptions(await within(detail()).findByRole("combobox", { name: "Version" }), "v1");
      await userEvent.click(await within(detail()).findByRole("button", { name: "View" }));
      const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
      expect(editor).toHaveValue("Snapshot text");
      expect(editor).toHaveAttribute("readonly");
      expect(within(detail()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    });

    it("unlocks the opened snapshot", async () => {
      routes["DELETE /api/resumes/backend-v1/lock"] = () => json(200, { tag: "backend-v1" });
      render(<ResumePage />);
      await row("backend");
      await userEvent.selectOptions(await within(detail()).findByRole("combobox", { name: "Version" }), "v1");
      await userEvent.click(await within(detail()).findByRole("button", { name: "Unlock" }));
      expect(calls("DELETE /api/resumes/backend-v1/lock")).toHaveLength(1);
    });

    it("lists no snapshot that has the same text as the current resume", async () => {
      routes["GET /api/resumes"] = () =>
        json(200, { resumes: [meta("backend", { version: 2, textHash: "h2" }), snapshot("backend", 2, { textHash: "h2" })] });
      render(<ResumePage />);
      await row("backend");
      expect(within(detail()).queryByRole("combobox", { name: "Version" })).not.toBeInTheDocument();
    });

    it("returns to the current resume", async () => {
      render(<ResumePage />);
      await row("backend");
      const select = await within(detail()).findByRole("combobox", { name: "Version" });
      await userEvent.selectOptions(select, "v1");
      await userEvent.selectOptions(within(detail()).getByRole("combobox", { name: "Version" }), "backend");
      await waitFor(() => expect(within(detail()).getByRole("button", { name: "Edit" })).toBeInTheDocument());
    });

    it("is absent when the resume has no snapshots", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend")] });
      render(<ResumePage />);
      await row("backend");
      expect(within(detail()).queryByRole("combobox", { name: "Version" })).not.toBeInTheDocument();
    });
  });


  describe("fork updates", () => {
    const forkList = (parentVersion: number) => [
      meta("base", { version: 2, textHash: "h2" }),
      snapshot("base", 1),
      snapshot("base", 2),
      meta("fork", { parent: `base-v${parentVersion}`, importedAt: "2026-11-03T10:00:00.000Z" }),
    ];

    it("shows Update and a marker when the parent has a newer snapshot", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(1) });
      render(<ResumePage />);
      expect(within(await row("fork")).getByTitle("Update available")).toBeInTheDocument();
      expect(await row("fork")).not.toHaveTextContent("Update available");
      await userEvent.click(await row("fork"));
      expect(await within(detail()).findByRole("button", { name: "Update" })).toBeInTheDocument();
      expect(within(await row("base")).queryByTitle("Update available")).not.toBeInTheDocument();
    });

    it("marks Update with a blue dot and names the cause in its tooltip", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(1) });
      render(<ResumePage />);
      await userEvent.click(await row("fork"));
      const button = await within(detail()).findByRole("button", { name: "Update" });
      expect(button).toHaveAttribute("title", "Forked parent has a newer locked version: base-v2. Current parent version: base-v1.");
      expect(button.querySelector(".resume-outdated")).not.toBeNull();
    });

    it("shows neither when the fork is pinned to the newest snapshot", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(2) });
      render(<ResumePage />);
      expect(within(await row("fork")).queryByTitle("Update available")).not.toBeInTheDocument();
      await userEvent.click(await row("fork"));
      await waitFor(() => expect(detail()).toHaveTextContent("fork"));
      expect(within(detail()).queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
    });

    it("updates the fork and reloads", async () => {
      let updated = false;
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(updated ? 2 : 1) });
      routes["POST /api/resumes/fork/update"] = () => {
        updated = true;
        return json(200, { changed: true, version: 1, parent: "base-v2", moved: 0 });
      };
      routes["GET /api/resumes/fork"] = () => json(200, { meta: meta("fork"), text: "Fork text" });
      render(<ResumePage />);
      await userEvent.click(await row("fork"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
      await waitFor(() => expect(within(detail()).queryByRole("button", { name: "Update" })).not.toBeInTheDocument());
      expect(calls("POST /api/resumes/fork/update")).toHaveLength(1);
    });

    describe("moved bullet count", () => {
      const renderWithToast = () =>
        render(
          <ToastProvider>
            <ResumePage />
          </ToastProvider>
        );
      const updateWithMoved = (moved: number, changed = true) => {
        let updated = false;
        routes["GET /api/resumes"] = () => json(200, { resumes: forkList(updated ? 2 : 1) });
        routes["POST /api/resumes/fork/update"] = () => {
          updated = true;
          return json(200, { changed, version: 1, parent: "base-v2", moved });
        };
        routes["GET /api/resumes/fork"] = () => json(200, { meta: meta("fork"), text: "Fork text" });
      };

      it("reports the count when the update moved bullets", async () => {
        updateWithMoved(2);
        renderWithToast();
        await userEvent.click(await row("fork"));
        await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
        expect(await screen.findByText("2 moved bullets merged")).toBeInTheDocument();
      });

      it("uses the singular for one moved bullet", async () => {
        updateWithMoved(1);
        renderWithToast();
        await userEvent.click(await row("fork"));
        await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
        expect(await screen.findByText("1 moved bullet merged")).toBeInTheDocument();
      });

      it("says nothing when the update left the resume unchanged", async () => {
        updateWithMoved(2, false);
        renderWithToast();
        await userEvent.click(await row("fork"));
        await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
        await waitFor(() => expect(calls("POST /api/resumes/fork/update")).toHaveLength(1));
        expect(screen.queryByText(/moved bullet/)).not.toBeInTheDocument();
      });

      it("says nothing when no bullet moved", async () => {
        updateWithMoved(0);
        renderWithToast();
        await userEvent.click(await row("fork"));
        await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
        await waitFor(() => expect(calls("POST /api/resumes/fork/update")).toHaveLength(1));
        expect(screen.queryByText(/moved bullet/)).not.toBeInTheDocument();
      });
    });

    describe("conflict toast", () => {
      const conflict = (n: number) => ({ base: [`base ${n}`], ours: [`ours ${n}`, `ours ${n} b`], theirs: [`theirs ${n}`] });
      const triggerConflicts = async (count: number) => {
        routes["GET /api/resumes"] = () => json(200, { resumes: forkList(1) });
        routes["POST /api/resumes/fork/update"] = () =>
          json(409, { reason: "conflict", conflicts: Array.from({ length: count }, (_, i) => conflict(i + 1)) });
        routes["GET /api/resumes/fork"] = () => json(200, { meta: meta("fork"), text: "Fork text" });
        render(
          <ToastProvider>
            <ResumePage />
          </ToastProvider>
        );
        await userEvent.click(await row("fork"));
        await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
        return within(screen.getByRole("status"));
      };

      it("shows the conflict count and Resolve link in a toast without rendering inline alerts", async () => {
        const toast = await triggerConflicts(2);
        expect(await toast.findByText("Conflict in 2 places. Fork unchanged.")).toBeInTheDocument();
        expect(toast.getByRole("link", { name: "Resolve" })).toHaveAttribute("href", "/resume/merge?tag=fork");
        expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
        expect(within(detail()).queryByRole("list", { name: "Conflicts" })).not.toBeInTheDocument();
      });

      it("uses the singular for one conflict place", async () => {
        const toast = await triggerConflicts(1);
        expect(await toast.findByText("Conflict in 1 place. Fork unchanged.")).toBeInTheDocument();
        expect(toast.getByRole("link", { name: "Resolve" })).toHaveAttribute("href", "/resume/merge?tag=fork");
      });
    });

    it("shows a locked toast and no inline alert or conflict list", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(1) });
      routes["POST /api/resumes/fork/update"] = () => json(409, { reason: "locked", error: "A locked resume cannot change." });
      routes["GET /api/resumes/fork"] = () => json(200, { meta: meta("fork"), text: "Fork text" });
      render(
        <ToastProvider>
          <ResumePage />
        </ToastProvider>
      );
      await userEvent.click(await row("fork"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
      expect(await screen.findByText("Locked. Cannot change.")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(detail()).queryByRole("list", { name: "Conflicts" })).not.toBeInTheDocument();
    });

    it("shows a conflict toast and keeps the Update button", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: forkList(1) });
      routes["POST /api/resumes/fork/update"] = () => json(409, { reason: "conflict", conflicts: [] });
      routes["GET /api/resumes/fork"] = () => json(200, { meta: meta("fork"), text: "Fork text" });
      render(
        <ToastProvider>
          <ResumePage />
        </ToastProvider>
      );
      await userEvent.click(await row("fork"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update" }));
      expect(await screen.findByText("Conflict in 0 places. Fork unchanged.")).toBeInTheDocument();
      expect(within(detail()).getByRole("button", { name: "Update" })).toBeInTheDocument();
    });
  });


  describe("delete with snapshots", () => {
    const openDelete = async (tag: string) => {
      await userEvent.click(await row(tag));
      await userEvent.click(await within(detail()).findByRole("button", { name: "More actions" }));
      await userEvent.click(within(detail()).getByRole("menuitem", { name: "Delete" }));
    };

    it("has a Snapshots checkbox that is off by default", async () => {
      render(<ResumePage />);
      await openDelete("backend");
      expect(screen.getByRole("checkbox", { name: "Snapshots" })).not.toBeChecked();
    });

    it("sends no query without the checkbox", async () => {
      routes["DELETE /api/resumes/backend"] = () => json(200, { ok: true, orphaned: [] });
      render(<ResumePage />);
      await openDelete("backend");
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      await waitFor(() => expect(calls("DELETE /api/resumes/backend")).toHaveLength(1));
    });

    it("sends snapshots=true with the checkbox", async () => {
      routes["DELETE /api/resumes/backend?snapshots=true"] = () => json(200, { ok: true, orphaned: [] });
      render(<ResumePage />);
      await openDelete("backend");
      await userEvent.click(screen.getByRole("checkbox", { name: "Snapshots" }));
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      await waitFor(() => expect(calls("DELETE /api/resumes/backend?snapshots=true")).toHaveLength(1));
    });

    it("warns about the forks that become roots", async () => {
      routes["GET /api/resumes"] = () =>
        json(200, { resumes: [meta("backend"), snapshot("backend", 1), meta("fork", { parent: "backend-v1" })] });
      render(<ResumePage />);
      await openDelete("backend");
      expect(screen.queryByText(/become roots/i)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("checkbox", { name: "Snapshots" }));
      expect(screen.getByRole("alert")).toHaveTextContent("These forks become roots: fork.");
    });

    it("confirms nested forks independently of snapshots", async () => {
      routes["GET /api/resumes"] = () => json(200, {
        resumes: [meta("backend"), snapshot("backend", 1), meta("fork", { parent: "backend-v1" }),
          snapshot("fork", 1), meta("leaf", { parent: "fork-v1" })],
      });
      routes["DELETE /api/resumes/backend?forks=true"] = () => json(200, { ok: true, orphaned: [] });
      render(<ResumePage />);
      await openDelete("backend");
      const forks = screen.getByRole("checkbox", { name: "Forks" });
      expect(forks).not.toBeChecked();
      await userEvent.click(forks);
      expect(screen.getByText("Forks to delete: fork, leaf.")).toBeInTheDocument();
      expect(screen.queryByText(/become roots/i)).not.toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Snapshots" })).not.toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      await waitFor(() => expect(calls("DELETE /api/resumes/backend?forks=true")).toHaveLength(1));
    });

    it("requires a new confirmation after the cascade changes", async () => {
      const initial = [meta("backend"), snapshot("backend", 1), meta("fork", { parent: "backend-v1" })];
      const fresh = [...initial, meta("late", { parent: "fork" })];
      const request = "DELETE /api/resumes/backend?forks=true";
      routes["GET /api/resumes"] = () => json(200, { resumes: initial });
      routes[request] = () => json(409, { reason: "changed", removedTags: ["backend", "fork", "late"], resumes: fresh });
      render(<ResumePage />);
      await openDelete("backend");
      await userEvent.click(screen.getByRole("checkbox", { name: "Forks" }));
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      expect(await screen.findByText("Forks to delete: fork, late.")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Review the updated deletion.");
      expect(JSON.parse(calls(request)[0][1].body)).toEqual({ removedTags: ["backend", "fork"] });
      routes[request] = () => json(200, { ok: true });
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      expect(JSON.parse(calls(request)[1][1].body)).toEqual({ removedTags: ["backend", "fork", "late"] });
    });

    it("has no checkbox for a resume without snapshots", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("backend")] });
      render(<ResumePage />);
      await openDelete("backend");
      expect(screen.queryByRole("checkbox", { name: "Snapshots" })).not.toBeInTheDocument();
    });
  });


  describe("Recently deleted", () => {
    const entries = [{ id: "e1", tags: ["old", "old-v1"], cleared: [], deletedAt: "2026-11-10T08:00:00.000Z" }];

    it("lists the entries under the graph with a Restore button", async () => {
      routes["GET /api/resumes/trash"] = () => json(200, { entries });
      render(<ResumePage />);
      await row("backend");
      const region = await screen.findByRole("region", { name: "Recently deleted" });
      expect(region).toHaveTextContent("old, old-v1");
      expect(within(region).getByRole("button", { name: "Restore" })).toBeInTheDocument();
    });

    it("dims the snapshot tags and keeps the resume tag in the normal colour", async () => {
      routes["GET /api/resumes/trash"] = () => json(200, { entries });
      render(<ResumePage />);
      const region = await screen.findByRole("region", { name: "Recently deleted" });
      expect(within(region).getByText("old-v1")).toHaveClass("muted");
      expect(within(region).getByText("old")).not.toHaveClass("muted");
    });

    it("shows the deletion date", async () => {
      routes["GET /api/resumes/trash"] = () => json(200, { entries });
      render(<ResumePage />);
      expect(await within(await screen.findByRole("region", { name: "Recently deleted" })).findByText("2026-11-10")).toBeInTheDocument();
    });

    it("keeps every Restore button in the same action column", async () => {
      routes["GET /api/resumes/trash"] = () =>
        json(200, { entries: [...entries, { id: "e2", tags: ["wip"], cleared: [], deletedAt: "2026-11-12T08:00:00.000Z" }] });
      render(<ResumePage />);
      const region = await screen.findByRole("region", { name: "Recently deleted" });
      const columns = within(region)
        .getAllByRole("button", { name: "Restore" })
        .map((button) => button.parentElement as HTMLElement);
      expect(columns).toHaveLength(2);
      for (const column of columns) {
        expect(column).toHaveClass("resume-trash-action");
        expect(column.parentElement).toHaveClass("resume-trash-row");
        expect(column.parentElement?.lastElementChild).toBe(column);
      }
      expect(columns[0].className).toBe(columns[1].className);
    });

    it("is folded by default and opens on a click", async () => {
      routes["GET /api/resumes/trash"] = () => json(200, { entries });
      render(<ResumePage />);
      const region = await screen.findByRole("region", { name: "Recently deleted" });
      const details = region.querySelector("details") as HTMLDetailsElement;
      expect(details.open).toBe(false);
      await userEvent.click(within(region).getByText("Recently deleted"));
      expect(details.open).toBe(true);
    });

    it("is absent when nothing was deleted", async () => {
      render(<ResumePage />);
      await row("backend");
      expect(screen.queryByRole("region", { name: "Recently deleted" })).not.toBeInTheDocument();
    });

    it("restores an entry and reloads", async () => {
      let restored = false;
      routes["GET /api/resumes/trash"] = () => json(200, { entries: restored ? [] : entries });
      routes["POST /api/resumes/trash/e1/restore"] = () => {
        restored = true;
        return json(200, { tags: ["old", "old-v1"] });
      };
      render(<ResumePage />);
      await userEvent.click(await within(await screen.findByRole("region", { name: "Recently deleted" })).findByRole("button", { name: "Restore" }));
      await waitFor(() => expect(screen.queryByRole("region", { name: "Recently deleted" })).not.toBeInTheDocument());
      expect(calls("POST /api/resumes/trash/e1/restore")).toHaveLength(1);
    });

    it("shows an error when the restore fails", async () => {
      routes["GET /api/resumes/trash"] = () => json(200, { entries });
      routes["POST /api/resumes/trash/e1/restore"] = () => json(500, { error: "boom" });
      render(<ResumePage />);
      await userEvent.click(await within(await screen.findByRole("region", { name: "Recently deleted" })).findByRole("button", { name: "Restore" }));
      expect(await screen.findByText("The resume could not be restored.")).toBeInTheDocument();
    });
  });


  describe("Update forks", () => {
    const list = (parentVersion: number) => [
      meta("base", { version: 2, textHash: "h2" }),
      snapshot("base", 1),
      snapshot("base", 2),
      meta("fork", { parent: `base-v${parentVersion}`, importedAt: "2026-11-03T10:00:00.000Z" }),
    ];

    it("names the newest locked version and the forks behind in the tooltip", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [...list(1), meta("fork-b", { parent: "base-v1" })] });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      render(<ResumePage />);
      await userEvent.click(await row("base"));
      const button = await within(detail()).findByRole("button", { name: "Update forks (2)" });
      expect(button).toHaveAttribute(
        "title",
        "Parent has a newer locked version: base-v2. Forks on an older version: fork, fork-b.",
      );
    });

    it("lists the first 5 forks and then an ellipsis", async () => {
      const forks = Array.from({ length: 7 }, (_, n) => meta(`f${n + 1}`, { parent: "base-v1" }));
      routes["GET /api/resumes"] = () => json(200, { resumes: [...list(1).slice(0, 3), ...forks] });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      render(<ResumePage />);
      await userEvent.click(await row("base"));
      const button = await within(detail()).findByRole("button", { name: "Update forks (7)" });
      expect(button).toHaveAttribute(
        "title",
        "Parent has a newer locked version: base-v2. Forks on an older version: f1, f2, f3, f4, f5, ...",
      );
    });

    it("counts the forks that are behind and updates them with one click", async () => {
      let done = false;
      routes["GET /api/resumes"] = () => json(200, { resumes: list(done ? 2 : 1) });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      routes["POST /api/resumes/base/propagate"] = () => {
        done = true;
        return json(200, { locked: null, updated: ["fork"], unchanged: [], blocked: [] });
      };
      render(<ResumePage />);
      await userEvent.click(await row("base"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update forks (1)" }));
      expect(calls("POST /api/resumes/base/propagate")).toHaveLength(1);
      await waitFor(() => expect(within(detail()).queryByRole("button", { name: /Update forks/ })).not.toBeInTheDocument());
    });

    it("names the forks that need a manual merge in a toast with links", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: list(1) });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      routes["POST /api/resumes/base/propagate"] = () =>
        json(200, { locked: null, updated: [], unchanged: [], blocked: [{ tag: "fork", conflicts: [] }] });
      render(
        <ToastProvider>
          <ResumePage />
        </ToastProvider>
      );
      await userEvent.click(await row("base"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update forks (1)" }));
      const toast = within(screen.getByRole("status"));
      expect(await toast.findByRole("link", { name: "fork" })).toHaveAttribute("href", "/resume/merge?tag=fork");
      expect(screen.getByRole("status")).toHaveTextContent("Conflict: fork");
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(detail()).getByRole("button", { name: "Update forks (1)" })).toBeInTheDocument();
    });

    it("counts the forks that failed in a toast", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: list(1) });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      routes["POST /api/resumes/base/propagate"] = () =>
        json(200, {
          locked: null,
          updated: [],
          unchanged: [],
          blocked: [],
          failed: [{ tag: "a", reason: "no_parent" }, { tag: "b", reason: "locked" }],
        });
      render(
        <ToastProvider>
          <ResumePage />
        </ToastProvider>
      );
      await userEvent.click(await row("base"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update forks (1)" }));
      expect(await screen.findByText("Failed: 2")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("shows an error toast when the request fails", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: list(1) });
      routes["GET /api/resumes/base"] = () => json(200, { meta: meta("base"), text: "Base text" });
      routes["POST /api/resumes/base/propagate"] = () => json(500, { error: "boom" });
      render(
        <ToastProvider>
          <ResumePage />
        </ToastProvider>
      );
      await userEvent.click(await row("base"));
      await userEvent.click(await within(detail()).findByRole("button", { name: "Update forks (1)" }));
      expect(await screen.findByText("Update failed.")).toBeInTheDocument();
      expect(within(detail()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("is absent when every fork is up to date and on a fork", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: list(2) });
      render(<ResumePage />);
      await userEvent.click(await row("base"));
      await waitFor(() => expect(detail()).toHaveTextContent("base"));
      expect(within(detail()).queryByRole("button", { name: /Update forks/ })).not.toBeInTheDocument();
    });
  });
});

describe("resume-detail-head", () => {
  const meta: ResumeMeta = {
    tag: "backend",
    ext: "txt",
    importedAt: "2026-11-02T10:00:00.000Z",
    version: 1,
    textHash: "h1",
  } as ResumeMeta;


  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  afterEach(() => {
    vi.unstubAllGlobals();
  });


  function renderHead(saveAction = vi.fn(), canSave = true) {
    const noop = () => {};
    render(
      <ToastProvider>
        <ResumeDetailHead
          meta={meta}
          all={[meta]}
          tags={["backend"]}
          editing
          readOnly={false}
          onOpenVersion={noop}
          onUpdated={noop}
          onView={noop}
          onEdit={noop}
          onBack={noop}
          onRenamed={noop}
          onForked={noop}
          onDeleted={noop}
          saveAction={saveAction}
          canSave={canSave}
          saveStatus="Saved"
        />
      </ToastProvider>
    );
    return saveAction;
  }


  function renderForkHead(target: ResumeMeta, all: ResumeMeta[]) {
    const noop = () => {};
    return render(
      <ToastProvider>
        <ResumeDetailHead
          meta={target}
          all={all}
          tags={all.filter((item) => !item.snapshotOf).map((item) => item.tag)}
          editing={false}
          readOnly={false}
          onOpenVersion={noop}
          onUpdated={noop}
          onView={noop}
          onEdit={noop}
          onBack={noop}
          onRenamed={noop}
          onForked={noop}
          onDeleted={noop}
        />
      </ToastProvider>
    );
  }


  describe("resume detail head", () => {
    it("draws the Back arrow at 18px", () => {
      renderHead();
      const icon = screen.getByRole("button", { name: "Back" }).querySelector("svg") as SVGElement;
      expect(icon.getAttribute("width")).toBe("18");
    });

    it("disables Save when there is nothing to save", async () => {
      renderHead(vi.fn(), false);
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect(screen.getByRole("menuitem", { name: "Save (Ctrl+S)" })).toBeDisabled();
    });

    it("closes the menu after Save runs", async () => {
      const saveAction = renderHead();
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Save (Ctrl+S)" }));
      expect(saveAction).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("shows update conflict in toast with Resolve link and renders no inline message in head", async () => {
      const base: ResumeMeta = { ...meta, tag: "base", version: 2, textHash: "h2" };
      const v1: ResumeMeta = { ...meta, tag: "base-v1", snapshotOf: "base", locked: true, version: 1, textHash: "h1" };
      const v2: ResumeMeta = { ...meta, tag: "base-v2", snapshotOf: "base", locked: true, version: 2, textHash: "h2" };
      const fork: ResumeMeta = { ...meta, tag: "fork", parent: "base-v1", textHash: "hf" };

      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          json(409, {
            reason: "conflict",
            conflicts: [
              { base: ["a"], ours: ["b"], theirs: ["c"] },
              { base: ["d"], ours: ["e"], theirs: ["f"] },
            ],
          })
        )
      );

      const { container } = renderForkHead(fork, [base, v1, v2, fork]);
      await userEvent.click(screen.getByRole("button", { name: "Update" }));

      const toastRegion = screen.getByRole("status");
      expect(within(toastRegion).getByText("Conflict in 2 places. Fork unchanged.")).toBeInTheDocument();
      expect(within(toastRegion).getByRole("link", { name: "Resolve" })).toHaveAttribute("href", "/resume/merge?tag=fork");

      const head = container.querySelector(".resume-detail-head") as HTMLElement;
      expect(head.querySelector("[role='alert'], .alert, .resume-conflicts")).toBeNull();
    });

    it("shows Locked. Cannot change. and Update failed. via toast with no inline message", async () => {
      const base: ResumeMeta = { ...meta, tag: "base", version: 2, textHash: "h2" };
      const v1: ResumeMeta = { ...meta, tag: "base-v1", snapshotOf: "base", locked: true, version: 1, textHash: "h1" };
      const v2: ResumeMeta = { ...meta, tag: "base-v2", snapshotOf: "base", locked: true, version: 2, textHash: "h2" };
      const fork: ResumeMeta = { ...meta, tag: "fork", parent: "base-v1", textHash: "hf" };

      const updates = [json(409, { reason: "locked" }), json(500, { error: "boom" })];
      const fetchMock = vi.fn(async (url: string) =>
        url.endsWith("/jobs") ? json(200, { jobs: [] }) : (updates.shift() ?? json(500, { error: "boom" }))
      );
      vi.stubGlobal("fetch", fetchMock);

      const { container } = renderForkHead(fork, [base, v1, v2, fork]);
      await userEvent.click(screen.getByRole("button", { name: "Update" }));
      expect(within(screen.getByRole("status")).getByText("Locked. Cannot change.")).toBeInTheDocument();
      expect(container.querySelector(".resume-detail-head")?.querySelector("[role='alert'], .alert, .resume-conflicts")).toBeNull();

      await userEvent.click(screen.getByRole("button", { name: "Update" }));
      expect(within(screen.getByRole("status")).getByText("Update failed.")).toBeInTheDocument();
      expect(container.querySelector(".resume-detail-head")?.querySelector("[role='alert'], .alert, .resume-conflicts")).toBeNull();
    });

    it("shows Update forks conflicts and failures via multi-line toast with linked tags and no inline message", async () => {
      const base: ResumeMeta = { ...meta, tag: "base", version: 2, textHash: "h2" };
      const v1: ResumeMeta = { ...meta, tag: "base-v1", snapshotOf: "base", locked: true, version: 1, textHash: "h1" };
      const v2: ResumeMeta = { ...meta, tag: "base-v2", snapshotOf: "base", locked: true, version: 2, textHash: "h2" };
      const f1: ResumeMeta = { ...meta, tag: "f1", parent: "base-v1", textHash: "hf1" };
      const f2: ResumeMeta = { ...meta, tag: "f2", parent: "base-v1", textHash: "hf2" };

      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          json(200, {
            locked: null,
            updated: [],
            unchanged: [],
            blocked: [
              { tag: "f1", conflicts: [] },
              { tag: "f2", conflicts: [] },
            ],
            failed: [{ tag: "f3", reason: "no_parent" }],
          })
        )
      );

      const { container } = renderForkHead(base, [base, v1, v2, f1, f2]);
      await userEvent.click(screen.getByRole("button", { name: "Update forks (2)" }));

      const toastRegion = screen.getByRole("status");
      expect(within(toastRegion).getByRole("link", { name: "f1" })).toHaveAttribute("href", "/resume/merge?tag=f1");
      expect(within(toastRegion).getByRole("link", { name: "f2" })).toHaveAttribute("href", "/resume/merge?tag=f2");
      expect(within(toastRegion).getByText("Failed: 1")).toBeInTheDocument();
      expect(toastRegion.querySelectorAll(".app-toast-line")).toHaveLength(3);
      expect(container.querySelector(".resume-detail-head")?.querySelector("[role='alert'], .alert, .resume-conflicts")).toBeNull();
    });

    it("shows Jobs (N) in the menu, opens the list with links and versions, and closes on Escape", async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === "/api/resumes/backend/jobs") {
          return json(200, {
            jobs: [
              { jobId: "acme-ml-aaaa1111", title: "ML Engineer", company: "Acme", tag: "backend-v1", version: 1 },
              { jobId: "beta-dev-bbbb2222", title: "Developer", company: "Beta", tag: "backend-v2", version: 2 },
            ],
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      renderForkHead(meta, [meta]);
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      const item = await screen.findByRole("menuitem", { name: "Jobs (2)" });
      expect(item).toHaveClass("resume-menu-item");

      await userEvent.click(item);
      const panel = await screen.findByRole("region", { name: "Jobs for backend" });
      const links = within(panel).getAllByRole("link");
      expect(links).toHaveLength(2);
      expect(links[0]).toHaveAttribute("href", "/jobs/acme-ml-aaaa1111/review");
      expect(links[0]).toHaveTextContent("ML Engineer");
      expect(links[0]).toHaveTextContent("Acme");
      expect(links[0]).toHaveTextContent("v1");
      expect(links[1]).toHaveAttribute("href", "/jobs/beta-dev-bbbb2222/review");
      expect(links[1]).toHaveTextContent("Developer");
      expect(links[1]).toHaveTextContent("Beta");
      expect(links[1]).toHaveTextContent("v2");

      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("region", { name: "Jobs for backend" })).not.toBeInTheDocument();
    });

    it("shows No jobs. when the resume was not submitted to any job", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => json(200, { jobs: [] }))
      );

      renderForkHead(meta, [meta]);
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Jobs (0)" }));
      const panel = await screen.findByRole("region", { name: "Jobs for backend" });
      expect(within(panel).getByText("No jobs.")).toBeInTheDocument();
    });

    it("fetches jobs for the source resume when viewing a snapshot", async () => {
      const snap: ResumeMeta = { ...meta, tag: "backend-v1", snapshotOf: "backend", locked: true };
      const fetchMock = vi.fn(async () =>
        json(200, {
          jobs: [{ jobId: "acme-ml-aaaa1111", title: "ML Engineer", company: "Acme", tag: "backend-v1", version: 1 }],
        })
      );
      vi.stubGlobal("fetch", fetchMock);

      renderForkHead(snap, [meta, snap]);
      await userEvent.click(screen.getByRole("button", { name: "More actions" }));
      expect(await screen.findByRole("menuitem", { name: "Jobs (1)" })).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith("/api/resumes/backend/jobs", expect.anything());
    });
  });
});
