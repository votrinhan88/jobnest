"use client";

import { type KeyboardEvent, useId, useState } from "react";
import { NavigationButton } from "@/shared/ui/navigation-button";

const none = { tag: "", label: "None" };

export function DocumentTypeahead({ label, tags, value, unavailable, disabled, onSelect, createPath, createParams }: {
  label: string;
  tags: string[];
  value: string;
  unavailable?: string;
  disabled: boolean;
  onSelect: (tag: string) => void;
  createPath: string;
  createParams: Record<string, string>;
}) {
  const id = useId();
  const listId = `${id}-choices`;
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const open = query !== null && !disabled;
  const selected = unavailable ?? (value || none.label);
  const options = [none, ...tags.map((tag) => ({ tag, label: tag }))].filter(
    (option) => option.label.toLowerCase().includes((query ?? "").trim().toLowerCase())
  );
  const optionId = (index: number) => `${listId}-${index}`;

  function close() {
    setQuery(null);
    setActive(-1);
  }

  function choose(tag: string) {
    close();
    if (tag !== value) onSelect(tag);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setQuery("");
      if (!options.length) return;
      const next = event.key === "ArrowDown"
        ? (active + 1) % options.length
        : active <= 0 ? options.length - 1 : active - 1;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && open && options[active]) {
      event.preventDefault();
      choose(options[active].tag);
    }
  }

  return (
    <>
      <label className="drawer-label" htmlFor={id}>{label}</label>
      <div className="drawer-typeahead">
        <div className="drawer-typeahead-controls">
          <input
            id={id}
            className="input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && options[active] ? optionId(active) : undefined}
            autoComplete="off"
            value={open ? query : selected}
            placeholder={open ? selected : undefined}
            disabled={disabled}
            onFocus={() => setQuery("")}
            onClick={() => setQuery((current) => current ?? "")}
            onBlur={close}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
          />
          <NavigationButton path={createPath} params={createParams} label={`New ${label.toLowerCase()}`}>New</NavigationButton>
        </div>
        {open && (
          <>
            <ul id={listId} className="drawer-typeahead-options" role="listbox" aria-label={label}>
              {options.map((option, index) => (
                <li
                  key={option.tag}
                  id={optionId(index)}
                  role="option"
                  aria-selected={option.tag === value}
                  data-active={index === active}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option.tag)}
                >
                  {option.label}
                </li>
              ))}
            </ul>
            {!options.length && <p role="status" className="muted drawer-typeahead-empty">No matches</p>}
          </>
        )}
      </div>
    </>
  );
}
