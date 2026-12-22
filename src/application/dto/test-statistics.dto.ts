import type {
  StatisticsPoint,
  StatisticsResult,
  StatisticsSuite,
  StatisticsTestCase
} from '../../domain/test-statistics/statistics-model.js';
import type { DataFreshness } from './data-freshness.dto.js';

/**
 * Raw, Azure-agnostic statistics input for one set. The browser derives every
 * dashboard figure from it, so suite, period and configuration switches need no new read.
 */
export type TestStatisticsSource = {
  planId: number;
  rootSuiteId: number;
  suites: StatisticsSuite[];
  points: StatisticsPoint[];
  /** Completed results inside the history window plus each point's latest older result. */
  results: StatisticsResult[];
  testCases: Record<string, StatisticsTestCase>;
  /** Unavailable (not empty) when the set's saved query could not be read. */
  bugLinks: { available: boolean; message?: string };
  /** Results older than this many days are trimmed, except each point's latest one. */
  historyDays: number;
  /** Results of suites inside the set that match no current point (removed points, ambiguous configurations). */
  unmatchedResultCount: number;
  loadedAt: string;
  freshness: DataFreshness;
  contextIdentity?: string;
};
