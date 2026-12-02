"use client";

import { useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { FACET_FILTERS, facetValueLabel, type FacetKey, type FacetSelections } from "@/shared/lib/facets";
import type { JobStatus } from "@/shared/types/csv";
import type { StatusCounts } from "@/shared/lib/jobs-view";
import { STATUSES, isSkippedStatus, statusLabel } from "@/shared/lib/status";
import { LifecycleIcon, StatusIcon } from "@/shared/ui/status-icon";
import { TogglePill } from "@/shared/ui/toggle-pill";

const JOB_STATUSES = STATUSES.filter((status) => !isSkippedStatus(status));
const VISIBLE_VALUES = 12;

function Pill({
  pressed,
  onClick,
  children,
  ariaLabel,
  ...rest
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  ariaLabel?: string;
} & Omit<ComponentPropsWithoutRef<"button">, "onClick" | "children">) {
  return (
    <TogglePill {...rest} className="filter-pill" pressed={pressed} aria-label={ariaLabel} onClick={onClick}>
      {children}
    </TogglePill>
  );
}

function StagePill({
  label,
  count,
  pressed,
  onClick,
  icon,
}: {
  label: string;
  count: number;
  pressed: boolean;
  onClick: () => void;
  icon: ReactNode;
}) {
  return (
    <Pill pressed={pressed} onClick={onClick} ariaLabel={`${label} ${count}`}>
      {icon}
      <span>{label}</span>
      <span className="filter-pill-count">{count}</span>
    </Pill>
  );
}

function PanelRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="filter-panel-row" role="group" aria-label={label}>
      <span className="filter-panel-label">{label}</span>
      <div className="filter-panel-values">{children}</div>
    </div>
  );
}

function FacetRow({
  label,
  options,
  selected,
  valueLabel,
  onChange,
}: {
  label: string;
  options: string[];
  selected: string[];
  valueLabel: (value: string) => string;
  onChange: (values: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? options : options.filter((value, index) => index < VISIBLE_VALUES || selected.includes(value));
  return (
    <PanelRow label={label}>
      {options.length === 0 && <span className="filter-panel-empty">No values</span>}
      {shown.map((value) => (
        <Pill
          key={value}
          pressed={selected.includes(value)}
          onClick={() => onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value])}
        >
          {valueLabel(value)}
        </Pill>
      ))}
      {options.length > shown.length && (
        <button type="button" className="filter-more" onClick={() => setExpanded(true)}>
          {`Show all ${options.length}`}
        </button>
      )}
      {expanded && options.length > VISIBLE_VALUES && (
        <button type="button" className="filter-more" onClick={() => setExpanded(false)}>
          Show fewer
        </button>
      )}
    </PanelRow>
  );
}

export interface FilterPanelProps {
  showStatuses?: boolean;
  counts: StatusCounts;
  statuses: Set<JobStatus>;
  newOnly: boolean;
  onToggleStatus: (status: JobStatus) => void;
  onToggleNew: () => void;
  choices: Record<FacetKey, string[]>;
  facets: FacetSelections;
  onFacet: (key: FacetKey, values: string[]) => void;
  canClear: boolean;
  onClear: () => void;
}

export function FilterPanel(props: FilterPanelProps) {
  return (
    <div id="jobs-filter-panel" className="filter-panel" role="region" aria-label="Filters">
      {props.showStatuses !== false && (
        <PanelRow label="Status">
          <StagePill
            label="New"
            count={props.counts.new}
            pressed={props.newOnly}
            onClick={props.onToggleNew}
            icon={<LifecycleIcon kind="new" />}
          />
          {JOB_STATUSES.map((status) => (
            <StagePill
              key={status || "untriaged"}
              label={statusLabel(status)}
              count={props.counts[status]}
              pressed={props.statuses.has(status)}
              onClick={() => props.onToggleStatus(status)}
              icon={<StatusIcon status={status} className={`status-icon status-icon--${status || "none"}`} />}
            />
          ))}
        </PanelRow>
      )}
      {FACET_FILTERS.map(({ key, label }) => (
        <FacetRow
          key={key}
          label={label}
          options={props.choices[key]}
          selected={props.facets[key]}
          valueLabel={(value) => facetValueLabel(key, value)}
          onChange={(values) => props.onFacet(key, values)}
        />
      ))}
      <div className="filter-panel-foot">
        <button type="button" className="btn btn-ghost btn-sm" onClick={props.onClear} disabled={!props.canClear}>
          Clear filters
        </button>
      </div>
    </div>
  );
}
