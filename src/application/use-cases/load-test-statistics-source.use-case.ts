import type { Set } from '../../domain/sets/set.js';
import { isActiveTestPoint } from '../../domain/test-management/active-test-point.js';
import type { TestPoint } from '../../domain/test-management/test-point.js';
import type { TestResult } from '../../domain/test-management/test-result.js';
import { flattenSuiteTree } from '../../domain/test-management/test-suite-tree.js';
import { NOT_RUN } from '../../domain/test-management/outcome.js';
import type { StatisticsPoint, StatisticsResult, StatisticsTestCase } from '../../domain/test-statistics/statistics-model.js';
import { mapConcurrent } from '../../shared/utils/concurrency.js';
import type { DataFreshness } from '../dto/data-freshness.dto.js';
import type { TestStatisticsSource } from '../dto/test-statistics.dto.js';
import type { SavedQueryPort } from '../ports/saved-query.port.js';
import type { TestCaseHydrationPort } from '../ports/test-case-hydration.port.js';
import type { TestManagementReadPort } from '../ports/test-management.port.js';
import type { TestResultHistoryPort } from '../ports/test-result-history.port.js';
import { combineDataFreshness } from '../services/data-freshness.js';
import { loadPlanTestResults } from './load-plan-test-results.js';
import { settleOutcomeReads } from './matrix-outcome-target.js';

/** Longest selectable dashboard period plus one day of time zone slack. */
export const STATISTICS_HISTORY_DAYS = 91;
const DAY_MS = 86_400_000;
const DEFAULT_CONCURRENCY = 8;

export type LoadTestStatisticsSourceDeps = {
  testManagement: TestManagementReadPort;
  testResultHistory?: TestResultHistoryPort;
  testCaseHydration: TestCaseHydrationPort;
  savedQuery: SavedQueryPort;
  /** Age of data taken from other views; set by the shared read composition. */
  readFreshness?: () => DataFreshness | undefined;
  concurrency?: number;
  signal?: AbortSignal;
  now?: () => Date;
};

/**
 * Reads everything the statistics dashboard needs for one set:
 * suite tree → points per suite, in parallel with the plan's result history
 * and the set's saved query → test case hydration for titles and links.
 *
 * Results are attributed to physical points by point id, or by
 * (suite, test case) when Azure omitted the point id and exactly one point
 * matches. Everything else is counted as unmatched instead of being guessed.
 */
export async function loadTestStatisticsSource(set: Set, deps: LoadTestStatisticsSourceDeps): Promise<TestStatisticsSource> {
  deps.signal?.throwIfAborted();
  const now = (deps.now ?? (() => new Date()))();
  const startedAt = now.toISOString();
  const planId = parsePositiveInt(set.planId, 'Testplan');
  const rootSuiteId = parsePositiveInt(set.rootSuiteId, 'Wurzel-Suite');
  const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;

  const tree = await deps.testManagement.loadSuiteTree(planId, rootSuiteId);
  const suites = flattenSuiteTree(tree);
  const [pointLists, history, query] = await settleOutcomeReads([
    mapConcurrent(suites, concurrency, suite => deps.testManagement.loadPointsForSuite(planId, suite.id), deps.signal),
    loadPlanTestResults(planId, true, deps),
    readQueryIds(set.queryId, deps.savedQuery)
  ] as const);
  deps.signal?.throwIfAborted();

  const points = pointLists.flat();
  const caseIds = [...new Set(points.map(point => point.workItemId))];
  const hydration = await deps.testCaseHydration.hydrateTestCases(caseIds);
  deps.signal?.throwIfAborted();

  const testCases: Record<string, StatisticsTestCase> = {};
  for (const [id, data] of hydration)
    testCases[String(id)] = {
      title: data.title,
      linkedToQueryItem: query.ids !== null && data.relatedIds.some(related => query.ids!.has(related)),
      ...(data.priority !== null ? { priority: data.priority } : {})
    };

  const cutoff = now.getTime() - STATISTICS_HISTORY_DAYS * DAY_MS;
  const attributed = attributeResults(points, history.results, new Set(suites.map(suite => suite.id)), cutoff);
  return {
    planId,
    rootSuiteId,
    suites,
    points: points.map(toStatisticsPoint),
    results: trimHistory(attributed.results, cutoff),
    testCases,
    bugLinks: query.ids !== null ? { available: true } : { available: false, message: query.message },
    historyDays: STATISTICS_HISTORY_DAYS,
    unmatchedResultCount: attributed.unmatched,
    loadedAt: (deps.now ?? (() => new Date()))().toISOString(),
    freshness: combineDataFreshness(startedAt, [history.freshness, deps.readFreshness?.()])
  };
}

async function readQueryIds(queryId: string, savedQuery: SavedQueryPort): Promise<{ ids: ReadonlySet<number> | null; message?: string }> {
  const trimmed = queryId.trim();
  if (!trimmed) return { ids: null, message: 'Für dieses Set ist keine Query hinterlegt.' };
  try {
    const result = await savedQuery.executeQuery(trimmed);
    return { ids: new Set(result.workItemIds) };
  } catch (error) {
    // Bug links are a secondary figure: report them as unavailable instead of failing the whole dashboard.
    return { ids: null, message: error instanceof Error ? `Query konnte nicht gelesen werden: ${error.message}` : 'Query konnte nicht gelesen werden.' };
  }
}

function toStatisticsPoint(point: TestPoint): StatisticsPoint {
  return {
    pointId: point.pointId,
    workItemId: point.workItemId,
    suiteId: point.suiteId,
    configurationId: point.configurationId,
    configurationName: point.configurationName,
    currentOutcome: isActiveTestPoint(point) ? NOT_RUN : point.lastOutcome ?? NOT_RUN,
    lastResetToActive: point.lastResetToActive ?? null,
    ...(point.tester ? { tester: point.tester } : {})
  };
}

function attributeResults(points: readonly TestPoint[], results: readonly TestResult[], suiteIds: ReadonlySet<number>, cutoff: number): { results: StatisticsResult[]; unmatched: number } {
  const pointIds = new Set(points.map(point => point.pointId));
  const pointsBySuiteCase = new Map<string, number[]>();
  for (const point of points) {
    const key = `${point.suiteId}:${point.workItemId}`;
    pointsBySuiteCase.set(key, [...(pointsBySuiteCase.get(key) ?? []), point.pointId]);
  }
  const attributed = new Map<string, StatisticsResult>();
  let unmatched = 0;
  for (const result of results) {
    if (!result.completedDate || (result.state !== undefined && result.state !== 'Completed')) continue;
    // The (suite, case) fallback only bridges a missing point id; a known but removed point is never re-targeted.
    const candidates = result.pointId === null && result.suiteId !== null ? pointsBySuiteCase.get(`${result.suiteId}:${result.workItemId}`) ?? [] : [];
    const pointId = result.pointId !== null ? (pointIds.has(result.pointId) ? result.pointId : null) : candidates.length === 1 ? candidates[0] : null;
    if (pointId === null) {
      // Results of suites outside this set are expected; only gaps inside the set and the shown window are reported.
      if (result.suiteId !== null && suiteIds.has(result.suiteId) && Date.parse(result.completedDate) >= cutoff) unmatched++;
      continue;
    }
    attributed.set(`${result.runId}:${result.resultId}`, {
      pointId, outcome: result.outcome, completedDate: result.completedDate,
      ...(result.runBy ? { runBy: result.runBy } : {}),
      ...(result.durationMs !== undefined && result.durationMs !== null ? { durationMs: result.durationMs } : {})
    });
  }
  return { results: [...attributed.values()], unmatched };
}

/** Keeps the history window and, per point, the latest older result needed for the state at the window start. */
function trimHistory(results: readonly StatisticsResult[], cutoff: number): StatisticsResult[] {
  const kept: StatisticsResult[] = [];
  const latestBefore = new Map<number, { result: StatisticsResult; instant: number }>();
  for (const result of results) {
    const instant = Date.parse(result.completedDate);
    if (!Number.isFinite(instant)) continue;
    if (instant >= cutoff) {
      kept.push(result);
      continue;
    }
    const previous = latestBefore.get(result.pointId);
    if (!previous || instant > previous.instant) latestBefore.set(result.pointId, { result, instant });
  }
  return [...kept, ...[...latestBefore.values()].map(entry => entry.result)];
}

function parsePositiveInt(value: string, label: string): number {
  const parsed = Number(value.trim());
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`Ungültige ID für ${label}: ${value}`);
  return parsed;
}
