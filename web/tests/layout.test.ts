import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

const SHARED_LIB = [
  "date-format", "facets", "jobs-schema", "jobs-view", "lifecycle", "pagination", "regions",
  "status", "posting-signals", "tag", "undo",
  "resumes/delete-plan", "resumes/merge", "resumes/pdf-structure", "resumes/preview", "resumes/snapshots",
];

const FEATURE_LIB: Record<string, string[]> = {
  applications: ["gantt", "kanban"],
  statistics: ["sankey", "sankey-layout", "statistics"],
  scrape: ["board-discovery", "schedule-presets"],
  profile: ["profile-request"],
  resumes: ["resumes/graph", "resumes/template"],
};

const SHARED_UI = [
  "disclosure.tsx", "floating-layer.tsx", "job-dialog.tsx", "job-row-actions.tsx", "nav.tsx",
  "notification-bell.tsx", "pagination.tsx", "status-icon.tsx", "status-menu.tsx", "theme-toggle.tsx",
  "toast.tsx", "toggle-pill.tsx", "tooltip.tsx", "use-change-status.ts", "use-dialog-focus.ts", "use-dismiss.ts",
];

const FEATURE_UI: Record<string, string[]> = {
  jobs: ["jobs-table.tsx"],
  statistics: ["sankey-chart.tsx"],
};

const movedUi = [
  ...SHARED_UI.map((name) => [`components/${name}`, `shared/ui/${name}`]),
  ...Object.entries(FEATURE_UI).flatMap(([feature, names]) =>
    names.map((name) => [`components/${name}`, `features/${feature}/ui/${name}`]),
  ),
];

const movedApp: string[][] = [
  ...["gantt-view.tsx", "kanban-view.tsx", "table-view.tsx"].map((n) => [`app/applications/_components/${n}`, `features/applications/ui/${n}`]),
  ["app/applications/_components/types.ts", "shared/lib/applications-types.ts"],
  ...["add-job-form.tsx", "fit-report.tsx"].map((n) => [`app/jobs/_components/${n}`, `features/jobs/ui/${n}`]),
  ...["filter-panel.tsx", "jobs-toolbar.tsx", "use-job-filters.ts", "resume-fit.tsx"].map((n) => [`app/jobs/_components/${n}`, `shared/ui/${n}`]),
  ...["resume-sheet.tsx", "resume-viewer.tsx"].map((n) => [`app/resume/_components/${n}`, `shared/ui/${n}`]),
  ...[
    "outdated-dot.tsx", "resume-detail-head.tsx", "resume-editor.tsx", "resume-graph.tsx",
    "resume-new.tsx", "use-resume-detail-actions.ts",
  ].map((n) => [`app/resume/_components/${n}`, `features/resumes/ui/${n}`]),
  ["app/resume/_components/resume-trash.tsx", "shared/ui/document-trash.tsx"],
  ["app/resume/merge/_components/merge-resolver.tsx", "features/resumes/ui/merge-resolver.tsx"],
  ...[
    "icons.tsx", "jobspy-update-notice.tsx", "lines-input.tsx", "run-history.tsx", "run-output.tsx",
    "schedule-select.tsx", "source-runs-table.tsx", "suggested-boards.tsx", "use-scrape-config.ts", "use-scrape-run.ts",
  ].map((n) => [`app/scrape/_components/${n}`, `features/scrape/ui/${n}`]),
  ["app/scrape/_components/scrape-options.ts", "features/scrape/lib/scrape-options.ts"],
];

const SERVER_LIB = [
  "backfill", "config", "csv", "dismissed-boards", "file-ops", "hash", "manual-job",
  "normalize-job", "notifications", "profile-settings", "profile", "scheduler",
  "scrape-run", "scrape-runner", "scrape-status", "status-log", "submitted", "jobspy-version",
  "resumes/extract", "resumes/library", "resumes/meta-store", "resumes/mutation-lock",
  "resumes/snapshot-name", "resumes/trash",
];

const movedServer: string[][] = [
  ...SERVER_LIB.map((name) => [`lib/${name}.ts`, `server/${name}.ts`]),
  ["lib/theme.ts", "shared/lib/theme.ts"],
];

const moved = [
  ...SHARED_LIB.map((name) => [`lib/${name}.ts`, `shared/lib/${name}.ts`]),
  ["lib/matching.ts", "shared/lib/resumes/matching.ts"],
  ...Object.entries(FEATURE_LIB).flatMap(([feature, names]) =>
    names.map((name) => [`lib/${name}.ts`, `features/${feature}/lib/${path.basename(name)}.ts`]),
  ),
  ...movedUi,
  ...movedApp,
  ...movedServer,
];

describe("module layout", () => {
  it.each(["dev", "start"])("binds %s to loopback", (script) => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(scripts[script]).toContain("--hostname 127.0.0.1");
  });

  it.each(moved)("%s lives at %s", (oldPath, newPath) => {
    expect(fs.existsSync(path.join(root, newPath))).toBe(true);
    expect(fs.existsSync(path.join(root, oldPath))).toBe(false);
  });

  it("leaves no stale imports of moved lib modules", () => {
    const stale = moved.map(([oldPath]) => `@/${oldPath.replace(/\.tsx?$/, "")}"`);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (["node_modules", ".next"].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && entry.name !== "layout.test.ts") {
          const text = fs.readFileSync(full, "utf8");
          for (const needle of stale) if (text.includes(needle)) hits.push(`${path.relative(root, full)} -> ${needle}`);
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });

  it("marks every server module as server-only", () => {
    const missing: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.ts$/.test(entry.name) && !fs.readFileSync(full, "utf8").startsWith('import "server-only";'))
          missing.push(path.relative(root, full));
      }
    };
    walk(path.join(root, "server"));
    expect(missing).toEqual([]);
  });

  it("leaves nothing but a stub behind in lib", () => {
    const left = fs.existsSync(path.join(root, "lib")) ? fs.readdirSync(path.join(root, "lib"), { recursive: true }) : [];
    expect(left.filter((name) => /\.tsx?$/.test(String(name)))).toEqual([]);
  });
});
