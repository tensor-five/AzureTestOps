import { describe, expect, it } from 'vitest';
import { computeTestStatistics, percentOf, runCount, type TestStatisticsInput } from './compute-test-statistics.js';
import { buildDayWindow, daysBetween, shiftDayKey } from './day-window.js';
import { addOutcome, emptyOutcomeCounts, outcomeCategoriesIn, outcomeCategory, outcomeLabel, totalOf, type StatisticsPoint } from './statistics-model.js';

const utcDay = (iso: string) => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toISOString().slice(0, 10) : null);

const suites = [
  { id: 1, name: 'Release', parentSuiteId: null, path: 'Release', depth: 0 },
  { id: 2, name: 'Smoke', parentSuiteId: 1, path: 'Release/Smoke', depth: 1 },
  { id: 3, name: 'Regression', parentSuiteId: 1, path: 'Release/Regression', depth: 1 },
  { id: 4, name: 'API', parentSuiteId: 3, path: 'Release/Regression/API', depth: 2 }
];

function point(pointId: number, overrides: Partial<StatisticsPoint> = {}): StatisticsPoint {
  return { pointId, workItemId: pointId * 10, suiteId: 2, configurationId: 1, configurationName: 'Windows', currentOutcome: 'NotRun', lastResetToActive: null, ...overrides };
}

function input(overrides: Partial<TestStatisticsInput> = {}): TestStatisticsInput {
  return { suites, points: [], results: [], testCases: {}, bugLinksAvailable: true, ...overrides };
}

const base = { suiteId: 1, includeChildren: true, configurationId: null, days: 4, todayKey: '2026-12-22', dayKeyOf: utcDay };

describe('day window', () => {
  it('builds ascending keys for the last N days plus today across month and year boundaries', () => {
    expect(buildDayWindow('2027-01-02', 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(shiftDayKey('2026-03-29', 1)).toBe('2026-03-30');
    expect(daysBetween('2026-12-01', '2026-12-22')).toBe(21);
  });

  it('rejects invalid keys and windows', () => {
    expect(() => shiftDayKey('22.12.2026', 1)).toThrow('Ungültiger Tagesschlüssel');
    expect(() => buildDayWindow('2026-12-22', 0)).toThrow('Ungültiger Zeitraum');
  });
});

describe('outcome categories', () => {
  it('keeps every Azure outcome as its own category instead of a catch-all bucket', () => {
    expect(['Passed', 'Failed', 'NotApplicable', 'NotRun', 'Unspecified', '', 'Blocked', 'Paused', 'inprogress', 'NotImpacted'].map(outcomeCategory))
      .toEqual(['passed', 'failed', 'notApplicable', 'notRun', 'notRun', 'notRun', 'blocked', 'paused', 'inProgress', 'notImpacted']);
    expect(outcomeCategory(null)).toBe('notRun');
    // An outcome Azure adds later keeps its own name.
    expect(outcomeCategory(' Quarantined ')).toBe('Quarantined');
    expect(['blocked', 'paused', 'inProgress', 'Quarantined'].map(outcomeLabel)).toEqual(['Blocked', 'Paused', 'In progress', 'Quarantined']);
  });

  it('shows the four trend outcomes always and every other outcome only when it occurs', () => {
    const counts = emptyOutcomeCounts();
    addOutcome(counts, 'paused');
    addOutcome(counts, 'Quarantined', 2);
    addOutcome(counts, 'blocked');
    expect(outcomeCategoriesIn([emptyOutcomeCounts(), counts]))
      .toEqual(['notRun', 'passed', 'failed', 'notApplicable', 'blocked', 'paused', 'Quarantined']);
    expect(outcomeCategoriesIn([emptyOutcomeCounts()], { includeNotRun: false })).toEqual(['passed', 'failed', 'notApplicable']);
    expect(totalOf(counts)).toBe(4);
  });

  it('counts outcome names that clash with object built-ins as ordinary outcomes', () => {
    const counts = emptyOutcomeCounts();
    for (const name of ['constructor', '__proto__', 'toString']) addOutcome(counts, outcomeCategory(name));
    expect(totalOf(counts)).toBe(3);
    expect(outcomeCategoriesIn([counts]).slice(4)).toEqual(['__proto__', 'constructor', 'toString']);
  });
});

describe('computeTestStatistics', () => {
  it('reconstructs the outcome of every point at each day end and uses the current Azure state today', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Passed' }), point(2, { currentOutcome: 'Failed' }), point(3)],
      results: [
        { pointId: 1, outcome: 'Failed', completedDate: '2026-12-17T10:00:00Z' },
        { pointId: 1, outcome: 'Passed', completedDate: '2026-12-20T09:00:00Z' },
        { pointId: 2, outcome: 'Failed', completedDate: '2026-12-21T09:00:00Z' }
      ]
    }), base);

    expect(stats.days).toEqual(['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
    expect(stats.trend.map(day => [day.counts.passed, day.counts.failed, day.counts.notRun]))
      .toEqual([[0, 1, 2], [0, 1, 2], [1, 0, 2], [1, 1, 1], [1, 1, 1]]);
    expect(stats.start.failed).toBe(1);
    expect(totalOf(stats.current)).toBe(3);
    expect(runCount(stats.current)).toBe(2);
  });

  it('treats a later reset to active as not run from the reset day on', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { lastResetToActive: '2026-12-20T12:00:00Z' })],
      results: [{ pointId: 1, outcome: 'Passed', completedDate: '2026-12-19T08:00:00Z' }]
    }), base);
    expect(stats.trend.map(day => day.counts.passed)).toEqual([0, 1, 0, 0, 0]);
  });

  it('keeps a result that happened after the latest reset', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Passed', lastResetToActive: '2026-12-19T12:00:00Z' })],
      results: [{ pointId: 1, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z' }]
    }), base);
    expect(stats.trend.map(day => day.counts.passed)).toEqual([0, 0, 1, 1, 1]);
  });

  it('orders same-day results by instant and ignores unparseable dates', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Passed' })],
      results: [
        { pointId: 1, outcome: 'Failed', completedDate: '2026-12-19T21:30:00+01:00' },
        { pointId: 1, outcome: 'Passed', completedDate: '2026-12-19T21:00:00Z' },
        { pointId: 1, outcome: 'Blocked', completedDate: 'not a date' }
      ]
    }), base);
    expect(stats.trend[1].counts.passed).toBe(1);
    expect(stats.activity[1].counts).toMatchObject({ passed: 1, failed: 1, blocked: 0 });
  });

  it('limits the scope to the selected suite, optionally with its sub-suites, and to one configuration', () => {
    const points = [point(1, { suiteId: 3, currentOutcome: 'Passed' }), point(2, { suiteId: 4, currentOutcome: 'Failed', configurationId: 2, configurationName: 'Linux' }), point(3)];
    expect(totalOf(computeTestStatistics(input({ points }), { ...base, suiteId: 3 }).current)).toBe(2);
    expect(totalOf(computeTestStatistics(input({ points }), { ...base, suiteId: 3, includeChildren: false }).current)).toBe(1);
    const linux = computeTestStatistics(input({ points }), { ...base, configurationId: 2 });
    expect(linux.current).toMatchObject({ failed: 1, passed: 0, notRun: 0 });
    expect(linux.configurations).toEqual([{ id: 2, name: 'Linux' }, { id: 1, name: 'Windows' }]);
  });

  it('compares direct child suites including their own descendants', () => {
    const stats = computeTestStatistics(input({ points: [point(1, { suiteId: 4, currentOutcome: 'Passed' }), point(2, { suiteId: 2 })] }), base);
    expect(stats.childSuites.map(child => [child.suite.name, child.counts.passed, child.counts.notRun]))
      .toEqual([['Smoke', 0, 1], ['Regression', 1, 0]]);
  });

  it('compares child suites by their subtree even when sub-suites are excluded from the selection', () => {
    const stats = computeTestStatistics(input({ points: [point(1, { suiteId: 4, currentOutcome: 'Passed' }), point(2, { suiteId: 2 })] }),
      { ...base, includeChildren: false });
    expect(totalOf(stats.current)).toBe(0);
    expect(stats.childSuites.map(child => [child.suite.name, totalOf(child.counts)])).toEqual([['Smoke', 1], ['Regression', 1]]);
    expect(stats.forecast).toEqual({ status: 'empty' });
  });

  it('marks a failed streak that reaches back to carried-over history as a lower bound', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Failed' })],
      results: [{ pointId: 1, outcome: 'Failed', completedDate: '2026-09-01T08:00:00Z' }, { pointId: 1, outcome: 'Failed', completedDate: '2026-12-20T08:00:00Z' }],
      testCases: { '10': { title: 'Export', linkedToQueryItem: false } }
    }), { ...base, historyStartKey: '2026-09-22' });
    expect(stats.failedWithoutBug.items[0]).toMatchObject({ failingSince: '2026-09-01', failingSinceIsLowerBound: true });
  });

  it('returns an empty selection for an unknown suite', () => {
    const stats = computeTestStatistics(input({ points: [point(1)] }), { ...base, suiteId: 99 });
    expect(stats.suite).toBeNull();
    expect(stats.trend).toHaveLength(5);
    expect(totalOf(stats.current)).toBe(0);
    expect(stats.forecast).toEqual({ status: 'empty' });
  });

  it('flags points whose verdict flipped at least twice inside the window', () => {
    const results = ['Passed', 'Failed', 'Passed', 'Failed'].map((outcome, index) => ({ pointId: 1, outcome, completedDate: `2026-12-${19 + index}T08:00:00Z` }));
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Failed' }), point(2, { currentOutcome: 'Passed' })],
      results: [...results, { pointId: 1, outcome: 'Passed', completedDate: '2026-12-01T08:00:00Z' },
        { pointId: 2, outcome: 'Failed', completedDate: '2026-12-19T08:00:00Z' }, { pointId: 2, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z' }],
      testCases: { '10': { title: 'Login', linkedToQueryItem: true } }
    }), base);
    expect(stats.flaky.total).toBe(1);
    expect(stats.flaky.items[0]).toMatchObject({ workItemId: 10, title: 'Login', flips: 3, current: 'failed' });
  });

  it('caps the flaky list but reports the full count', () => {
    const points = [1, 2, 3].map(id => point(id));
    const results = points.flatMap(p => ['Passed', 'Failed', 'Passed'].map((outcome, index) => ({ pointId: p.pointId, outcome, completedDate: `2026-12-2${index}T08:00:00Z` })));
    const stats = computeTestStatistics(input({ points, results }), { ...base, flakyLimit: 2 });
    expect(stats.flaky).toMatchObject({ total: 3 });
    expect(stats.flaky.items.map(item => item.title)).toEqual(['#10', '#20']);
  });

  it('counts never-run points and points without a recent execution', () => {
    const stats = computeTestStatistics(input({
      points: [point(1), point(2, { currentOutcome: 'Passed' }), point(3, { currentOutcome: 'Passed' }), point(4, { currentOutcome: 'Passed' })],
      results: [{ pointId: 2, outcome: 'Passed', completedDate: '2026-12-10T08:00:00Z' }, { pointId: 3, outcome: 'Passed', completedDate: '2026-12-21T08:00:00Z' }]
    }), base);
    expect(stats.stale).toEqual({ thresholdDays: 7, neverRun: 1, notExecutedRecently: 1 });
  });

  it('lists failed test cases without a link to the query and the start of their failed streak', () => {
    const stats = computeTestStatistics(input({
      points: [point(1, { currentOutcome: 'Failed' }), point(2, { currentOutcome: 'Failed', workItemId: 10, configurationId: 2 }), point(3, { currentOutcome: 'Failed' })],
      results: [
        { pointId: 1, outcome: 'Passed', completedDate: '2026-12-18T08:00:00Z' },
        { pointId: 1, outcome: 'Failed', completedDate: '2026-12-20T08:00:00Z' },
        { pointId: 2, outcome: 'Failed', completedDate: '2026-12-19T08:00:00Z' }
      ],
      testCases: { '10': { title: 'Export', linkedToQueryItem: false }, '30': { title: 'Import', linkedToQueryItem: true } }
    }), base);
    expect(stats.failedWithoutBug).toEqual({ available: true, items: [{ workItemId: 10, title: 'Export', suiteId: 2, failingSince: '2026-12-19', failingSinceIsLowerBound: false }] });
  });

  it('marks bug-link statistics as unavailable instead of empty when the query could not be read', () => {
    const stats = computeTestStatistics(input({ bugLinksAvailable: false, points: [point(1, { currentOutcome: 'Failed' })] }), base);
    expect(stats.failedWithoutBug).toEqual({ available: false, items: [] });
  });

  it('projects the day all points are executed from the progress inside the window', () => {
    const points = [1, 2, 3, 4, 5].map(id => point(id, { currentOutcome: id <= 2 ? 'Passed' : 'NotRun' }));
    const results = [1, 2].map(id => ({ pointId: id, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z' }));
    expect(computeTestStatistics(input({ points, results }), base).forecast).toEqual({ status: 'projected', day: '2026-12-28', ratePerDay: 0.5 });
    expect(computeTestStatistics(input({ points: [point(1)] }), base).forecast).toEqual({ status: 'stalled' });
    expect(computeTestStatistics(input({ points: [point(1, { currentOutcome: 'Passed' })] }), base).forecast).toEqual({ status: 'complete' });
  });

  it('computes percentages safely for empty selections', () => {
    expect(percentOf(1, 4)).toBe(25);
    expect(percentOf(1, 0)).toBe(0);
  });
});
