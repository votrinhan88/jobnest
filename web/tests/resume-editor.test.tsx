import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ResumeEditor } from "@/features/resumes/ui/resume-editor";

function renderEditor(props: Partial<ComponentProps<typeof ResumeEditor>> = {}) {
  function Harness() {
    const [status, setStatus] = useState("Saved");
    return <><ResumeEditor {...{ tag: "ai", onSaved: () => {}, ...props }} onStatus={setStatus} /><span role="status">{status}</span></>;
  }
  return render(<Harness />);
}

let calls: { url: string; method: string; body?: unknown }[];
let saveStatus: number;
let modelAvailable: boolean;
let convertReply: { status: number; body: unknown };

beforeEach(() => {
  calls = [];
  saveStatus = 200;
  modelAvailable = true;
  convertReply = { status: 200, body: { text: "# Jane Doe\n\n## Skills\n\n- Built A" } };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      if (url === "/api/profiles") return { ok: true, json: async () => ({ active: "alice" }) };
      if (url === "/api/profile-settings?profile=alice") return { ok: true, json: async () => ({ autosave: false }) };
      if (url === "/api/resume-convert") {
        if (method === "GET") return { ok: true, status: 200, json: async () => ({ available: modelAvailable }) };
        return { ok: convertReply.status === 200, status: convertReply.status, json: async () => convertReply.body };
      }
      if (method === "PUT") {
        return { ok: saveStatus === 200, status: saveStatus, json: async () => ({ version: 2, error: "disk full" }) };
      }
      return { ok: true, status: 200, json: async () => ({ meta: {}, text: "# Jane\n\n- Built A" }) };
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ResumeEditor", () => {
  it("reserves the editor panes while loading and retries a failed open", async () => {
    const impl = vi.mocked(fetch).getMockImplementation()!;
    let failedOpen = false;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (input === "/api/resumes/ai" && !failedOpen) {
        failedOpen = true;
        return Promise.resolve(new Response(null, { status: 500 }));
      }
      return impl(input, init);
    });
    renderEditor();
    const loading = screen.getByText("Loading…");
    const panes = loading.closest(".resume-editor-panes");
    expect(panes).not.toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect((await screen.findByRole("textbox", { name: "Resume text editor" })).closest(".resume-editor-panes")).toBe(panes);
  });

  it("loads the text into an editor and a preview", async () => {
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(editor).toHaveValue("# Jane\n\n- Built A");
    expect(screen.getByRole("heading", { level: 1, name: "Jane" })).toBeInTheDocument();
    expect(screen.getByText("Built A")).toBeInTheDocument();
  });

  it("updates the preview while typing and shows unsaved changes", async () => {
    const user = userEvent.setup();
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(screen.getByRole("status")).toHaveTextContent("Saved");

    await user.type(editor, "\n- Built B");
    expect(screen.getByText("Built B")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved");
  });

  it("saves the text with PUT and reports the new version", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderEditor({ onSaved });
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    await user.type(editor, "!");
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
    expect(calls).toContainEqual({ url: "/api/resumes/ai", method: "PUT", body: { text: "# Jane\n\n- Built A!" } });
    expect(onSaved).toHaveBeenCalledWith(2);
  });

  it("saves on Ctrl+S and blocks the browser save dialog", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderEditor({ onSaved });
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    await user.type(editor, "!");

    const allowed = fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    expect(allowed).toBe(false);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved"));
    expect(calls).toContainEqual({ url: "/api/resumes/ai", method: "PUT", body: { text: "# Jane\n\n- Built A!" } });
    expect(onSaved).toHaveBeenCalledWith(2);
  });

  it("saves on Cmd+S", async () => {
    const user = userEvent.setup();
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    await user.type(editor, "!");

    fireEvent.keyDown(editor, { key: "s", metaKey: true });

    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
  });

  it("blocks the browser save dialog but sends nothing when there are no changes", async () => {
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });

    const allowed = fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    expect(allowed).toBe(false);
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("leaves other Ctrl shortcuts alone", async () => {
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });

    expect(fireEvent.keyDown(editor, { key: "p", ctrlKey: true })).toBe(true);
  });

  it("shows a save error and keeps the text", async () => {
    saveStatus = 500;
    const user = userEvent.setup();
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    await user.type(editor, "!");
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(editor).toHaveValue("# Jane\n\n- Built A!");
  });

  it("does not offer a second fork control beside the drop-down", async () => {
      renderEditor();
    await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(screen.queryByLabelText("New tag")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fork" })).not.toBeInTheDocument();
  });

  it("offers a print button for the preview", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    const user = userEvent.setup();
    renderEditor();
    await screen.findByRole("textbox", { name: "Resume text editor" });
    await user.click(screen.getByRole("button", { name: "Export" }));
    expect(print).toHaveBeenCalled();
  });

  describe("convert with a model", () => {
    const open = () => renderEditor();

    it("reserves a hidden slot while checking and removes it when unavailable", async () => {
      const impl = vi.mocked(fetch).getMockImplementation()!;
      let resolveCheck!: (res: unknown) => void;
      vi.mocked(fetch).mockImplementation((input, init) => {
        if (input === "/api/resume-convert" && (init?.method ?? "GET") === "GET") {
          return new Promise<unknown>((resolve) => {
            resolveCheck = resolve;
          }) as Promise<Response>;
        }
        return impl(input, init);
      });

      open();
      await screen.findByRole("textbox", { name: "Resume text editor" });
      const reserved = document.querySelector('button[data-reserved="true"]');
      expect(reserved).not.toBeNull();
      expect(reserved).toHaveTextContent("Convert with model");
      expect(reserved).toHaveAttribute("aria-hidden", "true");
      expect(reserved).toBeDisabled();

      resolveCheck({ ok: true, status: 200, json: async () => ({ available: false }) });
      await waitFor(() => {
        expect(document.querySelector('button[data-reserved="true"]')).toBeNull();
        expect(document.querySelector('button[data-reserved]')).toBeNull();
        expect(screen.queryByText("Convert with model")).not.toBeInTheDocument();
      });
    });

    it("removes the reserved slot when the model check fails", async () => {
      const impl = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation((input, init) => {
        if (input === "/api/resume-convert" && (init?.method ?? "GET") === "GET") {
          return Promise.reject(new Error("network down"));
        }
        return impl(input, init);
      });

      open();
      await screen.findByRole("textbox", { name: "Resume text editor" });
      await waitFor(() => {
        expect(document.querySelector('button[data-reserved]')).toBeNull();
        expect(screen.queryByText("Convert with model")).not.toBeInTheDocument();
      });
    });

    it("enables the convert button in place when the check resolves available", async () => {
      const impl = vi.mocked(fetch).getMockImplementation()!;
      let resolveCheck!: (res: unknown) => void;
      vi.mocked(fetch).mockImplementation((input, init) => {
        if (input === "/api/resume-convert" && (init?.method ?? "GET") === "GET") {
          return new Promise<unknown>((resolve) => {
            resolveCheck = resolve;
          }) as Promise<Response>;
        }
        return impl(input, init);
      });

      open();
      await screen.findByRole("textbox", { name: "Resume text editor" });
      const reserved = document.querySelector('button[data-reserved="true"]');
      expect(reserved).not.toBeNull();

      resolveCheck({ ok: true, status: 200, json: async () => ({ available: true }) });
      const button = await screen.findByRole("button", { name: "Convert with model" });
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("data-reserved", "false");
    });

    it("hides the button and removes its DOM slot when no model is set up", async () => {
      modelAvailable = false;
      open();
      await screen.findByRole("textbox", { name: "Resume text editor" });
      await waitFor(() => {
        expect(screen.queryByText("Convert with model")).not.toBeInTheDocument();
        expect(document.querySelector('button[data-reserved]')).toBeNull();
      });
    });

    it("keeps the convert control and action row mounted through confirmation", async () => {
      const user = userEvent.setup();
      open();
      const button = await screen.findByRole("button", { name: "Convert with model" });
      const row = document.querySelector(".resume-convert-row");
      expect(row).not.toBeNull();
      await user.click(button);
      expect(button).toBeDisabled();
      expect(screen.getByRole("button", { name: "Send" }).closest(".resume-convert-row")).toBe(row);
    });

    it("shows the size and sends nothing until the user confirms", async () => {
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Convert with model" }));
      expect(screen.getByText(/17 characters/)).toBeInTheDocument();
      expect(calls.some((c) => c.url === "/api/resume-convert" && c.method === "POST")).toBe(false);

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByText(/17 characters/)).not.toBeInTheDocument();
      expect(calls.some((c) => c.url === "/api/resume-convert" && c.method === "POST")).toBe(false);
    });

    it("replaces the text with the converted text as an unsaved change", async () => {
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Convert with model" }));
      await user.click(screen.getByRole("button", { name: "Send" }));

      const editor = screen.getByRole("textbox", { name: "Resume text editor" });
      await waitFor(() => expect(editor).toHaveValue("# Jane Doe\n\n## Skills\n\n- Built A"));
      expect(screen.getByRole("status")).toHaveTextContent("Unsaved");
      expect(calls).toContainEqual({ url: "/api/resume-convert", method: "POST", body: { text: "# Jane\n\n- Built A" } });
      expect(calls.some((c) => c.method === "PUT")).toBe(false);
    });

    it("shows the error and keeps the text when the conversion fails", async () => {
      const user = userEvent.setup();
      convertReply = { status: 502, body: { error: "Overloaded" } };
      open();
      await user.click(await screen.findByRole("button", { name: "Convert with model" }));
      await user.click(screen.getByRole("button", { name: "Send" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Overloaded");
      expect(screen.getByRole("textbox", { name: "Resume text editor" })).toHaveValue("# Jane\n\n- Built A");
      expect(screen.getByRole("status")).toHaveTextContent("Saved");
    });
  });
});
