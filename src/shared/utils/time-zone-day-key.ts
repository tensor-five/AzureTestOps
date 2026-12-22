/**
 * Resolves the local calendar day (`YYYY-MM-DD`) of an ISO instant in an IANA time zone.
 * Uses Intl so DST transitions are handled by the platform's time zone database.
 * Unparseable instants resolve to null so callers can drop them explicitly.
 */
export function createDayKeyResolver(timeZone?: string): (iso: string) => string | null {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (iso: string) => {
    const instant = Date.parse(iso);
    if (!Number.isFinite(instant)) return null;
    const parts = format.formatToParts(new Date(instant));
    const part = (type: string) => parts.find(entry => entry.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
}

/** Returns the browser/server IANA time zone, falling back to UTC when the platform cannot tell. */
export function currentTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
