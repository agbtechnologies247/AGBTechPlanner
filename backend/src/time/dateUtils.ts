/**
 * Timezone-safe YYYY-MM-DD date utilities defaulting to Asia/Kolkata (IST, UTC+05:30).
 * Ensures due dates and overdue counts around midnight IST and year-end
 * (e.g. 2026-12-31T19:00:00Z == 2027-01-01 00:30 IST) never drift by a day on UTC servers.
 */
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

export function todayInTimeZone(now: Date = new Date(), timeZone: string = DEFAULT_TIME_ZONE): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function isOverdueInTimeZone(
  dueDate: string | null | undefined,
  isDone: boolean,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIME_ZONE,
): boolean {
  if (isDone || !dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return false;
  const todayStr = todayInTimeZone(now, timeZone);
  return dueDate < todayStr;
}
