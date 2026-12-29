import { computeTestStatistics, percentOf, runCount, type TestStatistics } from '../../domain/test-statistics/compute-test-statistics.js';
import { totalOf } from '../../domain/test-statistics/statistics-model.js';
import type { StatisticsPreference } from '../../domain/test-statistics/statistics-preference.js';
import { createDayKeyResolver } from '../../shared/utils/time-zone-day-key.js';
import type { TestStatisticsSource } from '../dto/test-statistics.dto.js';

export type { TestStatistics, DailyOutcomeCounts, ExecutionForecast } from '../../domain/test-statistics/compute-test-statistics.js';
export type { OutcomeCategory, OutcomeCounts } from '../../domain/test-statistics/statistics-model.js';
export { countOf, isKnownOutcomeCategory, outcomeCategoriesIn, outcomeLabel } from '../../domain/test-statistics/statistics-model.js';
export {
  DEFAULT_STATISTICS_PREFERENCE,
  STATISTICS_PERIODS,
  sanitizeStatisticsPreference,
  type StatisticsPeriod,
  type StatisticsPreference
} from '../../domain/test-statistics/statistics-preference.js';
export { percentOf, runCount, totalOf };
export {
  DEFAULT_STATISTICS_LAYOUT,
  STATISTICS_WIDGET_IDS,
  WIDGET_WIDTHS,
  moveWidget,
  sanitizeStatisticsLayout,
  updateWidget,
  type StatisticsLayout,
  type StatisticsWidgetId,
  type WidgetPlacement,
  type WidgetWidth
} from '../../domain/test-statistics/statistics-layout.js';
export { median, type TesterStatistics, type TestInsights, type GroupedOutcomeCounts } from '../../domain/test-statistics/test-insights.js';

const DAY_MS = 86_400_000;

/**
 * Derives the dashboard for one persisted selection from a loaded source.
 * Runs in the browser so suite, period and configuration switches need no Azure read.
 * A persisted suite that left the set falls back to the root suite without overwriting the preference.
 */
export function computeStatisticsView(source: TestStatisticsSource, preference: StatisticsPreference, now: Date, timeZone: string): TestStatistics {
  const dayKeyOf = createDayKeyResolver(timeZone);
  const suiteId = preference.suiteId !== undefined && source.suites.some(suite => suite.id === preference.suiteId) ? preference.suiteId : source.rootSuiteId;
  const loadedAt = Date.parse(source.loadedAt);
  const historyStart = Number.isFinite(loadedAt) ? dayKeyOf(new Date(loadedAt - source.historyDays * DAY_MS).toISOString()) : null;
  return computeTestStatistics(
    { suites: source.suites, points: source.points, results: source.results, testCases: source.testCases, bugLinksAvailable: source.bugLinks.available },
    {
      suiteId,
      includeChildren: preference.includeChildren,
      configurationId: preference.configurationId,
      days: preference.days,
      todayKey: dayKeyOf(now.toISOString()) ?? now.toISOString().slice(0, 10),
      dayKeyOf,
      historyStartKey: historyStart ?? undefined,
      burndownTarget: preference.burndownTarget ?? null
    }
  );
}

/** Current calendar day in the given time zone; used to notice midnight while a view stays open. */
export function currentDayKey(now: Date, timeZone: string): string {
  return createDayKeyResolver(timeZone)(now.toISOString()) ?? now.toISOString().slice(0, 10);
}
