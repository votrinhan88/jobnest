import { useMemo, useState } from "react";
import type { Job, JobStatus } from "@/shared/types/csv";
import { FACET_FILTERS, facetOptions, type FacetKey, type FacetSelections } from "@/shared/lib/facets";
import { filterJobs, statusCounts } from "@/shared/lib/jobs-view";

function emptyFacets(): FacetSelections {
  return { country: [], city: [], work_mode: [], seniority: [], employment_type: [] };
}

export function useJobFilters(jobs: Job[], resetPage: () => void, crawlAt?: number | null) {
  const [query, setQuery] = useState("");
  const [statuses, setStatuses] = useState<Set<JobStatus>>(() => new Set<JobStatus>());
  const [newOnly, setNewOnly] = useState(false);
  const [facets, setFacets] = useState<FacetSelections>(emptyFacets);
  const [open, setOpen] = useState(false);

  const filters = useMemo(
    () => ({
      query,
      statuses,
      newOnly,
      crawlAt,
      country: facets.country,
      city: facets.city,
      workMode: facets.work_mode,
      seniority: facets.seniority,
      employmentType: facets.employment_type,
    }),
    [query, statuses, newOnly, crawlAt, facets]
  );
  const rows = useMemo(() => filterJobs(jobs, filters), [jobs, filters]);
  const counts = useMemo(() => statusCounts(jobs, filters), [jobs, filters]);
  const choices = useMemo(() => {
    const options = {} as Record<FacetKey, string[]>;
    for (const { key } of FACET_FILTERS) {
      options[key] = facetOptions(jobs, key, key === "city" ? { country: facets.country } : {});
    }
    return options;
  }, [jobs, facets.country]);
  const filterCount =
    Object.values(facets).filter((values) => values.length > 0).length + (statuses.size > 0 || newOnly ? 1 : 0);

  function search(value: string) {
    if (value !== query) resetPage();
    setQuery(value);
  }

  function toggleStatus(status: JobStatus) {
    resetPage();
    setStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  }

  function toggleNew() {
    resetPage();
    setNewOnly((value) => !value);
  }

  function setFacet(key: FacetKey, values: string[]) {
    resetPage();
    setFacets((prev) => {
      const next = { ...prev, [key]: values };
      if (key !== "country") return next;
      const available = facetOptions(jobs, "city", { country: next.country });
      return { ...next, city: next.city.filter((value) => available.includes(value)) };
    });
  }

  function clearFilters() {
    resetPage();
    setFacets(emptyFacets());
    setStatuses(new Set<JobStatus>());
    setNewOnly(false);
  }

  return {
    rows,
    toolbar: { query, onSearch: search, filterCount, open, onToggleFilters: () => setOpen((value) => !value) },
    panel: {
      counts,
      statuses,
      newOnly,
      onToggleStatus: toggleStatus,
      onToggleNew: toggleNew,
      choices,
      facets,
      onFacet: setFacet,
      canClear: filterCount > 0,
      onClear: clearFilters,
    },
  };
}
