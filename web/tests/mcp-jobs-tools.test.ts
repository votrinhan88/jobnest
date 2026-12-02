import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeDataDir, removeDataDir, seedProfile } from "./helpers";
import { readJobs } from "@/server/csv";
import { jobsCsvPath } from "@/server/profile-paths";
import { readStatusLog } from "@/server/status-log";
import { createCoverLetter } from "@/server/cover-letters/library";
import { setSubmittedCoverLetter } from "@/server/submitted-cover-letters";
import { writeSubmitted } from "@/server/submitted";
import { McpToolError, resolveProfile } from "@/mcp/context";
import { listProfilesTool } from "@/mcp/tools/profiles";
import { getJobTool, searchJobsTool, updateJobStatusTool } from "@/mcp/tools/jobs";

const FULL_HEADER =
  "job_id,title,company,location,site,is_remote,date_posted,job_url,status,status_updated_at,last_seen_at,city,country,work_mode,seniority,employment_type,duplicate_of,description";

function fullCsv(rows: string[]): string {
  return [FULL_HEADER, ...rows].join("\n") + "\n";
}

let dir: string;

beforeEach(async () => {
  dir = await makeDataDir();
});

afterEach(async () => {
  await removeDataDir(dir);
});

describe("resolveProfile", () => {
  it("uses explicit profile when provided and exists", async () => {
    await seedProfile(dir, "alpha");
    await seedProfile(dir, "beta");

    const resolved = await resolveProfile({ defaultProfile: "alpha" }, "beta");
    expect(resolved).toBe("beta");
  });

  it("uses defaultProfile when explicit profile is omitted", async () => {
    await seedProfile(dir, "alpha");
    await seedProfile(dir, "beta");

    const resolved = await resolveProfile({ defaultProfile: "alpha" });
    expect(resolved).toBe("alpha");
  });

  it("auto-selects the sole profile when neither explicit nor default is set", async () => {
    await seedProfile(dir, "solo");

    const resolved = await resolveProfile({});
    expect(resolved).toBe("solo");
  });

  it("throws profile_required when multiple profiles exist and none is specified", async () => {
    await seedProfile(dir, "alpha");
    await seedProfile(dir, "beta");

    await expect(resolveProfile({})).rejects.toMatchObject({
      name: "McpToolError",
      code: "profile_required",
    });
  });

  it("throws profile_not_found when no profiles exist", async () => {
    await expect(resolveProfile({})).rejects.toMatchObject({
      name: "McpToolError",
      code: "profile_not_found",
    });
  });

  it("throws profile_not_found for an unknown explicit profile", async () => {
    await seedProfile(dir, "alpha");

    await expect(resolveProfile({}, "missing")).rejects.toBeInstanceOf(McpToolError);
    await expect(resolveProfile({}, "missing")).rejects.toMatchObject({
      code: "profile_not_found",
    });
  });

  it("throws invalid_profile for a malformed profile name", async () => {
    await seedProfile(dir, "alpha");

    await expect(resolveProfile({}, "../escape")).rejects.toMatchObject({
      code: "invalid_profile",
    });
  });
});

describe("list_profiles", () => {
  it("returns sorted profiles and defaultProfile", async () => {
    await seedProfile(dir, "zebra");
    await seedProfile(dir, "alpha");

    const result = (await listProfilesTool.handler({}, { defaultProfile: "alpha" })) as {
      profiles: string[];
      defaultProfile: string | null;
    };

    expect(result).toEqual({
      profiles: ["alpha", "zebra"],
      defaultProfile: "alpha",
    });
  });

  it("returns null defaultProfile when none is configured", async () => {
    await seedProfile(dir, "solo");

    const result = (await listProfilesTool.handler({}, {})) as {
      profiles: string[];
      defaultProfile: string | null;
    };

    expect(result).toEqual({
      profiles: ["solo"],
      defaultProfile: null,
    });
  });
});

describe("search_jobs", () => {
  beforeEach(async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,,2026-04-10T01:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Build distributed Go services',
        'j2,Frontend Engineer,Beta,"Melbourne, VIC",indeed,true,2026-04-12,https://ex.com/2,shortlisted,2026-04-12T02:00:00Z,2026-04-12T02:00:00Z,Melbourne,Australia,remote,mid,full_time,,React and TypeScript UI',
        'j3,Skipped Role,Gamma,"Sydney, NSW",linkedin,false,2026-04-15,https://ex.com/3,skipped,2026-04-15T00:00:00Z,2026-04-15T00:00:00Z,Sydney,Australia,onsite,junior,contract,,Old skipped job',
        'j4,Duplicate Backend,Acme,"Sydney, NSW",indeed,false,2026-04-14,https://ex.com/4,,2026-04-14T00:00:00Z,2026-04-14T00:00:00Z,Sydney,Australia,hybrid,senior,full_time,j1,Duplicate of j1',
        'j5,Staff Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/5,applied,2026-04-11T00:00:00Z,2026-04-13T05:00:00Z,Sydney,Australia,hybrid,staff,full_time,,Lead architecture',
      ]),
    });
  });

  it("hides skipped and duplicate rows, omits description, and sorts by date_posted desc then last_seen_at desc", async () => {
    const result = (await searchJobsTool.handler({}, { defaultProfile: "work" })) as {
      profile: string;
      total: number;
      returned: number;
      jobs: Record<string, string>[];
    };

    expect(result.profile).toBe("work");
    expect(result.total).toBe(3);
    expect(result.returned).toBe(3);
    expect(result.jobs.map((j) => j.job_id)).toEqual(["j2", "j5", "j1"]);
    for (const job of result.jobs) {
      expect(job.description).toBeUndefined();
    }
  });

  it("filters by query across title, company, location, and description", async () => {
    const byDesc = (await searchJobsTool.handler(
      { query: "distributed go" },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };
    expect(byDesc.jobs.map((j) => j.job_id)).toEqual(["j1"]);

    const byCompany = (await searchJobsTool.handler(
      { query: "BETA" },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };
    expect(byCompany.jobs.map((j) => j.job_id)).toEqual(["j2"]);
  });

  it("supports status='untriaged' and explicit status filtering", async () => {
    const untriaged = (await searchJobsTool.handler(
      { status: "untriaged" },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };
    expect(untriaged.jobs.map((j) => j.job_id)).toEqual(["j1"]);

    const applied = (await searchJobsTool.handler(
      { status: "applied" },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };
    expect(applied.jobs.map((j) => j.job_id)).toEqual(["j5"]);

    const skipped = (await searchJobsTool.handler(
      { status: "skipped" },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };
    expect(skipped.jobs.map((j) => j.job_id)).toEqual(["j3"]);
  });

  it("filters by facets: city, country, site, work_mode, seniority, employment_type", async () => {
    const result = (await searchJobsTool.handler(
      {
        city: "melbourne",
        country: "australia",
        site: "indeed",
        work_mode: "remote",
        seniority: "mid",
        employment_type: "full_time",
      },
      { defaultProfile: "work" }
    )) as { jobs: Record<string, string>[] };

    expect(result.jobs.map((j) => j.job_id)).toEqual(["j2"]);
  });

  it("honors include_archived, include_duplicates, include_description, and limit", async () => {
    const result = (await searchJobsTool.handler(
      {
        include_archived: true,
        include_duplicates: true,
        include_description: true,
        limit: 2,
      },
      { defaultProfile: "work" }
    )) as {
      total: number;
      returned: number;
      jobs: Record<string, string>[];
    };

    expect(result.total).toBe(5);
    expect(result.returned).toBe(2);
    expect(result.jobs.map((j) => j.job_id)).toEqual(["j3", "j4"]);
    expect(result.jobs[0].description).toBe("Old skipped job");
  });
});

describe("get_job", () => {
  it("returns the full job row including description and submitted entry", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,applied,2026-04-11T00:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Full JD text here',
      ]),
    });
    await writeSubmitted("work", "j1", {
      tag: "backend-v1",
      version: 1,
      textHash: "abc123",
      snapshotId: "snap-1",
    });
    await createCoverLetter("work", "acme-letter", "Cover letter body", { jobId: "j1" });
    await setSubmittedCoverLetter("work", "j1", "acme-letter");

    const result = (await getJobTool.handler(
      { job_id: "j1" },
      { defaultProfile: "work" }
    )) as {
      profile: string;
      job: Record<string, string>;
      submitted: { tag: string; snapshotId: string | null } | null;
      submittedCoverLetter: { tag: string; version: number; textHash: string; at: string } | null;
    };

    expect(result.profile).toBe("work");
    expect(result.job.job_id).toBe("j1");
    expect(result.job.description).toBe("Full JD text here");
    expect(result.submitted).toMatchObject({
      tag: "backend-v1",
      snapshotId: "snap-1",
    });
    expect(result.submittedCoverLetter).toMatchObject({
      tag: "acme-letter",
      version: 1,
    });
  });

  it("returns submitted: null when no submission is recorded", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,,2026-04-10T00:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Full JD',
      ]),
    });

    const result = (await getJobTool.handler(
      { job_id: "j1" },
      { defaultProfile: "work" }
    )) as { submitted: unknown; submittedCoverLetter: unknown };

    expect(result.submitted).toBeNull();
    expect(result.submittedCoverLetter).toBeNull();
  });

  it("throws not_found when job_id does not exist", async () => {
    await seedProfile(dir, "work", { "jobs.csv": fullCsv([]) });

    await expect(
      getJobTool.handler({ job_id: "missing" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("update_job_status", () => {
  it("updates jobs.csv, appends to status_log.jsonl, and preserves other columns", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,,2026-04-10T00:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Full JD',
      ]),
    });

    const result = (await updateJobStatusTool.handler(
      { job_id: "j1", status: "shortlisted" },
      { defaultProfile: "work" }
    )) as { profile: string; job: Record<string, string> };

    expect(result.profile).toBe("work");
    expect(result.job.status).toBe("shortlisted");
    expect(result.job.location).toBe("Sydney, NSW");
    expect(result.job.job_id).toBe("j1");

    const rows = await readJobs(jobsCsvPath("work"));
    expect(rows[0].status).toBe("shortlisted");
    expect(rows[0].location).toBe("Sydney, NSW");

    const log = await readStatusLog("work");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ job_id: "j1", from: "", to: "shortlisted" });
  });

  it("maps 'untriaged' to empty status", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,shortlisted,2026-04-10T00:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Full JD',
      ]),
    });

    const result = (await updateJobStatusTool.handler(
      { job_id: "j1", status: "untriaged", status_updated_at: "" },
      { defaultProfile: "work" }
    )) as { job: Record<string, string> };

    expect(result.job.status).toBe("");
    expect(result.job.status_updated_at).toBe("");
  });

  it("rejects invalid status and unknown job_id with McpToolError", async () => {
    await seedProfile(dir, "work", {
      "jobs.csv": fullCsv([
        'j1,Senior Backend Engineer,Acme,"Sydney, NSW",linkedin,false,2026-04-10,https://ex.com/1,,2026-04-10T00:00:00Z,2026-04-12T01:00:00Z,Sydney,Australia,hybrid,senior,full_time,,Full JD',
      ]),
    });

    await expect(
      updateJobStatusTool.handler({ job_id: "j1", status: "bogus" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "invalid_status" });

    await expect(
      updateJobStatusTool.handler({ job_id: "nope", status: "applied" }, { defaultProfile: "work" })
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
