import type { ReactNode } from "react";

/** Keep the caller's locale/time zone and only split actual date-time strings. */
export function TableDateTime({ value }: { value: ReactNode }) {
  if (typeof value !== "string") return <>{value}</>;
  const parts = value.trim().match(/^(\d{1,2}\/\d{1,2}\/\d{2,4})(?:\s*(?:,|às|-)\s*|\s+)(\d{1,2}:\d{2}(?::\d{2})?)$/i);
  if (!parts) return <>{value}</>;
  return <span className="inline-flex flex-col whitespace-nowrap tabular-nums">
    <span>{parts[1]}</span>
    <span>às {parts[2]}</span>
  </span>;
}
