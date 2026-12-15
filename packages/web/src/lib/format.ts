export const compact = new Intl.NumberFormat(undefined, { notation: "compact" });
export const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const rel = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function ago(iso: string): string {
  const days = Math.round((Date.parse(iso) - Date.now()) / 86_400_000);
  if (Math.abs(days) < 31) return rel.format(days, "day");
  if (Math.abs(days) < 365) return rel.format(Math.round(days / 30), "month");
  return rel.format(Math.round(days / 365), "year");
}
