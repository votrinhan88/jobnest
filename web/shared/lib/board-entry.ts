const ENTRY = /^(?:(?:greenhouse|lever|ashby):[A-Za-z0-9_-]+|workday:[A-Za-z0-9_-]+\.wd\d+\/[A-Za-z0-9_-]+)$/;

export function isBoardEntry(value: unknown): value is string {
  return typeof value === "string" && ENTRY.test(value);
}
