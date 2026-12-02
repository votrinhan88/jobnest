"use client";

import { useState } from "react";
import { Plus, SlidersHorizontal } from "lucide-react";

export function JobsToolbar({
  query,
  onSearch,
  filterCount,
  open,
  onToggleFilters,
  onAddJob,
}: {
  query: string;
  onSearch: (query: string) => void;
  filterCount: number;
  open: boolean;
  onToggleFilters: () => void;
  onAddJob?: () => void;
}) {
  const [draft, setDraft] = useState(query);
  return (
    <div className="jobs-toolbar">
      <form
        className="jobs-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch(draft);
        }}
      >
        <input
          className="input input--search"
          type="search"
          aria-label="Search jobs"
          placeholder="Title, company or location"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="btn btn-secondary">
          Search
        </button>
      </form>
      <button
        type="button"
        className="btn btn-secondary jobs-filters-button"
        aria-expanded={open}
        aria-controls="jobs-filter-panel"
        onClick={onToggleFilters}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        Filters
        {filterCount > 0 && <span className="filter-pill-count">{filterCount}</span>}
      </button>
      {onAddJob && (
        <button type="button" className="btn btn-primary jobs-filters-button" onClick={onAddJob}>
          <Plus size={16} aria-hidden="true" />
          Add job
        </button>
      )}
      <a href="/api/jobs/export" download="jobs.csv" className="btn btn-secondary">
        Export CSV
      </a>
    </div>
  );
}
