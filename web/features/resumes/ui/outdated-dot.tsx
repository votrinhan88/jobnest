export function OutdatedDot({ labelled = true }: { labelled?: boolean }) {
  return (
    <span
      className="resume-outdated"
      title="Update available"
      role={labelled ? "img" : undefined}
      aria-label={labelled ? "Update available" : undefined}
    />
  );
}
