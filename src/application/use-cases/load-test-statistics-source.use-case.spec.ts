import { describe, expect, it, vi } from 'vitest';
import type { Set } from '../../domain/sets/set.js';
import type { TestPoint } from '../../domain/test-management/test-point.js';
import type { TestResult } from '../../domain/test-management/test-result.js';
import type { TestCaseHydrationData } from '../../domain/test-management/test-case-hydration-data.js';
import type { SavedQueryPort } from '../ports/saved-query.port.js';
import type { TestManagementReadPort } from '../ports/test-management.port.js';
import { loadTestStatisticsSource, STATISTICS_HISTORY_DAYS } from './load-test-statistics-source.use-case.js';

const set: Set = { id: 's', name: 'Release', planId: '7', rootSuiteId: '1', queryId: 'q-1' };
const now = new Date('2026-12-22T12:00:00Z');

function point(pointId: number, suiteId: number, workItemId: number, overrides: Partial<TestPoint> = {}): TestPoint {
  return { pointId, suiteId, workItemId, configurationId: 1, configurationName: 'Windows', lastRunId: 5, lastResultId: 5, lastOutcome: 'Passed', pointState: 'Completed', ...overrides };
}

function result(resultId: number, overrides: Partial<TestResult>): TestResult {
  return { resultId, runId: 1, workItemId: 100, suiteId: 2, pointId: 21, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z', ...overrides };
}

function hydration(title: string, relatedIds: number[] = []): TestCaseHydrationData {
  return { title, state: 'Design', workItemType: 'Test Case', assignedTo: null, tags: [], areaPath: null, priority: null, relatedIds };
}

function deps(options: { results?: TestResult[]; query?: SavedQueryPort['executeQuery'] } = {}) {
  const points = new Map<number, TestPoint[]>([
    [1, []],
    [2, [point(21, 2, 100), point(22, 2, 101, { lastOutcome: 'Unspecified', pointState: 'Ready', lastRunId: null, lastResultId: null, lastResetToActive: '2026-12-21T08:00:00Z' })]],
    [3, [point(31, 3, 102, { configurationId: 1 }), point(32, 3, 102, { configurationId: 2 })]]
  ]);
  const testManagement: TestManagementReadPort = {
    loadSuiteTree: vi.fn(async () => ({ id: 1, name: 'Release', parentSuiteId: null, path: 'Release', children: [
      { id: 2, name: 'Smoke', parentSuiteId: 1, path: 'Release/Smoke', children: [] },
      { id: 3, name: 'Regression', parentSuiteId: 1, path: 'Release/Regression', children: [] }
    ] })),
    listTestCasesInSuite: vi.fn(async () => []),
    loadPointsForSuite: vi.fn(async (_plan: number, suite: number) => points.get(suite) ?? []),
    listRunsForPlan: vi.fn(async () => [{ runId: 1, name: 'r', planId: 7, state: 'Completed', startedDate: null, completedDate: null, totalTests: 1, passedTests: 1, isAutomated: false }]),
    loadResultsForRun: vi.fn(async () => options.results ?? [])
  };
  return {
    testManagement,
    testCaseHydration: { hydrateTestCases: vi.fn(async () => new Map([[100, hydration('Login', [900])], [101, hydration('Export', [901])]])) },
    savedQuery: { listSavedQueries: vi.fn(), executeQuery: options.query ?? vi.fn(async () => ({ workItemIds: [900], relations: [] })) },
    now: () => now
  };
}

describe('loadTestStatisticsSource', () => {
  it('loads suites, points, attributed results and bug links for the set', async () => {
    const source = await loadTestStatisticsSource(set, deps({ results: [
      result(1, {}),
      result(2, { pointId: null, suiteId: 2, workItemId: 101, outcome: 'Failed' }),
      result(3, { pointId: null, suiteId: 3, workItemId: 102 }),
      result(4, { pointId: null, suiteId: 99, workItemId: 500 }),
      result(5, { completedDate: null }),
      result(6, { state: 'InProgress' })
    ] }));

    expect(source).toMatchObject({ planId: 7, rootSuiteId: 1, historyDays: STATISTICS_HISTORY_DAYS, unmatchedResultCount: 1, bugLinks: { available: true } });
    expect(source.suites.map(suite => suite.path)).toEqual(['Release', 'Release/Smoke', 'Release/Regression']);
    expect(source.points.map(p => [p.pointId, p.currentOutcome, p.lastResetToActive])).toEqual([
      [21, 'Passed', null], [22, 'NotRun', '2026-12-21T08:00:00Z'], [31, 'Passed', null], [32, 'Passed', null]
    ]);
    expect(source.results).toEqual([
      { pointId: 21, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z' },
      { pointId: 22, outcome: 'Failed', completedDate: '2026-12-20T08:00:00Z' }
    ]);
    expect(source.testCases).toEqual({ '100': { title: 'Login', linkedToQueryItem: true }, '101': { title: 'Export', linkedToQueryItem: false } });
    expect(source.loadedAt).toBe(now.toISOString());
  });

  it('passes executor, duration, assigned tester and priority through to the dashboard', async () => {
    const d = deps({ results: [result(1, { runBy: 'Anna', durationMs: 1200 })] });
    d.testCaseHydration.hydrateTestCases = vi.fn(async () => new Map([[100, { ...hydration('Login'), priority: 1 }]]));
    vi.mocked(d.testManagement.loadPointsForSuite).mockImplementation(async (_plan: number, suite: number) =>
      suite === 2 ? [point(21, 2, 100, { tester: 'Ben' })] : []);
    const source = await loadTestStatisticsSource(set, d);
    expect(source.results).toEqual([{ pointId: 21, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z', runBy: 'Anna', durationMs: 1200 }]);
    expect(source.points[0]).toMatchObject({ tester: 'Ben' });
    expect(source.testCases['100']).toEqual({ title: 'Login', linkedToQueryItem: false, priority: 1 });
  });

  it('never moves a result of a removed point to another configuration and counts only recent gaps', async () => {
    const source = await loadTestStatisticsSource(set, deps({ results: [
      result(1, { pointId: 99, suiteId: 2, workItemId: 100 }),
      result(2, { pointId: 98, suiteId: 2, workItemId: 100, completedDate: '2025-01-01T08:00:00Z' })
    ] }));
    expect(source.results).toEqual([]);
    expect(source.unmatchedResultCount).toBe(1);
  });

  it('keeps the history window plus only the latest older result per point', async () => {
    const source = await loadTestStatisticsSource(set, deps({ results: [
      result(1, { completedDate: '2026-01-01T08:00:00Z', outcome: 'Failed' }),
      result(2, { completedDate: '2026-02-01T08:00:00Z', outcome: 'Passed' }),
      result(3, { completedDate: '2026-12-01T08:00:00Z', outcome: 'Blocked' })
    ] }));
    expect(source.results.map(r => r.completedDate)).toEqual(['2026-12-01T08:00:00Z', '2026-02-01T08:00:00Z']);
  });

  it('reports bug links as unavailable when the query fails or is missing', async () => {
    const failed = await loadTestStatisticsSource(set, deps({ query: vi.fn(async () => { throw new Error('403'); }) }));
    expect(failed.bugLinks).toEqual({ available: false, message: 'Query konnte nicht gelesen werden: 403' });
    expect(failed.testCases['100']).toEqual({ title: 'Login', linkedToQueryItem: false });
    const missing = await loadTestStatisticsSource({ ...set, queryId: ' ' }, deps());
    expect(missing.bugLinks).toEqual({ available: false, message: 'Für dieses Set ist keine Query hinterlegt.' });
  });

  it('rejects invalid set identifiers before reading Azure', async () => {
    const ports = deps();
    await expect(loadTestStatisticsSource({ ...set, planId: 'abc' }, ports)).rejects.toThrow('Ungültige ID für Testplan');
    expect(ports.testManagement.loadSuiteTree).not.toHaveBeenCalled();
  });

  it('honours an aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(loadTestStatisticsSource(set, { ...deps(), signal: controller.signal })).rejects.toThrow();
  });
});
