import type { ReactNode } from "react";

export function Disclosure({
  title,
  meta,
  children,
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="disclosure">
      <summary>
        <span className="disclosure-chevron">&#9658;</span>
        <span className="disclosure-title">{title}</span>
        {meta}
      </summary>
      {children}
    </details>
  );
}
