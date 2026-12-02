import fs from "fs";
import path from "path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const requireFromWeb = createRequire(path.join(root, "package.json"));
const { preProcessFile } = requireFromWeb("typescript") as typeof import("typescript");

const SERVER_LIB = [
  "analysis", "analysis-store", "backfill", "config", "csv", "dismissed-boards", "file-ops", "hash", "manual-job",
  "normalize-job", "notifications", "profile-settings", "profile", "resume-convert", "scheduler",
  "scrape-run", "scrape-runner", "scrape-status", "status-log", "submitted", "jobspy-version",
  "resumes/extract", "resumes/library", "resumes/meta-store", "resumes/mutation-lock",
  "resumes/snapshot-name", "resumes/trash",
];

const serverPatterns = [
  ...SERVER_LIB.map((name) => new RegExp(`from "@/lib/${name}"|import\("@/lib/${name}"\)`)),
  /from "@\/server\//,
  /import\("@\/server\//,
];

const walk = (dir: string, out: string[] = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", "tests"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
};

const isClient = (text: string) => /^\s*(["'])use client\1/.test(text);

function imports(file: string): string[] {
  return preProcessFile(fs.readFileSync(file, "utf8"), true).importedFiles.map(({ fileName }) => fileName);
}

describe("server boundaries", () => {
  it("keeps server imports independent of features and app routes", () => {
    const hits = walk(path.join(root, "server")).flatMap((file) =>
      imports(file).filter((name) => /^(?:@\/|(?:\.\.\/)+)(?:features|app)(?:\/|$)/.test(name))
        .map((name) => `${path.relative(root, file)} imports ${name}`),
    );
    expect(hits).toEqual([]);
  });

  it("rejects app and feature imports in server files in ESLint", async () => {
    const { ESLint } = requireFromWeb("eslint") as typeof import("eslint");
    const eslint = new ESLint({ cwd: root });
    const [result] = await eslint.lintText('import "@/features/example";\nimport "@/app/example";', {
      filePath: "server/example.ts",
    });
    expect(result.messages.filter(({ ruleId }) => ruleId === "no-restricted-imports")).toHaveLength(2);
  }, 60_000);

  it("keeps filesystem access out of API routes", () => {
    const hits = walk(path.join(root, "app", "api")).flatMap((file) =>
      imports(file).filter((name) => /^(?:node:)?fs(?:\/|$)/.test(name))
        .map((name) => `${path.relative(root, file)} imports ${name}`),
    );
    expect(hits).toEqual([]);
  });

  it("keeps backfill independent of the scrape runner that loads it", () => {
    expect(imports(path.join(root, "server", "backfill.ts"))).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/(?:^|\/)scrape-runner(?:\.ts)?$/)]),
    );
  });
});

describe("client code never imports server modules", () => {
  const files = walk(root).map((full) => ({ full, rel: path.relative(root, full).split(path.sep).join("/") }));
  const clientSide = files.filter(({ full, rel }) => {
    if (rel.startsWith("shared/") || rel.startsWith("features/")) return true;
    return isClient(fs.readFileSync(full, "utf8"));
  });

  it("finds client-side files to check", () => {
    expect(clientSide.length).toBeGreaterThan(40);
  });

  it.each(clientSide.map(({ rel }) => rel))("%s imports no server module, not even types", (rel) => {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    const hits = serverPatterns.filter((pattern) => pattern.test(text)).map(String);
    expect(hits).toEqual([]);
  });
});
