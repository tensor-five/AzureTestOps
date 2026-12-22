/** `2026-12-22` → `22.12.` */
export function formatDayKey(dayKey: string): string {
  const [, month, day] = dayKey.split('-');
  return month && day ? `${day}.${month}.` : dayKey;
}

/** `2026-12-22` → `22.12.2026` */
export function formatFullDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split('-');
  return year && month && day ? `${day}.${month}.${year}` : dayKey;
}

export function formatPercent(value: number): string {
  return `${Math.round(value)} %`;
}

/** Signed whole-number delta, e.g. `+3`, `−2`, `±0`. */
export function formatSignedDelta(value: number, unit = ''): string {
  const rounded = Math.round(value);
  const suffix = unit ? ` ${unit}` : '';
  if (rounded === 0) return `±0${suffix}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}${suffix}`;
}
