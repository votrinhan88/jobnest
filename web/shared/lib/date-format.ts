const locale = "en-GB";
const dateFormats = {
  date: new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
  time: new Intl.DateTimeFormat(locale, { timeStyle: "medium" }),
  dateTime: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" }),
  short: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }),
};

export function formatDate(value: string | number, style: keyof typeof dateFormats): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormats[style].format(date);
}

const postedMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatPostedDate(iso: string, currentYear: number): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!parts) return "—";

  const [, year, month, day] = parts;
  const monthLabel = postedMonths[Number(month) - 1];
  if (!monthLabel || Number(day) < 1 || Number(day) > 31) return "—";

  const label = `${Number(day)} ${monthLabel}`;
  return Number(year) === currentYear ? label : `${label} ${year}`;
}
