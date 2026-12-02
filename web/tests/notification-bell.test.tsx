import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NotificationBell } from "@/shared/ui/notification-bell";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const cards = [
  { id: "live-scrape", kind: "live-scrape", sources: ["linkedin"], newJobs: 3, percent: 25 },
  { id: "live-backfill", kind: "live-backfill", left: 2, waitSeconds: 60, percent: 67 },
  { id: "done", kind: "scrape-finished", status: "done" },
  { id: "error", kind: "scrape-finished", status: "error", reason: "All sources failed" },
  { id: "filled", kind: "descriptions-filled", count: 2 },
];

let current: typeof cards;
const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
  if (options?.method === "DELETE") {
    const id = new URL(url, "http://localhost").searchParams.get("id");
    current = current.filter((card) => id ? card.id !== id : card.kind.startsWith("live-"));
    return new Response(null, { status: 204 });
  }
  return Response.json(current);
});

beforeEach(() => {
  current = [...cards];
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openBell() {
  render(<NotificationBell profile="alice" />);
  const bell = screen.getByRole("button", { name: /Notifications/ });
  fireEvent.click(bell);
  await screen.findByText("Descriptions filled: 2");
  return bell;
}

it("counts and labels all cards", async () => {
  const bell = await openBell();
  expect(within(bell).getByText("5")).toBeInTheDocument();
  for (const label of ["linkedin", "New jobs: 3", "Jobs left: 2", "Next wait: 60 s", "Scrape done", "All sources failed"]) {
    expect(screen.getByText(label)).toBeInTheDocument();
  }
});

it("deletes a finished card and opens Scrape", async () => {
  const bell = await openBell();
  fireEvent.click(screen.getByRole("button", { name: "Scrape done" }));
  await waitFor(() => expect(push).toHaveBeenCalledWith("/scrape"));
  expect(fetchMock).toHaveBeenCalledWith("/api/notifications?profile=alice&id=done", { method: "DELETE" });
  expect(within(bell).getByText("4")).toBeInTheDocument();
});

it("clears finished cards and keeps live cards", async () => {
  const bell = await openBell();
  expect(screen.getByRole("button", { name: "Clear" })).toHaveClass("btn-secondary");
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  await waitFor(() => expect(within(bell).getByText("2")).toBeInTheDocument());
  expect(screen.getByText("linkedin")).toBeInTheDocument();
  expect(screen.queryByText("Scrape done")).toBeNull();
});

it("opens Scrape from a live card without deleting it", async () => {
  await openBell();
  fireEvent.click(screen.getByRole("button", { name: /Jobs left: 2/ }));
  expect(push).toHaveBeenCalledWith("/scrape");
  expect(fetchMock.mock.calls.every(([, options]) => options?.method !== "DELETE")).toBe(true);
});

it("shows no badge when empty and closes on Escape or outside click", async () => {
  current = [];
  render(<NotificationBell profile="alice" />);
  const bell = screen.getByRole("button", { name: "Notifications" });
  fireEvent.click(bell);
  expect(await screen.findByText("No notifications")).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Notifications" })).toHaveFocus();
  expect(bell.textContent).toBe("");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByText("No notifications")).toBeNull();
  expect(bell).toHaveFocus();
  fireEvent.click(bell);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByText("No notifications")).toBeNull();
});

it("shows the live progress bars and percentages", async () => {
  await openBell();
  expect(screen.getByRole("progressbar", { name: "Scrape progress" })).toHaveAttribute("aria-valuenow", "25");
  expect(screen.getByRole("progressbar", { name: "Description fill progress" })).toHaveAttribute("aria-valuenow", "67");
  expect(screen.getByText("25%")).toBeVisible();
  expect(screen.getByText("67%")).toBeVisible();
});
