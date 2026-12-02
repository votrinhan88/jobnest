import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { allCss } from "./css";
import { Nav } from "@/shared/ui/nav";

vi.mock("next/navigation", () => ({ usePathname: () => "/scrape", useRouter: () => ({ push: vi.fn() }) }));

describe("mobile navigation layout", () => {
  it("keeps the wordmark available while visually hiding it on narrow screens", () => {
    const { container } = render(<Nav activeProfile="a-long-profile-name" />);
    expect(container.querySelector(".topbar-wordmark")).toHaveTextContent("JobNest");
    expect(allCss).toMatch(/@media \(max-width: 480px\)[\s\S]*?\.topbar-wordmark \{[^}]*clip-path: inset\(50%\);/);
  });

  it("allows the top bar and profile chip to shrink without shrinking controls", () => {
    expect(allCss).toMatch(/\.topbar-logo \{[^}]*min-width: 0;[^}]*flex-shrink: 1;/);
    expect(allCss).toMatch(/\.profile-chip \{[^}]*min-width: 0;[^}]*flex-shrink: 1;/);
    expect(allCss).toMatch(/@media \(max-width: 768px\)[\s\S]*?\.theme-toggle \{[^}]*width: 44px;[^}]*height: 44px;/);
  });
});
