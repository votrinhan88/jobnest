import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState, type ComponentProps } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { ResumeEditor } from "@/features/resumes/ui/resume-editor";
import { setupUserEvent, userEvent } from "@/tests/user-event";

function renderEditor(props: Partial<ComponentProps<typeof ResumeEditor>> = {}) {
  function Harness() {
    const [status, setStatus] = useState("Saved");
    return <><ResumeEditor {...{ tag: "ai", onSaved: () => {}, ...props }} onStatus={setStatus} /><span role="status">{status}</span></>;
  }
  return render(<Harness />);
}

let calls: { url: string; method: string; body?: unknown }[];
let saveStatus: number;

beforeEach(() => {
  calls = [];
  saveStatus = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      if (url === "/api/profiles") return { ok: true, json: async () => ({ active: "alice" }) };
      if (url === "/api/profile-settings?profile=alice") return { ok: true, json: async () => ({ autosave: false }) };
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
  it("leaves no status row above the panes when the editor has no alert", async () => {
    const { container } = renderEditor();
    await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(container.querySelector(".resume-editor [aria-live]")).toBeNull();
  });

  describe("external changes", () => {
    let remote: string;
    let visible: boolean;
    let checks: number;

    beforeEach(() => {
      vi.useFakeTimers();
      remote = "# Initial";
      visible = true;
      checks = 0;
      vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible ? "visible" : "hidden");
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (input !== "/api/resumes/ai" || init?.method === "PUT") return fallback(input, init);
        checks += 1;
        const etag = JSON.stringify(remote);
        if (new Headers(init?.headers).get("If-None-Match") === etag) return new Response(null, { status: 304 });
        return Response.json({ meta: {}, text: remote }, { headers: { ETag: etag } });
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    async function open() {
      const view = renderEditor();
      await act(async () => {});
      return { ...view, editor: screen.getByRole("textbox", { name: "Resume text editor" }) };
    }

    it("applies a remote edit while clean", async () => {
      const { editor } = await open();
      remote = "# Remote";
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(editor).toHaveValue(remote);
    });

    it("preserves local edits until Reload is clicked", async () => {
      const { editor } = await open();
      fireEvent.change(editor, { target: { value: "# Local" } });
      remote = "# Remote";
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      expect(editor).toHaveValue("# Local");
      expect(screen.getByText("Changed elsewhere")).toBeInTheDocument();
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reload" })); });
      expect(editor).toHaveValue(remote);
    });

    it("pauses while hidden and checks on visibility", async () => {
      const { editor } = await open();
      visible = false;
      fireEvent(document, new Event("visibilitychange"));
      remote = "# Remote";
      await act(() => vi.advanceTimersByTimeAsync(12000));
      expect(checks).toBe(1);
      visible = true;
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(editor).toHaveValue(remote);
    });

    it("keeps the autosave status when polling observes that save", async () => {
      const fallback = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        if (String(input).startsWith("/api/profile-settings")) return Response.json({ autosave: true });
        if (init?.method === "PUT") remote = (JSON.parse(String(init.body)) as { text: string }).text;
        return fallback(input, init);
      });
      const { editor } = await open();
      fireEvent.change(editor, { target: { value: "# Local save" } });
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByRole("status")).toHaveTextContent("Autosaved");
      await act(() => vi.advanceTimersByTimeAsync(4000));
      expect(screen.getByRole("status")).toHaveTextContent("Autosaved");
    });

    it("stops checking on unmount", async () => {
      const { unmount } = await open();
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(checks).toBe(2);
      unmount();
      window.dispatchEvent(new Event("focus"));
      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(checks).toBe(2);
    });
  });
  it("opens a resume without checking for a model provider", async () => {
    renderEditor();
    await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(calls.map(({ url }) => url)).not.toContain("/api/resume-convert");
  });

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
    const user = setupUserEvent();
    renderEditor();
    const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
    expect(screen.getByRole("status")).toHaveTextContent("Saved");

    await user.type(editor, "\n- Built B");
    expect(screen.getByText("Built B")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved");
  });

  it("saves the text with PUT and reports the new version", async () => {
    const user = setupUserEvent();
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
    const user = setupUserEvent();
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
    const user = setupUserEvent();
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
    const user = setupUserEvent();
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

});
