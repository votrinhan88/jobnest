import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";


vi.mock("next/navigation", () => ({ usePathname: () => "/jobs", useRouter: () => ({ push: vi.fn() }) }));

import { Nav } from "@/shared/ui/nav";
import { userEvent } from "@/tests/user-event";

afterEach(() => vi.unstubAllGlobals());

describe("Nav", () => {
  it("keeps keyboard focus in the drawer and makes the page inert while open", async () => {
    render(<div className="app-shell"><Nav activeProfile={null} /><main><button>Page action</button></main></div>);
    const menu = screen.getByRole("button", { name: "Menu" });
    await userEvent.click(menu);
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("inert");
    expect(screen.getByRole("link", { name: "Scrape" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole("link", { name: "Statistics" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(main).not.toHaveAttribute("inert");
    expect(menu).toHaveFocus();
  });

  it("puts Resume and Cover letter between Jobs and Applications and Profile last", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    render(<Nav activeProfile="alice" />);
    expect(screen.getAllByText("JobNest", { exact: true })).toHaveLength(2);
    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/scrape",
      "/jobs",
      "/resume",
      "/cover-letters",
      "/applications",
      "/archived",
      "/statistics",
      "/profile",
    ]);
    const bell = screen.getByRole("button", { name: "Notifications" });
    const theme = screen.getByRole("button", { name: "System" });
    expect(bell.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const profile = screen.getByRole("link", { name: "Profile alice" });
    expect(bell.parentElement?.nextElementSibling).toBe(theme);
    expect(theme.nextElementSibling).toBe(profile);
  });
});
