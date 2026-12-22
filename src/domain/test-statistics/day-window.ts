const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Calendar arithmetic on `YYYY-MM-DD` keys; independent of DST because no wall-clock instants are involved. */
export function shiftDayKey(dayKey: string, offsetDays: number): string {
  const match = DAY_KEY.exec(dayKey);
  if (!match) throw new Error(`Ungültiger Tagesschlüssel: ${dayKey}`);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offsetDays));
  return date.toISOString().slice(0, 10);
}

/** Ascending day keys covering the last `days` days plus today, matching Azure's "last N days" trend. */
export function buildDayWindow(todayKey: string, days: number): string[] {
  if (!Number.isSafeInteger(days) || days < 1) throw new Error(`Ungültiger Zeitraum: ${days}`);
  return Array.from({ length: days + 1 }, (_, index) => shiftDayKey(todayKey, index - days));
}

/** Whole days between two day keys (`to - from`). */
export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}
