import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ResumeEditor } from "@/features/resumes/ui/resume-editor";

let puts: string[];
let saveStatus: number;
let autosaveSetting: boolean;
let statuses: string[];

beforeEach(() => {
  puts = [];
  saveStatus = 200;
  autosaveSetting = true;
  statuses = [];
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/resume-convert") return { ok: true, status: 200, json: async () => ({ available: false }) };
      if (url === "/api/profiles") return { ok: true, status: 200, json: async () => ({ active: "alice" }) };
      if (url === "/api/profile-settings?profile=alice") return { ok: true, status: 200, json: async () => ({ autosave: autosaveSetting }) };
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)).text);
        return { ok: saveStatus === 200, status: saveStatus, json: async () => ({ version: 2, error: "disk full" }) };
      }
      return { ok: true, status: 200, json: async () => ({ meta: {}, text: "start" }) };
    })
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup(locked = false) {
  render(<ResumeEditor tag="ai" locked={locked} onSaved={() => {}} onStatus={(status) => statuses.push(status)} />);
  const editor = await screen.findByRole("textbox", { name: "Resume text editor" });
  vi.useFakeTimers();
  return editor;
}

const type = (editor: HTMLElement, value: string) => fireEvent.change(editor, { target: { value } });
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe("Autosave", () => {
  it("waits for the profile setting before scheduling a save", async () => {
    let resolveSetting!: (value: unknown) => void;
    const setting = new Promise((resolve) => { resolveSetting = resolve; });
    const impl = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      String(input).startsWith("/api/profile-settings") ? setting as Promise<Response> : impl(input, init)
    );
    const editor = await setup();
    type(editor, "draft");
    await wait(6000);
    expect(puts).toEqual([]);
    await act(async () => resolveSetting({ ok: true, json: async () => ({ autosave: false }) }));
    await wait(6000);
    expect(puts).toEqual([]);
  });

  it("reads the active profile autosave setting", async () => {
    autosaveSetting = false;
    const editor = await setup();
    type(editor, "a");
    expect(statuses.at(-1)).toBe("Unsaved");
    await wait(30000);
    expect(puts).toEqual([]);
    expect(fetch).toHaveBeenCalledWith("/api/profile-settings?profile=alice", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("saves once, 5 seconds after the last keystroke", async () => {
    autosaveSetting = true;
    const editor = await setup();
    type(editor, "a");
    await wait(3000);
    type(editor, "ab");
    await wait(4900);
    expect(puts).toEqual([]);
    await wait(200);
    expect(puts).toEqual(["ab"]);
    expect(statuses.at(-1)).toBe("Autosaved");
    await wait(30000);
    expect(puts).toEqual(["ab"]);
  });

  it("does not retry after an error until the text changes again", async () => {
    autosaveSetting = true;
    saveStatus = 500;
    const editor = await setup();
    type(editor, "a");
    await wait(5100);
    expect(statuses.at(-1)).toBe("Save failed");
    await wait(30000);
    expect(puts).toEqual(["a"]);
    type(editor, "ab");
    await wait(5100);
    expect(puts).toEqual(["a", "ab"]);
  });

  it("stays off while the text is locked", async () => {
    autosaveSetting = true;
    const editor = await setup(true);
    type(editor, "a");
    await wait(30000);
    expect(puts).toEqual([]);
    expect(screen.queryByRole("checkbox", { name: "Autosave" })).not.toBeInTheDocument();
  });
});
