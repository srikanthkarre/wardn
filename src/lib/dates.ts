// Dates are passed around as local calendar days in YYYY-MM-DD form (Postgres `date`).

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

/** Parses YYYY-MM-DD as a local date; null if it isn't a real calendar day. */
export function parseISODate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return toISODate(d) === value.trim() ? d : null;
}

export function formatDate(value: string): string {
  const d = parseISODate(value);
  return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : value;
}

/** The day `n` days after `value` (negative goes back). */
export function addDays(value: string, n: number): string {
  const d = parseISODate(value) ?? new Date();
  return toISODate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

export function formatDayLong(value: string): string {
  const d = parseISODate(value);
  return d ? d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : value;
}

/** Whole-number money with the hostel's currency, e.g. ₹6,500. */
export function formatMoney(amount: number, currency: string): string {
  try {
    return amount.toLocaleString(undefined, { style: 'currency', currency, maximumFractionDigits: 0 });
  } catch {
    return `${currency} ${amount}`;
  }
}
