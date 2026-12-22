import { describe, expect, it } from 'vitest';
import { buildDayWindow } from './day-window.js';
import { indexResults } from './dated-results.js';
import type { StatisticsPoint, StatisticsResult } from './statistics-model.js';
import { computeInsights, emptyInsights, median } from './test-insights.js';

const dayKeyOf = (iso: string) => iso.slice(0, 10);
const days = buildDayWindow('2026-12-22', 6);

function point(pointId: number, overrides: Partial<StatisticsPoint> = {}): StatisticsPoint {
  return { pointId, workItemId: pointId * 10, suiteId: 1, configurationId: 1, configurationName: 'Windows', currentOutcome: 'Passed', lastResetToActive: null, ...overrides };
}

function result(pointId: number, day: string, outcome: string, runBy?: string, durationMs?: number): StatisticsResult {
  return { pointId, outcome, completedDate: `${day}T10:00:00Z`, ...(runBy ? { runBy } : {}), ...(durationMs !== undefined ? { durationMs } : {}) };
}

function insights(points: StatisticsPoint[], results: StatisticsResult[], extra: { burndownTarget?: string | null; openPerDay?: number[] } = {}) {
  return computeInsights({
    points, resultsByPoint: indexResults(results, dayKeyOf), days, todayKey: '2026-12-22',
    testCases: { '10': { title: 'Login', linkedToQueryItem: false, priority: 1 }, '20': { title: 'Export', linkedToQueryItem: false, priority: 2 } },
    openPerDay: extra.openPerDay ?? days.map(() => 0), burndownTarget: extra.burndownTarget
  });
}

describe('computeInsights', () => {
  it('ranks testers by executed results with new failures, fixes, streaks and daily activity', () => {
    const stats = insights([point(1), point(2), point(3)], [
      result(1, '2026-12-01', 'Passed', 'Anna'),
      result(1, '2026-12-18', 'Failed', 'Anna', 1000),
      result(1, '2026-12-21', 'Passed', 'Ben', 3000),
      result(2, '2026-12-20', 'Failed', 'Anna', 2000),
      result(2, '2026-12-21', 'Failed', 'Anna'),
      result(2, '2026-12-22', 'Passed', 'Anna', 4000),
      result(3, '2026-12-22', 'Passed')
    ]);
    expect(stats.testers.map(tester => [tester.name, tester.total])).toEqual([['Anna', 4], ['Ben', 1], [null, 1]]);
    expect(stats.testers[0]).toMatchObject({
      counts: { passed: 1, failed: 3 }, newFailures: 2, fixes: 1, distinctTestCases: 2,
      activeDays: 4, currentStreak: 3, lastActiveDay: '2026-12-22', medianDurationMs: 2000
    });
    expect(stats.testers[0].perDay).toEqual([0, 0, 1, 0, 1, 1, 1]);
    expect(stats.testers[1]).toMatchObject({ fixes: 1, newFailures: 0, currentStreak: 1 });
  });

  it('ignores blocked or other outcomes between verdicts for new failures and fixes', () => {
    const stats = insights([point(1), point(2)], [
      result(1, '2026-12-18', 'Failed', 'Anna'), result(1, '2026-12-19', 'Blocked', 'Anna'), result(1, '2026-12-20', 'Failed', 'Anna'),
      result(2, '2026-12-18', 'Failed', 'Ben'), result(2, '2026-12-19', 'NotApplicable', 'Ben'), result(2, '2026-12-20', 'Passed', 'Ben')
    ]);
    expect(stats.testers.find(tester => tester.name === 'Anna')).toMatchObject({ newFailures: 1 });
    expect(stats.testers.find(tester => tester.name === 'Ben')).toMatchObject({ newFailures: 1, fixes: 1 });
    expect(stats.transitions.fixes).toBe(1);
  });

  it('reports no streak when the latest activity is older than yesterday', () => {
    const stats = insights([point(1)], [result(1, '2026-12-19', 'Passed', 'Anna'), result(1, '2026-12-20', 'Passed', 'Anna')]);
    expect(stats.testers[0].currentStreak).toBe(0);
  });

  it('groups current point outcomes by assigned tester with open work first and unassigned last', () => {
    const stats = insights([
      point(1, { tester: 'Anna', currentOutcome: 'NotRun' }), point(2, { tester: 'Anna' }),
      point(3, { tester: 'Ben', currentOutcome: 'NotRun' }), point(4, { tester: 'Ben', currentOutcome: 'NotRun' }),
      point(5, { currentOutcome: 'NotRun' }), point(6, { currentOutcome: 'NotRun' })
    ], []);
    expect(stats.assignments.map(entry => [entry.name, entry.counts.notRun, entry.total])).toEqual([['Ben', 2, 2], [null, 2, 2], ['Anna', 1, 2]]);
  });

  it('lists regressions and fixes inside the window, newest first, including a change from older history', () => {
    const stats = insights([point(1), point(2)], [
      result(1, '2026-11-01', 'Passed'), result(1, '2026-12-17', 'Failed', 'Anna'),
      result(1, '2026-12-18', 'NotApplicable'), result(1, '2026-12-20', 'Passed', 'Ben'),
      result(2, '2026-12-21', 'Failed')
    ]);
    expect(stats.transitions).toMatchObject({ regressions: 1, fixes: 1 });
    expect(stats.transitions.items.map(item => [item.kind, item.title, item.day, item.runBy])).toEqual([
      ['fix', 'Login', '2026-12-20', 'Ben'], ['regression', 'Login', '2026-12-17', 'Anna']
    ]);
  });

  it('draws the burndown ideal line from the first day to zero on the due day', () => {
    const open = [6, 6, 5, 4, 4, 3, 2];
    const stats = insights([], [], { openPerDay: open, burndownTarget: '2026-12-28' });
    expect(stats.burndown.target).toBe('2026-12-28');
    expect(stats.burndown.days.map(day => day.open)).toEqual(open);
    expect(stats.burndown.days.map(day => day.ideal)).toEqual([6, 5.5, 5, 4.5, 4, 3.5, 3]);
    expect(insights([], [], { burndownTarget: 'kaputt' }).burndown.days.every(day => day.ideal === null)).toBe(true);
    expect(insights([], [], { burndownTarget: '2026-12-16' }).burndown.days.every(day => day.ideal === null)).toBe(true);
  });

  it('groups current outcomes by priority and configuration', () => {
    const stats = insights([
      point(1, { currentOutcome: 'Failed' }), point(2, { configurationId: 2, configurationName: 'Linux' }),
      point(3, { configurationId: null, configurationName: null })
    ], []);
    expect(stats.byPriority.map(group => [group.label, group.counts.failed + group.counts.passed])).toEqual([
      ['Priorität 1', 1], ['Priorität 2', 1], ['Ohne Priorität', 1]
    ]);
    expect(stats.byConfiguration.map(group => group.label)).toEqual(['Linux', 'Ohne Konfiguration', 'Windows']);
  });

  it('summarises durations of results in the window and lists the slowest test cases', () => {
    const stats = insights([point(1), point(2)], [
      result(1, '2026-12-20', 'Passed', 'Anna', 1000), result(1, '2026-12-21', 'Passed', 'Anna', 3000),
      result(2, '2026-12-21', 'Passed', 'Anna', 5000), result(2, '2026-11-01', 'Passed', 'Anna', 99000), result(2, '2026-12-22', 'Passed')
    ]);
    expect(stats.durations).toEqual({
      sampleCount: 3, medianMs: 3000, totalMs: 9000,
      slowest: [{ workItemId: 20, title: 'Export', medianMs: 5000, runs: 1 }, { workItemId: 10, title: 'Login', medianMs: 2000, runs: 2 }]
    });
  });

  it('provides empty insights and a median helper', () => {
    expect(emptyInsights(days).burndown.days).toHaveLength(7);
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});
