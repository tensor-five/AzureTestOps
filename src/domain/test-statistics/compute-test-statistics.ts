import { buildDayWindow, daysBetween, shiftDayKey } from './day-window.js';
import {
  emptyOutcomeCounts,
  outcomeCategory,
  totalOf,
  type OutcomeCategory,
  type OutcomeCounts,
  type StatisticsPoint,
  type StatisticsResult,
  type StatisticsSuite,
  type StatisticsTestCase
} from './statistics-model.js';

export type TestStatisticsInput = {
  suites: readonly StatisticsSuite[];
  points: readonly StatisticsPoint[];
  results: readonly StatisticsResult[];
  testCases: Readonly<Record<string, StatisticsTestCase>>;
  /** False when the saved query could not be read; bug-link statistics are then unavailable, not empty. */
  bugLinksAvailable: boolean;
};

export type TestStatisticsOptions = {
  suiteId: number;
  includeChildren: boolean;
  /** `null` includes every configuration. */
  configurationId: number | null;
  days: number;
  todayKey: string;
  dayKeyOf: (iso: string) => string | null;
  staleAfterDays?: number;
  flakyLimit?: number;
  /**
   * First day with complete result history. A failed streak reaching back to an
   * older, carried-over result may have started even earlier.
   */
  historyStartKey?: string;
};

export type DailyOutcomeCounts = { day: string; counts: OutcomeCounts };

export type ChildSuiteStatistics = { suite: StatisticsSuite; counts: OutcomeCounts };

export type FlakyTest = {
  pointId: number;
  workItemId: number;
  title: string;
  suiteId: number;
  configurationName: string | null;
  /** Number of Passed ↔ Failed changes inside the window. */
  flips: number;
  current: OutcomeCategory;
};

export type FailedWithoutBug = {
  workItemId: number;
  title: string;
  suiteId: number;
  /** First day of the current uninterrupted failed streak, when it is visible in the history. */
  failingSince: string | null;
  /** True when the streak reaches the start of the loaded history, so it may have begun earlier. */
  failingSinceIsLowerBound: boolean;
};

export type ExecutionForecast =
  | { status: 'empty' }
  | { status: 'complete' }
  | { status: 'stalled' }
  | { status: 'projected'; day: string; ratePerDay: number };

export type TestStatistics = {
  suite: StatisticsSuite | null;
  days: string[];
  trend: DailyOutcomeCounts[];
  start: OutcomeCounts;
  current: OutcomeCounts;
  activity: DailyOutcomeCounts[];
  childSuites: ChildSuiteStatistics[];
  flaky: { total: number; items: FlakyTest[] };
  stale: { thresholdDays: number; neverRun: number; notExecutedRecently: number };
  failedWithoutBug: { available: boolean; items: FailedWithoutBug[] };
  forecast: ExecutionForecast;
  configurations: Array<{ id: number; name: string }>;
};

type DatedResult = StatisticsResult & { instant: number; day: string; category: OutcomeCategory };

const DEFAULT_STALE_AFTER_DAYS = 7;
const DEFAULT_FLAKY_LIMIT = 10;

/**
 * Pure statistics projection for one suite selection.
 *
 * The state of a point at the end of a day is the outcome of its latest
 * completed result up to that day, unless the point's latest reset to active
 * happened after that result. The final day uses Azure's current point state,
 * which stays authoritative when older runs have been archived.
 */
export function computeTestStatistics(input: TestStatisticsInput, options: TestStatisticsOptions): TestStatistics {
  const days = buildDayWindow(options.todayKey, options.days);
  const suite = input.suites.find(entry => entry.id === options.suiteId) ?? null;
  const staleAfterDays = options.staleAfterDays ?? DEFAULT_STALE_AFTER_DAYS;
  if (!suite) return emptyStatistics(days, staleAfterDays, input.bugLinksAvailable);

  const childrenByParent = indexChildren(input.suites);
  const scopeSuiteIds = options.includeChildren ? subtreeIds(suite.id, childrenByParent) : new Set([suite.id]);
  const scopedPoints = input.points.filter(point => scopeSuiteIds.has(point.suiteId));
  const inConfiguration = (point: StatisticsPoint) => options.configurationId === null || point.configurationId === options.configurationId;
  const points = scopedPoints.filter(inConfiguration);
  // Child suites always compare their whole subtree, independent of the sub-suite toggle.
  const subtreePoints = options.includeChildren ? points : input.points.filter(point => subtreeIds(suite.id, childrenByParent).has(point.suiteId) && inConfiguration(point));
  const resultsByPoint = indexResults(input.results, options.dayKeyOf);
  const lastDay = days[days.length - 1];

  const trend = days.map(day => ({ day, counts: countPoints(points, point => stateAt(point, day, day === lastDay, resultsByPoint, options.dayKeyOf)) }));
  const current = trend[trend.length - 1].counts;
  const start = trend[0].counts;

  return {
    suite,
    days,
    trend,
    start,
    current,
    activity: activityByDay(points, days, resultsByPoint),
    childSuites: (childrenByParent.get(suite.id) ?? []).map(child => {
      const childScope = subtreeIds(child.id, childrenByParent);
      return { suite: child, counts: countPoints(subtreePoints.filter(point => childScope.has(point.suiteId)), point => outcomeCategory(point.currentOutcome)) };
    }),
    flaky: flakyTests(points, days[0], resultsByPoint, input.testCases, options.flakyLimit ?? DEFAULT_FLAKY_LIMIT),
    stale: staleCounts(points, options.todayKey, staleAfterDays, resultsByPoint),
    failedWithoutBug: { available: input.bugLinksAvailable, items: input.bugLinksAvailable ? failedWithoutBug(points, resultsByPoint, input.testCases, options.historyStartKey) : [] },
    forecast: totalOf(current) === 0 ? { status: 'empty' } : forecast(start.notRun, current.notRun, options.days, options.todayKey),
    configurations: configurations(scopedPoints)
  };
}

/** Share of `part` in `total` as a percentage; 0 for an empty selection. */
export function percentOf(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

/** Executed points are every point that is not in the not-run bucket. */
export function runCount(counts: OutcomeCounts): number {
  return totalOf(counts) - counts.notRun;
}

function emptyStatistics(days: string[], thresholdDays: number, bugLinksAvailable: boolean): TestStatistics {
  const trend = days.map(day => ({ day, counts: emptyOutcomeCounts() }));
  return {
    suite: null, days, trend, start: emptyOutcomeCounts(), current: emptyOutcomeCounts(),
    activity: days.map(day => ({ day, counts: emptyOutcomeCounts() })), childSuites: [],
    flaky: { total: 0, items: [] }, stale: { thresholdDays, neverRun: 0, notExecutedRecently: 0 },
    failedWithoutBug: { available: bugLinksAvailable, items: [] }, forecast: { status: 'empty' }, configurations: []
  };
}

function indexChildren(suites: readonly StatisticsSuite[]): Map<number, StatisticsSuite[]> {
  const children = new Map<number, StatisticsSuite[]>();
  for (const suite of suites) {
    if (suite.parentSuiteId === null) continue;
    const list = children.get(suite.parentSuiteId) ?? [];
    list.push(suite);
    children.set(suite.parentSuiteId, list);
  }
  return children;
}

function subtreeIds(rootId: number, childrenByParent: Map<number, StatisticsSuite[]>): Set<number> {
  const ids = new Set<number>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    for (const child of childrenByParent.get(id) ?? []) stack.push(child.id);
  }
  return ids;
}

function indexResults(results: readonly StatisticsResult[], dayKeyOf: (iso: string) => string | null): Map<number, DatedResult[]> {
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

function stateAt(point: StatisticsPoint, day: string, isLastDay: boolean, resultsByPoint: Map<number, DatedResult[]>,
  dayKeyOf: (iso: string) => string | null): OutcomeCategory {
  if (isLastDay) return outcomeCategory(point.currentOutcome);
  const results = resultsByPoint.get(point.pointId) ?? [];
  let latest: DatedResult | null = null;
  for (const result of results) {
    if (result.day > day) break;
    latest = result;
  }
  const reset = point.lastResetToActive;
  const resetInstant = reset ? Date.parse(reset) : NaN;
  const resetDay = reset ? dayKeyOf(reset) : null;
  if (resetDay !== null && Number.isFinite(resetInstant) && resetDay <= day && (!latest || resetInstant > latest.instant)) return 'notRun';
  return latest ? latest.category : 'notRun';
}

function countPoints(points: readonly StatisticsPoint[], categoryOf: (point: StatisticsPoint) => OutcomeCategory): OutcomeCounts {
  const counts = emptyOutcomeCounts();
  for (const point of points) counts[categoryOf(point)] += 1;
  return counts;
}

function activityByDay(points: readonly StatisticsPoint[], days: string[], resultsByPoint: Map<number, DatedResult[]>): DailyOutcomeCounts[] {
  const byDay = new Map(days.map(day => [day, emptyOutcomeCounts()]));
  for (const point of points)
    for (const result of resultsByPoint.get(point.pointId) ?? []) {
      const counts = byDay.get(result.day);
      if (counts) counts[result.category] += 1;
    }
  return days.map(day => ({ day, counts: byDay.get(day)! }));
}

function flakyTests(points: readonly StatisticsPoint[], firstDay: string, resultsByPoint: Map<number, DatedResult[]>,
  testCases: Readonly<Record<string, StatisticsTestCase>>, limit: number): { total: number; items: FlakyTest[] } {
  const flaky: FlakyTest[] = [];
  for (const point of points) {
    const verdicts = (resultsByPoint.get(point.pointId) ?? [])
      .filter(result => result.day >= firstDay && (result.category === 'passed' || result.category === 'failed'))
      .map(result => result.category);
    let flips = 0;
    for (let index = 1; index < verdicts.length; index++) if (verdicts[index] !== verdicts[index - 1]) flips++;
    if (flips < 2) continue;
    flaky.push({
      pointId: point.pointId, workItemId: point.workItemId, title: testCases[String(point.workItemId)]?.title ?? `#${point.workItemId}`,
      suiteId: point.suiteId, configurationName: point.configurationName, flips, current: outcomeCategory(point.currentOutcome)
    });
  }
  flaky.sort((left, right) => right.flips - left.flips || left.workItemId - right.workItemId || left.pointId - right.pointId);
  return { total: flaky.length, items: flaky.slice(0, limit) };
}

function staleCounts(points: readonly StatisticsPoint[], todayKey: string, thresholdDays: number,
  resultsByPoint: Map<number, DatedResult[]>): TestStatistics['stale'] {
  let neverRun = 0, notExecutedRecently = 0;
  for (const point of points) {
    const results = resultsByPoint.get(point.pointId) ?? [];
    const latest = results[results.length - 1];
    if (!latest) {
      if (outcomeCategory(point.currentOutcome) === 'notRun') neverRun++;
      continue;
    }
    if (daysBetween(latest.day, todayKey) >= thresholdDays) notExecutedRecently++;
  }
  return { thresholdDays, neverRun, notExecutedRecently };
}

function failedWithoutBug(points: readonly StatisticsPoint[], resultsByPoint: Map<number, DatedResult[]>,
  testCases: Readonly<Record<string, StatisticsTestCase>>, historyStartKey: string | undefined): FailedWithoutBug[] {
  const byCase = new Map<number, FailedWithoutBug>();
  for (const point of points) {
    if (outcomeCategory(point.currentOutcome) !== 'failed') continue;
    const testCase = testCases[String(point.workItemId)];
    // Unknown test cases (hydration gaps) are not reported as unlinked: absence of data is not absence of a link.
    if (!testCase || testCase.linkedToQueryItem) continue;
    const streak = failingSince(resultsByPoint.get(point.pointId) ?? [], historyStartKey);
    const previous = byCase.get(point.workItemId);
    if (previous) {
      if (streak.since !== null && (previous.failingSince === null || streak.since < previous.failingSince))
        Object.assign(previous, { failingSince: streak.since, failingSinceIsLowerBound: streak.lowerBound });
      continue;
    }
    byCase.set(point.workItemId, { workItemId: point.workItemId, title: testCase.title, suiteId: point.suiteId,
      failingSince: streak.since, failingSinceIsLowerBound: streak.lowerBound });
  }
  return [...byCase.values()].sort((left, right) => (left.failingSince ?? '').localeCompare(right.failingSince ?? '') || left.workItemId - right.workItemId);
}

function failingSince(results: readonly DatedResult[], historyStartKey: string | undefined): { since: string | null; lowerBound: boolean } {
  let index = results.length - 1;
  while (index >= 0 && results[index].category === 'failed') index--;
  const first = results[index + 1];
  if (!first) return { since: null, lowerBound: false };
  // The oldest kept result may stand for a longer, trimmed history.
  return { since: first.day, lowerBound: index < 0 && historyStartKey !== undefined && first.day < historyStartKey };
}

function forecast(startNotRun: number, currentNotRun: number, days: number, todayKey: string): ExecutionForecast {
  if (currentNotRun === 0) return { status: 'complete' };
  const ratePerDay = (startNotRun - currentNotRun) / days;
  if (ratePerDay <= 0) return { status: 'stalled' };
  return { status: 'projected', day: shiftDayKey(todayKey, Math.ceil(currentNotRun / ratePerDay)), ratePerDay };
}

function configurations(points: readonly StatisticsPoint[]): Array<{ id: number; name: string }> {
  const byId = new Map<number, string>();
  for (const point of points)
    if (point.configurationId !== null && !byId.has(point.configurationId))
      byId.set(point.configurationId, point.configurationName ?? `#${point.configurationId}`);
  return [...byId].map(([id, name]) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name) || left.id - right.id);
}
