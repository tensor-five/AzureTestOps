import { outcomeCategory, type OutcomeCategory, type StatisticsResult } from './statistics-model.js';

/** A completed result with its absolute instant, calendar day and outcome bucket. */
export type DatedResult = StatisticsResult & { instant: number; day: string; category: OutcomeCategory };

/** Groups results by point, sorted by absolute instant; results without a usable date are skipped. */
export function indexResults(results: readonly StatisticsResult[], dayKeyOf: (iso: string) => string | null): Map<number, DatedResult[]> {
  const byPoint = new Map<number, DatedResult[]>();
  for (const result of results) {
    const instant = Date.parse(result.completedDate);
    const day = dayKeyOf(result.completedDate);
    if (!Number.isFinite(instant) || day === null) continue;
    const list = byPoint.get(result.pointId) ?? [];
    list.push({ ...result, instant, day, category: outcomeCategory(result.outcome) });
    byPoint.set(result.pointId, list);
  }
  // Sort on the absolute instant, never on local strings, so DST shifts cannot reorder results.
  for (const list of byPoint.values()) list.sort((left, right) => left.instant - right.instant);
  return byPoint;
}
