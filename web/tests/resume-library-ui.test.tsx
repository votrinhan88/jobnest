import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@/tests/user-event";
import userEventLibrary from "@testing-library/user-event";
import ResumePage from "@/app/resume/page";
import { allCss, rule } from "@/tests/css";

describe("resume-library-page", () => {
  const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });


  const meta = (tag: string, over: Record<string, unknown> = {}) => ({
    tag,

    ext: "pdf",
    importedAt: "2026-11-02T10:00:00.000Z",
    version: 1,
    textHash: "h",
    ...over,
  });


  let routes: Record<string, (init?: RequestInit) => ReturnType<typeof json>>;

  const fetchMock = vi.fn();


  beforeEach(() => {
    vi.clearAllMocks();
    routes = {
      "GET /api/resumes": () =>
        json(200, { resumes: [meta("backend", { version: 2 }), meta("notes", { ext: "md" })] }),
      "GET /api/resumes/notes": () => json(200, { meta: meta("notes"), text: "Notes text" }),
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
    window.history.replaceState(null, "", "/resume");
    vi.unstubAllGlobals();
  });


  const calls = (key: string) => fetchMock.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key);

  const row = async (tag: string) =>
    within(await screen.findByRole("group", { name: "Resume forks" })).getByRole("button", { name: tag });

  const detail = () => document.querySelector(".resume-preview") as HTMLElement;

  const select = async (tag: string) => {
    await userEvent.click(await row(tag));
  };

  const more = async (tag: string) => {
    await select(tag);
    await userEvent.click(within(detail()).getByRole("button", { name: "More actions" }));
    return detail();
  };

  const opener = () => screen.getByRole("button", { name: "Create" });

  const submitCreate = () =>
    within(screen.queryByRole("dialog") ?? document.body).getByRole("button", { name: "Create" });

  const openImport = async () => {
    await row("backend");
    await userEvent.click(opener());
  };


  describe("Resume library page", () => {
    it("opens Create from the create query parameter", async () => {
      window.history.replaceState(null, "", "/resume?create=1");
      render(<ResumePage />);
      const dialog = await screen.findByRole("dialog", { name: "New resume" });
      expect(within(dialog).getByRole("tab", { name: "Template" })).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog", { name: "New resume" })).not.toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).has("create")).toBe(false);
    });

    it("prefills the tag from the prefill query parameter", async () => {
      window.history.replaceState(null, "", "/resume?create=1&prefill=ml-engineer-acme");
      render(<ResumePage />);
      const dialog = await screen.findByRole("dialog", { name: "New resume" });
      expect(within(dialog).getByLabelText("Tag")).toHaveValue("ml-engineer-acme");
      expect(new URLSearchParams(window.location.search).has("prefill")).toBe(false);
    });

    it("keeps the delete confirmation tag style", () => {
      expect(rule(allCss, ".resume-item-tag")["font-weight"]).toBe("500");
    });

    it("filters the graph by the URL query and preserves the query when selecting a resume", async () => {
      window.history.replaceState(null, "", "/resume?q=notes");
      render(<ResumePage />);
      await row("notes");
      const filter = screen.getByRole("searchbox", { name: "Filter" });
      expect(filter).toHaveValue("notes");
      expect(screen.queryByRole("button", { name: "backend" })).not.toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).get("q")).toBe("notes");
      await userEvent.clear(filter);
      expect(await row("backend")).toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).has("q")).toBe(false);
    });

    it("shows graph rows with version and date", async () => {
      render(<ResumePage />);
      const table = await screen.findByRole("table", { name: "Resume forks" });
      expect(within(table).getByRole("columnheader", { name: "Graph" })).toBeInTheDocument();
      const backend = (await row("backend")).closest('[role="row"]') as HTMLElement;
      expect(within(backend).getByRole("cell", { name: "2 Nov" })).toBeInTheDocument();
      expect(within(backend).getByRole("cell", { name: "v2" })).toBeInTheDocument();
      await waitFor(() => expect(detail()).toHaveTextContent("backend"));
      expect(detail()).not.toHaveTextContent(/version 2/i);
      await select("notes");
      expect(detail()).not.toHaveTextContent("notes.md");
    });

    it("points to the Profile page when there is no active profile", async () => {
      routes["GET /api/resumes"] = () => json(400, { error: "No active profile" });
      render(<ResumePage />);
      expect(await screen.findByRole("link", { name: /create a profile/i })).toHaveAttribute("href", "/profile");
    });

    it("shows an error when the list cannot be loaded", async () => {
      routes["GET /api/resumes"] = () => json(500, { error: "boom" });
      render(<ResumePage />);
      expect(await screen.findByRole("alert")).toBeInTheDocument();
    });

    it("views a pdf resume in the viewer and a text resume as text", async () => {
      render(<ResumePage />);
      await select("backend");
      expect(screen.getByTitle("Resume viewer")).toHaveAttribute("src", "/api/resumes/backend/file#toolbar=0&navpanes=0&view=FitH");
      await select("notes");
      expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Notes text");
    });

    it("offers a download link for the original file", async () => {
      render(<ResumePage />);
      const link = within(await more("backend")).getByRole("menuitem", { name: "Download" });
      expect(link).toHaveAttribute("href", "/api/resumes/backend/file?download=1");
    });
  });


  describe("Resume rename", () => {
    it("renames in place when the user clicks the title", async () => {
      render(<ResumePage />);
      await row("backend");
      await userEvent.click(within(detail()).getByRole("button", { name: "backend" }));
      expect(screen.getByLabelText("New tag for backend")).toHaveValue("backend");
    });

    it("sends no request when the tag stays the same", async () => {
      render(<ResumePage />);
      await row("backend");
      await userEvent.click(within(detail()).getByRole("button", { name: "backend" }));
      await userEvent.type(screen.getByLabelText("New tag for backend"), "{Enter}");
      expect(calls("PATCH /api/resumes/backend")).toHaveLength(0);
      expect(screen.queryByLabelText("New tag for backend")).not.toBeInTheDocument();
    });
  });



  describe("Resume page entry", () => {
    it("shows the preview pane from the start with the first resume selected", async () => {
      render(<ResumePage />);
      expect(await row("backend")).toHaveAttribute("aria-current", "true");
      expect(await screen.findByTitle("Resume viewer")).toBeInTheDocument();
    });

    it("lists the resumes first and keeps the import form closed", async () => {
      render(<ResumePage />);
      await row("backend");
      expect(screen.queryByLabelText("Tag")).not.toBeInTheDocument();
      expect(opener()).toBeInTheDocument();
    });

    it("makes Edit the primary action and hides the rare actions in the three-dot menu", async () => {
      render(<ResumePage />);
      await row("backend");
      expect(within(detail()).getByRole("button", { name: "Edit" })).toHaveClass("btn-primary");
      expect(within(detail()).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
      await userEvent.click(within(detail()).getByRole("button", { name: "More actions" }));
      expect(within(detail()).getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    });

    it("closes the menu with Escape and with a click outside", async () => {
      render(<ResumePage />);
      await more("backend");
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      await more("backend");
      await userEvent.click(document.body);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("opens the new resume form with the starter template when the user has no resumes", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [] });
      render(<ResumePage />);
      expect(await screen.findByLabelText("Tag")).toHaveValue("resume");
      expect(screen.getByRole("tab", { name: "Template" })).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("tab", { name: "Fork" })).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });


  describe("Resume library import", () => {
    const file = new File(["# Jane"], "cv.md", { type: "text/markdown" });

    it("sends the tag and the chosen file, then reloads the list", async () => {
      let imported = false;
      routes["GET /api/resumes"] = () => json(200, { resumes: imported ? [meta("new-one")] : [] });
      routes["POST /api/resumes"] = () => {
        imported = true;
        return json(200, { tag: "new-one", version: 1 });
      };
      render(<ResumePage />);
      await screen.findByLabelText("Tag");
      await userEvent.click(screen.getByRole("tab", { name: "Import" }));
      await userEvent.clear(screen.getByLabelText("Tag"));
      await userEvent.type(screen.getByLabelText("Tag"), "new-one");
      await userEventLibrary.upload(screen.getByLabelText("Resume file"), file);
      await userEvent.click(submitCreate());
      expect(await row("new-one")).toBeInTheDocument();
      const body = calls("POST /api/resumes")[0][1].body as FormData;
      expect(body.get("tag")).toBe("new-one");
      expect((body.get("file") as File).name).toBe("cv.md");
    });

    it("creates from the starter template and opens the editor", async () => {
      let created = false;
      routes["GET /api/resumes"] = () => json(200, { resumes: created ? [meta("resume", { ext: "txt" })] : [] });
      routes["GET /api/resumes/resume"] = () => json(200, { meta: meta("resume"), text: "# Your Name" });
      routes["POST /api/resumes"] = () => {
        created = true;
        return json(200, { tag: "resume", version: 1 });
      };
      render(<ResumePage />);
      await screen.findByLabelText("Tag");
      await userEvent.click(submitCreate());
      await waitFor(() => expect(calls("POST /api/resumes")).toHaveLength(1));
      const body = calls("POST /api/resumes")[0][1].body as FormData;
      expect(body.get("tag")).toBe("resume");
      expect(body.get("text")).toContain("## Professional Summary");
      expect(await screen.findByRole("textbox", { name: "Resume text editor" })).toBeInTheDocument();
    });

    it("picks a default tag that does not collide", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("resume"), meta("resume-2")] });
      render(<ResumePage />);
      await row("resume");
      await userEvent.click(opener());
      expect(screen.getByLabelText("Tag")).toHaveValue("resume-3");
    });

    it("forks an existing resume from the new resume form", async () => {
      routes["GET /api/resumes/backend"] = () => json(200, { text: "Backend text" });
      routes["POST /api/resumes"] = () => json(200, { tag: "backend-copy", version: 1 });
      render(<ResumePage />);
      await openImport();
      await userEvent.click(screen.getByRole("tab", { name: "Fork" }));
      await userEvent.selectOptions(screen.getByLabelText("Fork of"), "backend");
      expect(screen.getByLabelText("Tag")).toHaveValue("backend-copy");
      await userEvent.click(submitCreate());
      await waitFor(() => expect(calls("POST /api/resumes")).toHaveLength(1));
      const body = calls("POST /api/resumes")[0][1].body as FormData;
      expect(body.get("text")).toBe("Backend text");
      expect(body.get("parent")).toBe("backend");
    });

    it("blocks an invalid tag", async () => {
      render(<ResumePage />);
      await openImport();
      await userEvent.clear(screen.getByLabelText("Tag"));
      await userEvent.type(screen.getByLabelText("Tag"), "Bad Tag");
      expect(submitCreate()).toBeDisabled();
      expect(screen.getByText(/lowercase letters/i)).toBeInTheDocument();
    });

    it("shows the server error and keeps the form values", async () => {
      routes["POST /api/resumes"] = () => json(415, { error: "Use a PDF, TEX, MD or TXT file." });
      render(<ResumePage />);
      await openImport();
      await userEvent.click(screen.getByRole("tab", { name: "Import" }));
      await userEvent.clear(screen.getByLabelText("Tag"));
      await userEvent.type(screen.getByLabelText("Tag"), "x");
      await userEventLibrary.upload(screen.getByLabelText("Resume file"), new File(["x"], "cv.docx"), { applyAccept: false });
      await userEvent.click(submitCreate());
      expect(await screen.findByRole("alert")).toHaveTextContent("Use a PDF, TEX, MD or TXT file.");
      expect(screen.getByLabelText("Tag")).toHaveValue("x");
    });

    it("disables Create for the file source until a file is chosen", async () => {
      render(<ResumePage />);
      await openImport();
      await userEvent.click(screen.getByRole("tab", { name: "Import" }));
      expect(submitCreate()).toBeDisabled();
      await userEventLibrary.upload(screen.getByLabelText("Resume file"), file);
      expect(submitCreate()).toBeEnabled();
    });

    it("blocks Create when the tag already exists", async () => {
      render(<ResumePage />);
      await openImport();
      await userEvent.clear(screen.getByLabelText("Tag"));
      await userEvent.type(screen.getByLabelText("Tag"), "backend");
      expect(screen.getByText(/tag already exists/i)).toBeInTheDocument();
      expect(submitCreate()).toBeDisabled();
    });

    it.each([
      [409, { error: "The parent resume could not be locked.", reason: "lock_failed" }],
      [422, { error: "A tag cannot end in -v and a number.", reason: "reserved" }],
    ])("shows the server error text when the fork fails with %i", async (status, body) => {
      routes["GET /api/resumes/backend"] = () => json(200, { text: "Body text" });
      routes["POST /api/resumes"] = () => json(status, body);
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Fork" }));
      await userEvent.click(screen.getByRole("button", { name: "Fork" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(body.error);
      expect(screen.queryByText("The fork could not be saved.")).not.toBeInTheDocument();
    });

    it("falls back to the generic text when the fork fails without a message", async () => {
      routes["GET /api/resumes/backend"] = () => json(200, { text: "Body text" });
      routes["POST /api/resumes"] = () => json(500, {});
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Fork" }));
      await userEvent.click(screen.getByRole("button", { name: "Fork" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("The fork could not be saved.");
    });

    it("forks a resume under a new tag with its text", async () => {
      routes["GET /api/resumes/backend"] = () => json(200, { text: "Body text" });
      routes["POST /api/resumes"] = () => json(200, { tag: "backend-copy", version: 1 });
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Fork" }));
      const input = screen.getByLabelText("Fork name for backend");
      expect(input).toHaveValue("backend-copy");
      await userEvent.click(screen.getByRole("button", { name: "Fork" }));
      await waitFor(() => expect(calls("POST /api/resumes")).toHaveLength(1));
      const sent = calls("POST /api/resumes")[0][1].body as FormData;
      expect(sent.get("tag")).toBe("backend-copy");
      expect(sent.get("text")).toBe("Body text");
      expect(sent.get("parent")).toBe("backend");
    });
  });


  describe("Resume library rename and delete", () => {
    it("renames a resume and shows the new tag", async () => {
      let renamed = false;
      routes["GET /api/resumes"] = () => json(200, { resumes: renamed ? [meta("fresh")] : [meta("backend")] });
      routes["PATCH /api/resumes/backend"] = () => {
        renamed = true;
        return json(200, { tag: "fresh" });
      };
      render(<ResumePage />);
      await userEvent.click(await screen.findByRole("button", { name: "backend", description: "Rename" }));
      const input = screen.getByLabelText("New tag for backend");
      await userEvent.clear(input);
      await userEvent.type(input, "fresh{Enter}");
      expect(await row("fresh")).toBeInTheDocument();
      expect(JSON.parse(calls("PATCH /api/resumes/backend")[0][1].body)).toEqual({ tag: "fresh" });
    });

    it("shows a short message when the new tag exists", async () => {
      routes["PATCH /api/resumes/backend"] = () => json(409, { error: "exists" });
      render(<ResumePage />);
      await userEvent.click(await screen.findByRole("button", { name: "backend", description: "Rename" }));
      const input = screen.getByLabelText("New tag for backend");
      await userEvent.clear(input);
      await userEvent.type(input, "notes{Enter}");
      expect(await screen.findByRole("alert")).toHaveTextContent(/already exists/i);
    });

    it("closes the fork and delete popovers when the user clicks away", async () => {
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Fork" }));
      expect(screen.getByLabelText("Fork name for backend")).toBeInTheDocument();
      await userEvent.click(document.body);
      expect(screen.queryByLabelText("Fork name for backend")).not.toBeInTheDocument();

      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Delete" }));
      expect(screen.getByText("Delete backend?")).toBeInTheDocument();
      await userEvent.click(document.body);
      expect(screen.queryByText("Delete backend?")).not.toBeInTheDocument();
    });

    it("has no Rename item in the more menu", async () => {
      render(<ResumePage />);
      expect(within(await more("backend")).queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    });

    it("cancels a rename without a request", async () => {
      render(<ResumePage />);
      await userEvent.click(await screen.findByRole("button", { name: "backend", description: "Rename" }));
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByLabelText("New tag for backend")).not.toBeInTheDocument();
      expect(calls("PATCH /api/resumes/backend")).toHaveLength(0);
    });

    it("asks for a confirmation in the row before it deletes", async () => {
      let deleted = false;
      routes["GET /api/resumes"] = () =>
        json(200, { resumes: deleted ? [meta("notes")] : [meta("backend"), meta("notes")] });
      routes["DELETE /api/resumes/backend"] = () => {
        deleted = true;
        return json(200, { ok: true });
      };
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Delete" }));
      expect(calls("DELETE /api/resumes/backend")).toHaveLength(0);
      expect(screen.getByText(/delete backend\?/i)).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      await waitFor(() => expect(screen.queryByRole("row", { name: "backend" })).not.toBeInTheDocument());
    });

    it("keeps the resume when the user cancels the delete", async () => {
      render(<ResumePage />);
      await userEvent.click(within(await more("backend")).getByRole("menuitem", { name: "Delete" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(calls("DELETE /api/resumes/backend")).toHaveLength(0);
      expect(await row("backend")).toBeInTheDocument();
    });
  });


  describe("Resume graph selection", () => {
    it("selects a resume when the user clicks its row", async () => {
      render(<ResumePage />);
      await row("backend");
      const notes = await row("notes");
      await userEvent.click(notes);
      expect(notes).toHaveAttribute("aria-current", "true");
      expect(await screen.findByLabelText("Resume preview")).toHaveTextContent("Notes text");
    });

    it("selects a resume from the keyboard", async () => {
      render(<ResumePage />);
      await row("backend");
      const notes = await row("notes");
      notes.focus();
      await userEvent.keyboard("{Enter}");
      expect(notes).toHaveAttribute("aria-current", "true");
    });
  });


  describe("Resume page editing", () => {
    const edit = async (tag: string) => {
      await select(tag);
      await userEvent.click(within(detail()).getByRole("button", { name: "Edit" }));
      await screen.findByRole("textbox", { name: "Resume text editor" });
    };

    it("opens the editor from the Edit button", async () => {
      render(<ResumePage />);
      await edit("notes");
      expect(screen.getByRole("textbox", { name: "Resume text editor" })).toHaveValue("Notes text");
    });

    it("hides the graph in edit mode and returns with Back", async () => {
      render(<ResumePage />);
      await edit("notes");

      expect(screen.queryByRole("group", { name: "Resume forks" })).not.toBeInTheDocument();
      expect(within(detail()).getByRole("heading", { name: "notes" })).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: "Resume text editor" })).not.toBeInTheDocument();
      expect(await row("backend")).toBeInTheDocument();
    });

    it("asks before Back drops unsaved changes", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(<ResumePage />);
      await edit("notes");
      await userEvent.type(screen.getByRole("textbox", { name: "Resume text editor" }), " more");
      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("textbox", { name: "Resume text editor" })).toBeInTheDocument();
      confirm.mockReturnValue(true);
      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(screen.queryByRole("textbox", { name: "Resume text editor" })).not.toBeInTheDocument();
      confirm.mockRestore();
    });

    it("does not repeat the edited state under the title", async () => {
      routes["GET /api/resumes"] = () => json(200, { resumes: [meta("notes", { ext: "md", edited: true, version: 2 })] });
      render(<ResumePage />);
      await row("notes");
      await waitFor(() => expect(detail()).toHaveTextContent("notes"));
      expect(detail()).not.toHaveTextContent(/· edited/);
    });
  });
});

describe("resume-edit-bar", () => {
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

  let saveResponse = 200;


  beforeEach(() => {
    vi.clearAllMocks();
    saveResponse = 200;
    localStorage.clear();
    routes = {
      "GET /api/resumes": () => json(200, { resumes: [meta("backend", { textHash: "h1" }), snapshot("backend", 1)] }),
      "GET /api/resumes/trash": () => json(200, { entries: [] }),
      "GET /api/resumes/backend": () => json(200, { meta: meta("backend"), text: "Backend text" }),
      "GET /api/profiles": () => json(200, { active: "alice" }),
      "GET /api/profile-settings?profile=alice": () => json(200, { autosave: false }),
      "PUT /api/resumes/backend": () => json(saveResponse, saveResponse < 400 ? { version: 2 } : { error: "disk full" }),
    };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const handler = routes[`${init?.method ?? "GET"} ${url}`];
      if (!handler) throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
      return handler(init);
    });
    vi.stubGlobal("fetch", fetchMock);
  });


  afterEach(() => {
    window.history.replaceState(null, "", "/resume");
    vi.unstubAllGlobals();
  });


  const head = () => document.querySelector(".resume-detail-head") as HTMLElement;


  async function selectResume(tag = "backend") {
    const graph = await screen.findByRole("group", { name: "Resume forks" });
    await userEvent.click(within(graph).getByRole("button", { name: tag }));
  }


  async function openEditor() {
    render(<ResumePage />);
    await selectResume();
    const view = within(head()).queryByRole("button", { name: "View" });
    if (view) await userEvent.click(view);
    await userEvent.click(await within(head()).findByRole("button", { name: "Edit" }));
    const start = screen.queryByRole("button", { name: /^Start version/ });
    if (start) await userEvent.click(start);
    await screen.findByRole("textbox", { name: "Resume text editor" });
  }


  const draftList = () =>
    json(200, { resumes: [meta("backend", { textHash: "h9" }), snapshot("backend", 1)] });


  describe("Resume edit bar", () => {
    it("shows View for a locked live resume", async () => {
      render(<ResumePage />);
      await selectResume();
      expect(within(head()).getByRole("button", { name: "View" })).toHaveClass("btn-primary");
      expect(within(head()).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    });

    it("shows the read-only text and sheet at full width with Export as the only editor control", async () => {
      render(<ResumePage />);
      await selectResume();
      await userEvent.click(within(head()).getByRole("button", { name: "View" }));
      const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
      expect(editor).toHaveAttribute("readonly");
      expect(editor.closest(".page-content")).toHaveClass("page-content--full");
      expect(within(screen.getByRole("article", { name: "Resume preview" })).getByText("Backend text")).toBeInTheDocument();
      expect(within(head()).getByRole("button", { name: "Export" })).toBeInTheDocument();
      expect(within(head()).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      expect(within(head()).queryByRole("checkbox", { name: "Autosave" })).not.toBeInTheDocument();
      expect(within(head()).queryByRole("status")).not.toBeInTheDocument();
      expect(head().querySelector(".resume-version")).toHaveTextContent("v1");
    });

    it("holds the save controls in the same bar as the title", async () => {
      await openEditor();
      const bar = head();
      expect(within(bar).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
      expect(within(bar).queryByRole("checkbox", { name: "Autosave" })).not.toBeInTheDocument();
      expect(bar.querySelector(".resume-save-status")).toHaveTextContent("Saved");
      await userEvent.click(within(bar).getByRole("button", { name: "More actions" }));
      expect(await screen.findByRole("menuitem", { name: "Save (Ctrl+S)" })).toBeDisabled();
      expect(within(bar).getByRole("button", { name: "Back" })).toBeInTheDocument();
    });

    it("shows one underlined version beside the title and no other version control", async () => {
      await openEditor();
      const title = within(head()).getByRole("heading", { name: "backend" });
      const version = head().querySelector(".resume-version") as HTMLElement;
      expect(version).toHaveTextContent("v2");
      expect(title.parentElement).toBe(version.parentElement);
      expect(within(head()).queryByRole("combobox", { name: "Version" })).not.toBeInTheDocument();
      expect(within(head()).queryByRole("button", { name: /^(Lock|Unlock)$/ })).not.toBeInTheDocument();
      expect(head()).not.toHaveTextContent("editing starts");
    });

    it("shows the status beside the version", async () => {
      await openEditor();
      expect(head().querySelector(".resume-save-status")).toHaveTextContent("Saved");
      expect(head().querySelector(".resume-save-status")?.parentElement).toBe(head().querySelector(".resume-version")?.parentElement);
    });

    it("enables menu save for unsaved text and returns to Saved", async () => {
      await openEditor();
      const editor = screen.getByRole("textbox", { name: "Resume text editor" });
      await userEvent.type(editor, " updated");
      expect(head().querySelector(".resume-save-status")).toHaveTextContent("Unsaved");
      await userEvent.click(within(head()).getByRole("button", { name: "More actions" }));
      const save = await screen.findByRole("menuitem", { name: "Save (Ctrl+S)" });
      expect(save).toBeEnabled();
      await userEvent.click(save);
      await waitFor(() => expect(head().querySelector(".resume-save-status")).toHaveTextContent("Saved"));
    });

    it("shows Save failed after a failed manual save", async () => {
      saveResponse = 500;
      await openEditor();
      await userEvent.type(screen.getByRole("textbox", { name: "Resume text editor" }), " update");
      await userEvent.click(within(head()).getByRole("button", { name: "More actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Save (Ctrl+S)" }));
      expect(await within(head()).findByRole("status")).toHaveTextContent("Save failed");
    });

    it("asks before editing locked text from View and starts the next version on confirm", async () => {
      render(<ResumePage />);
      await selectResume();
      await userEvent.click(within(head()).getByRole("button", { name: "View" }));
      const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
      await userEvent.click(await within(head()).findByRole("button", { name: "Edit" }));
      const dialog = await screen.findByRole("dialog", { name: "Start version 2" });
      expect(editor).toHaveAttribute("readonly");
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(editor).toHaveAttribute("readonly");
      await userEvent.click(within(head()).getByRole("button", { name: "Edit" }));
      await userEvent.click(await screen.findByRole("button", { name: "Start version 2" }));
      expect(await screen.findByRole("textbox", { name: "Resume text editor" })).not.toHaveAttribute("readonly");
    });

    it("opens the editor at once when the text is not locked", async () => {
      routes["GET /api/resumes"] = draftList;
      render(<ResumePage />);
      await selectResume();
      expect(within(head()).queryByRole("button", { name: "View" })).not.toBeInTheDocument();
      await userEvent.click(await within(head()).findByRole("button", { name: "Edit" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(await screen.findByRole("textbox", { name: "Resume text editor" })).toBeInTheDocument();
      expect(head().querySelector(".resume-version")).toHaveTextContent("v1");
    });

    it("keeps Lock and Unlock in the menu while editing", async () => {
      await openEditor();
      await userEvent.click(within(head()).getByRole("button", { name: "More actions" }));
      expect(await screen.findByRole("menuitem", { name: "Unlock" })).toBeInTheDocument();
    });

    it("moves the update actions into the menu and flags the menu", async () => {
      routes["GET /api/resumes"] = () =>
        json(200, {
          resumes: [
            meta("backend", { textHash: "h2" }),
            snapshot("backend", 1),
            meta("fork", { parent: "backend-v1", textHash: "f1" }),
          ],
        });
      routes["GET /api/resumes/backend"] = () => json(200, { meta: meta("backend", { textHash: "h2" }), text: "Backend text" });
      await openEditor();
      expect(within(head()).queryByRole("button", { name: /^Update forks/ })).not.toBeInTheDocument();
      const menuButton = within(head()).getByRole("button", { name: "More actions" });
      expect(menuButton).toHaveAttribute("data-badge", "true");
      await userEvent.click(menuButton);
      expect(await screen.findByRole("menuitem", { name: "Update forks (1)" })).toBeInTheDocument();
    });

    it("styles the version as underlined text and the bar as tight", () => {
      expect(rule(allCss, ".resume-version")["text-decoration"]).toBe("underline");
      expect(rule(allCss, ".page-content--editing")["padding-block"]).toBe("8px");
      expect(rule(allCss, ".page-content--editing")["padding-inline"]).toBe("16px");
    });
  });
});
