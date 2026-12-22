import { describe, expect, it } from 'vitest';
import type { TestStatisticsSource } from '../dto/test-statistics.dto.js';
import { computeStatisticsView, currentDayKey, DEFAULT_STATISTICS_PREFERENCE } from './compute-statistics-view.use-case.js';

const source: TestStatisticsSource = {
  planId: 1,
  rootSuiteId: 1,
  suites: [
    { id: 1, name: 'Root', parentSuiteId: null, path: 'Root', depth: 0 },
    { id: 2, name: 'Child', parentSuiteId: 1, path: 'Root > Child', depth: 1 }
  ],
  points: [{ pointId: 5, workItemId: 50, suiteId: 2, configurationId: 1, configurationName: 'Windows', currentOutcome: 'Failed', lastResetToActive: null }],
  results: [{ pointId: 5, outcome: 'Failed', completedDate: '2026-08-01T10:00:00Z' }],
  testCases: { '50': { title: 'Export', linkedToQueryItem: false } },
  bugLinks: { available: true },
  historyDays: 91,
  unmatchedResultCount: 0,
  loadedAt: '2026-12-22T10:00:00Z',
  freshness: { cacheUsed: false } as TestStatisticsSource['freshness']
};

describe('computeStatisticsView', () => {
  it('falls back to the root suite for a suite that left the set and marks carried-over failed streaks', () => {
    const view = computeStatisticsView(source, { ...DEFAULT_STATISTICS_PREFERENCE, suiteId: 404 }, new Date('2026-12-22T12:00:00Z'), 'Europe/Berlin');
    expect(view.suite?.id).toBe(1);
    expect(view.days.at(-1)).toBe('2026-12-22');
    expect(view.failedWithoutBug.items).toEqual([
      { workItemId: 50, title: 'Export', suiteId: 2, failingSince: '2026-08-01', failingSinceIsLowerBound: true }
    ]);
  });

  it('resolves the calendar day in the given time zone', () => {
    expect(currentDayKey(new Date('2026-12-22T23:30:00Z'), 'Europe/Berlin')).toBe('2026-12-23');
    expect(currentDayKey(new Date('2026-12-22T23:30:00Z'), 'UTC')).toBe('2026-12-22');
  });
});
