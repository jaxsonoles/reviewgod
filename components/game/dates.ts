/** Local Date for a 'YYYY-MM-DD' key. */
export function dateOfKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDay(key: string, opts: { weekday?: boolean; year?: boolean } = {}): string {
  return dateOfKey(key).toLocaleDateString('en-US', {
    weekday: opts.weekday ? 'short' : undefined,
    month: 'short',
    day: 'numeric',
    year: opts.year ? 'numeric' : undefined,
  });
}

/** Format an ISO timestamp from case data as a calendar date. */
export function formatIsoDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** How long from a timestamp in the case data to a 'YYYY-MM-DD' day, as "3.6 years". */
export function yearsUntil(iso: string, key: string): string {
  // To the end of that day, as a case can be checked at any hour of it.
  const days = Math.floor((Date.parse(`${key}T00:00:00Z`) - Date.parse(iso)) / 86_400_000) + 1;
  const years = Math.round((days / 365.25) * 10) / 10;
  return years < 1 ? 'less than a year' : plural(years, 'year');
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Review time as people say it: "48s", "1m 42s", "12m". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${m}m ${rest}s` : `${m}m`;
}
