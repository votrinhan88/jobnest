import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { facetValueLabel, type FacetKey } from "@/shared/lib/facets";

const schema = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../schema/jobs.json"), "utf8"));
const KEYS: FacetKey[] = ["work_mode", "seniority", "employment_type"];

describe("facet values in the schema", () => {
  it.each(KEYS)("%s has an enum with the empty value", (key) => {
    const values: string[] = schema.properties[key].enum;
    expect(values).toContain("");
    expect(values.length).toBeGreaterThan(3);
  });

  it.each(KEYS)("every %s value in the schema has a display label", (key) => {
    const values: string[] = schema.properties[key].enum.filter((value: string) => value !== "");
    const unlabeled = values.filter((value) => facetValueLabel(key, value) === value);
    expect(unlabeled).toEqual([]);
  });

  it("shows an unknown value as typed instead of hiding it", () => {
    expect(facetValueLabel("work_mode", "hybrid-remote")).toBe("hybrid-remote");
  });
});
