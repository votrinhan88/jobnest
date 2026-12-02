import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";


const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import ResumePage from "@/app/resume/page";
import CoverLettersPage from "@/app/cover-letters/page";
import { webSource } from "@/tests/css";
import { userEvent } from "@/tests/user-event";

const webRoot = path.resolve(__dirname, "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", "tests"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

type Scenario = "empty" | "one" | "many" | "no-match" | "trash-open";

function makeResume(tag: string, version = 1) {
  return {
    tag,
    ext: "md",
    importedAt: "2026-11-02T10:00:00.000Z",
    editedAt: "2026-11-02T10:00:00.000Z",
    version,
    textHash: `h-${tag}`,
  };
}

function makeLetter(tag: string, version = 1) {
  return {
    tag,
    format: "standard" as const,
    company: "Acme",
    roleTitle: "Engineer",
    version,
    textHash: `h-${tag}`,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-02T10:00:00.000Z",
    versions: [],
  };
}

function stubFetch(scenario: Scenario) {
  const resumes =
    scenario === "empty" || scenario === "trash-open"
      ? []
      : scenario === "one"
        ? [makeResume("alpha", 1)]
        : [makeResume("alpha", 2), makeResume("beta", 1)];
  const letters =
    scenario === "empty" || scenario === "trash-open"
      ? []
      : scenario === "one"
        ? [makeLetter("alpha", 1)]
        : [makeLetter("alpha", 2), makeLetter("beta", 1)];
  const trashEntries =
    scenario === "trash-open"
      ? [{ id: "t1", tags: ["old-doc"], deletedAt: "2026-11-02T00:00:00.000Z" }]
      : [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/resumes") return json(200, { resumes });
      if (url === "/api/resumes/trash") return json(200, { entries: trashEntries });
      if (url.startsWith("/api/resumes/") && url.endsWith("/jobs")) return json(200, { jobs: [] });
      if (url.startsWith("/api/resumes/")) {
        const tag = decodeURIComponent(url.slice("/api/resumes/".length));
        return json(200, { meta: resumes.find((r) => r.tag === tag) ?? makeResume(tag), text: `# ${tag}` });
      }
      if (url === "/api/cover-letters") return json(200, letters);
      if (url === "/api/cover-letter-trash") return json(200, { entries: trashEntries });
      if (url.startsWith("/api/cover-letters/")) {
        const tag = decodeURIComponent(url.slice("/api/cover-letters/".length));
        return json(200, { meta: letters.find((l) => l.tag === tag) ?? makeLetter(tag), text: `# ${tag}` });
      }
      return json(404, {});
    })
  );
}

function sharedStructure(root: HTMLElement) {
  const page = root.querySelector(".page-content") as HTMLElement | null;
  const header = page?.querySelector(":scope > header.page-header") as HTMLElement | null;
  const workspace = page?.querySelector(":scope > .resume-workspace") as HTMLElement | null;
  const left = workspace?.querySelector(":scope > .resume-main") as HTMLElement | null;
  const right = workspace?.querySelector(":scope > section.resume-preview") as HTMLElement | null;
  const actions = left?.querySelector(":scope > .resume-actions") as HTMLElement | null;
  const list = left?.querySelector(":scope > .document-library-list") as HTMLElement | null;
  const table = list?.querySelector(".document-table") as HTMLElement | null;
  const headCells = [...(table?.querySelectorAll('.document-table-head [role="columnheader"]') ?? [])]
    .filter((el) => el.getAttribute("data-kind") !== "graph")
    .map((el) => el.textContent?.trim() ?? "");
  const rows = [...(table?.querySelectorAll(".document-library-row") ?? [])].map((row) => ({
    classes: [...row.classList].sort(),
    cells: [...row.querySelectorAll(':scope > [role="cell"]')]
      .filter((el) => el.getAttribute("data-kind") !== "graph")
      .map((el) => ({
        classes: [...el.classList].sort(),
        kind: el.getAttribute("data-kind"),
      })),
  }));
  const inlineCreate = left?.querySelector(":scope > form.resume-card") as HTMLElement | null;
  const noMatch = left?.querySelector(":scope > p.loading-row")?.textContent ?? null;
  const trash = left?.querySelector(":scope > section.resume-trash") as HTMLElement | null;
  const trashDetails = trash?.querySelector("details.disclosure") as HTMLDetailsElement | null;
  const trashRows = trash ? [...trash.querySelectorAll("li.resume-trash-row")].length : 0;
  const detailHead = right?.querySelector(":scope > .resume-detail-head") as HTMLElement | null;
  const detailViewer = right?.querySelector(":scope > .resume-viewer") as HTMLElement | null;

  return {
    pageClasses: page ? [...page.classList].sort() : null,
    hasHeaderTitle: Boolean(header?.querySelector("h1.page-title")),
    workspaceClasses: workspace ? [...workspace.classList].sort() : null,
    leftClasses: left ? [...left.classList].sort() : null,
    rightTag: right?.tagName ?? null,
    hasTopActions: Boolean(actions),
    topActionRoles: actions
      ? [...actions.children].map((el) => `${el.tagName}:${[...el.classList].sort().join(".")}`)
      : [],
    hasInlineCreate: Boolean(inlineCreate),
    noMatch,
    hasTable: Boolean(table),
    tableMinWidth: table?.style.getPropertyValue("--document-table-min") ?? "",
    tableRowHeight: table?.style.getPropertyValue("--document-row-height") ?? "",
    headCells,
    rows,
    hasTrash: Boolean(trash),
    trashOpen: trashDetails?.open ?? false,
    trashRows,
    hasDetailHead: Boolean(detailHead),
    detailHeadClasses: detailHead ? [...detailHead.classList].sort() : null,
    hasDetailTitleLine: Boolean(detailHead?.querySelector(".resume-item-info .resume-title-line.resume-title-line--status")),
    hasDetailMenu: Boolean(detailHead?.querySelector(".resume-actions .resume-menu")),
    hasDetailViewer: Boolean(detailViewer),
  };
}

describe("document library parity enforcement", () => {
  it("routes both Resume and Cover letters through DocumentLibraryPage and shared column factories", () => {
    const resumePage = webSource("app/resume/page.tsx");
    const coverLettersPage = webSource("app/cover-letters/page.tsx");
    const resumeGraph = webSource("features/resumes/ui/resume-graph.tsx");

    expect(resumePage).toContain('from "@/shared/ui/document-library-page"');
    expect(coverLettersPage).toContain('from "@/shared/ui/document-library-page"');
    expect(resumePage).toContain("<DocumentLibraryPage");
    expect(coverLettersPage).toContain("<DocumentLibraryPage");

    const resumeSources = `${resumePage}\n${resumeGraph}`;
    const coverLetterSources = `${coverLettersPage}\n${
      fs.existsSync(path.join(webRoot, "features/cover-letters/ui/cover-letter-browse.tsx"))
        ? webSource("features/cover-letters/ui/cover-letter-browse.tsx")
        : ""
    }`;

    for (const factory of ["documentTagColumn", "documentDateColumn", "documentVersionColumn"]) {
      expect(resumeSources, `Resume must use ${factory}`).toContain(factory);
      expect(coverLetterSources, `Cover letters must use ${factory}`).toContain(factory);
    }

    const tableSource = webSource("shared/ui/document-table.tsx");
    const workspaceCss = webSource("shared/ui/document-workspace.css");
    expect(tableSource).not.toContain("document-table-open");
    expect(tableSource).not.toContain("document-table-action");
    expect(workspaceCss).not.toContain("document-table-open");
    expect(workspaceCss).not.toContain("document-table-action");
    expect(webSource("shared/ui/document-workspace.tsx")).not.toContain("wideLibrary");
    expect(workspaceCss).not.toContain("document-workspace--wide");
  });

  it("forbids inline date, tag, version, or open column definitions in feature and app files", () => {
    const files = [
      ...walk(path.join(webRoot, "features")),
      ...walk(path.join(webRoot, "app")),
    ];
    const inlineColumn = /\bid\s*:\s*["'](tag|date|imported|updated|version|open)["']/g;
    const violations = files.flatMap((file) => {
      const content = fs.readFileSync(file, "utf8");
      const matches = [...content.matchAll(inlineColumn)].map((m) => m[0]);
      return matches.map((hit) => `${path.relative(webRoot, file)}: ${hit}`);
    });
    expect(violations).toEqual([]);
  });

  describe("structural DOM parity across states", () => {
    beforeEach(() => {
      push.mockClear();
    });

    afterEach(() => {
      window.history.replaceState(null, "", "/");
      vi.unstubAllGlobals();
    });

    async function renderAndMeasure(kind: "resume" | "cover-letters", scenario: Scenario) {
      stubFetch(scenario);
      window.history.replaceState(
        null,
        "",
        scenario === "no-match" ? `/${kind}?q=zzzz-no-match` : `/${kind}`
      );
      const rendered = render(kind === "resume" ? <ResumePage /> : <CoverLettersPage />);

      if (scenario === "empty") {
        await screen.findByLabelText("Tag");
      } else if (scenario === "trash-open") {
        const trash = await screen.findByRole("region", { name: "Recently deleted" });
        await userEvent.click(within(trash).getByText("Recently deleted"));
        await screen.findByRole("button", { name: "Restore" });
      } else if (scenario === "no-match") {
        await screen.findByText("No matches.");
      } else {
        await screen.findByRole("table");
        await waitFor(() => {
          expect(rendered.container.querySelector(".resume-detail-head")).not.toBeNull();
          expect(rendered.container.querySelector(".resume-viewer")).not.toBeNull();
        });
      }

      const structure = sharedStructure(rendered.container);
      rendered.unmount();
      return structure;
    }

    it.each<Scenario>(["empty", "one", "many", "no-match", "trash-open"])(
      "renders identical shared DOM structure and classes in the %s state",
      async (scenario) => {
        const resume = await renderAndMeasure("resume", scenario);
        const coverLetters = await renderAndMeasure("cover-letters", scenario);
        expect(coverLetters).toEqual(resume);
        if (scenario === "one" || scenario === "many") {
          expect(resume.headCells).toEqual(["Tag", "Imported", "Version"]);
          expect(coverLetters.headCells).toEqual(["Tag", "Imported", "Version"]);
        }
      }
    );
  });
});
