// Client-safe schedule rules for broadcasts (wsp-1.9.0). Kept apart
// from lib/whatsapp/broadcast-schedule, which pulls in server-only
// sending code, so the wizard can import it.

/** The wizard refuses a time closer than this (the cron runs every 5 min). */
export const SCHEDULE_MIN_LEAD_MS = 2 * 60 * 1000;

/** How late, at most, a scheduled broadcast can leave (one cron period). */
export const SCHEDULE_MAX_DELAY_MINUTES = 5;

/**
 * Whether a schedule time is acceptable: a valid date at least
 * {@link SCHEDULE_MIN_LEAD_MS} in the future.
 */
export function isValidScheduleTime(
  value: string | Date | null | undefined,
  now: Date = new Date()
): boolean {
  if (!value) return false;
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return false;
  return at.getTime() - now.getTime() >= SCHEDULE_MIN_LEAD_MS;
}

/** `YYYY-MM-DDTHH:mm` in the browser's local time, for <input type="datetime-local">. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Default suggestion: the next whole hour that is at least 1 h away. */
export function defaultScheduleTime(now: Date = new Date()): Date {
  const d = new Date(now.getTime() + 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  if (d.getTime() - now.getTime() < 60 * 60 * 1000) d.setHours(d.getHours() + 1);
  return d;
}
