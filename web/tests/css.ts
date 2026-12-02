import { expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const webRoot = path.resolve(__dirname, "..");
const dir = path.resolve(webRoot, "app/styles");

const normalize = (text: string) => text.replace(/\r\n/g, "\n");

export const styleFile = (name: string) => normalize(readFileSync(path.join(dir, name), "utf8"));

export const webSource = (rel: string) => normalize(readFileSync(path.resolve(webRoot, rel), "utf8"));

export const allCss = normalize(
  [
    readFileSync(path.resolve(webRoot, "app/globals.css"), "utf8"),
    webSource("shared/ui/document-workspace.css"),
    ...readdirSync(dir)
      .filter((name) => name.endsWith(".css"))
      .map((name) => readFileSync(path.join(dir, name), "utf8")),
  ].join("\n")
);

export function rule(source: string, selector: string): Record<string, string> {
  const start = source.indexOf(`\n${selector} {`);
  expect(start, `rule ${selector}`).toBeGreaterThan(-1);
  const body = source.slice(source.indexOf("{", start) + 1, source.indexOf("}", start));
  return Object.fromEntries(
    body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d && !d.startsWith("/*"))
      .map((d) => {
        const at = d.indexOf(":");
        return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
      })
  );
}
