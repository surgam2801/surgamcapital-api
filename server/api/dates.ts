// Business dates are plain "YYYY-MM-DD" strings in Indian time.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const istDate = (at: Date) => iso(at.getTime() + IST_OFFSET_MS);
/** The start of an Indian calendar day, as an instant. */
export const istMidnight = (day: string) => new Date(Date.parse(day) - IST_OFFSET_MS);

export const addDays = (day: string, n: number) => iso(Date.parse(day) + n * DAY_MS);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Adds months; 31 Jan + 1 month is 28 or 29 Feb. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

/** The next time `sipDay` (1 to 28) comes round, strictly after `after`. Matches the app's date. */
export function nextSipDate(sipDay: number, after: string): string {
  const [y, m] = after.split("-").map(Number);
  const thisMonth = iso(Date.UTC(y, m - 1, sipDay));
  return thisMonth > after ? thisMonth : iso(Date.UTC(y, m, sipDay));
}

/** Skips weekends only. Exchange holidays need a holiday calendar, which we do not have yet. */
export function addBusinessDays(day: string, n: number): string {
  let d = day;
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    const dow = new Date(d).getUTCDay();
    if (dow !== 0 && dow !== 6) left--;
  }
  return d;
}

export const isRealDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && iso(Date.parse(s)) === s;

export function ageOn(dob: string, on: string): number {
  const years = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
  return on.slice(5) < dob.slice(5) ? years - 1 : years;
}
