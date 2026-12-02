export function NavigationButton({ path, params = {}, children, label, primary = false }: {
  path: string;
  params?: Record<string, string>;
  children: string;
  label?: string;
  primary?: boolean;
}) {
  return (
    <form action={path} method="get">
      {Object.entries(params).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button type="submit" className={`btn ${primary ? "btn-primary" : "btn-secondary"} btn-sm`} aria-label={label}>
        {children}
      </button>
    </form>
  );
}
