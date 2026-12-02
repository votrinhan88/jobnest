import { useEffect, useId, useRef, useState } from "react";

export function parseLines(raw: string): string[] {
  return raw.split("\n").map((line) => line.trim()).filter(Boolean);
}

export function LineCount({ lines, feedback }: { lines: string[]; feedback?: string | null }) {
  const duplicates = lines.length - new Set(lines.map((line) => line.toLowerCase())).size;
  return (
    <div className="scrape-entry-count">
      <span>{lines.length} {lines.length === 1 ? "entry" : "entries"}</span>
      {duplicates > 0 && (
        <span className="scrape-duplicate-count">
          {duplicates} {duplicates === 1 ? "duplicate" : "duplicates"}
        </span>
      )}
      {feedback && <span className="keyword-feedback" aria-live="polite">{feedback}</span>}
    </div>
  );
}

export function LinesInput({
  label,
  values,
  onChange,
  onFlush,
  placeholder,
  rows = 10,
  showCount = false,
  className = "",
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
  onFlush?: () => void;
  placeholder?: string;
  rows?: number;
  showCount?: boolean;
  className?: string;
}) {
  const id = useId();
  const normalizedValue = values.join("\n");
  const [raw, setRaw] = useState(normalizedValue);
  const lastSent = useRef(normalizedValue);
  useEffect(() => {
    if (normalizedValue !== lastSent.current) {
      setRaw(normalizedValue);
      lastSent.current = normalizedValue;
    }
  }, [normalizedValue]);
  function handleChange(raw: string) {
    setRaw(raw);
    const lines = parseLines(raw);
    lastSent.current = lines.join("\n");
    onChange(lines);
  }

  function flush() {
    const lines = parseLines(raw);
    const value = lines.join("\n");
    setRaw(value);
    lastSent.current = value;
    onChange(lines);
    onFlush?.();
  }

  return (
    <div className={`form-field ${className}`.trim()}>
      <div className="form-field-head">
        <label className="form-label" htmlFor={id}>{label}</label>
      </div>
      <textarea
        id={id}
        className="input input--textarea"
        rows={rows}
        value={raw}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={flush}
        placeholder={placeholder}
      />
      {showCount && <LineCount lines={parseLines(raw)} />}
    </div>
  );
}
