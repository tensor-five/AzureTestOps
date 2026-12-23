import type { Outcome } from '../test-management/outcome.js';

/** Outcome buckets shown in the statistics dashboard, aligned with the Azure DevOps outcome trend. */
export type OutcomeCategory = 'notRun' | 'passed' | 'failed' | 'notApplicable' | 'other';

export const OUTCOME_CATEGORIES: readonly OutcomeCategory[] = ['notRun', 'passed', 'failed', 'notApplicable', 'other'];

export type OutcomeCounts = Record<OutcomeCategory, number>;

/** One physical test point: a (test case, suite, configuration) triple with its current Azure state. */
export type StatisticsPoint = {
  pointId: number;
  workItemId: number;
  suiteId: number;
  configurationId: number | null;
  configurationName: string | null;
  /** Current Azure outcome of the point; `NotRun` when never executed or reset to active. */
  currentOutcome: Outcome;
  /** Latest reset to active; earlier resets are not exposed by Azure. */
  lastResetToActive: string | null;
  /** Tester assigned to the point, when known. */
  tester?: string | null;
};

/** One completed execution of a test point. */
export type StatisticsResult = {
  pointId: number;
  outcome: Outcome;
  completedDate: string;
  /** Person who executed the result, when known. */
  runBy?: string | null;
  /** Execution duration in milliseconds, when known. */
  durationMs?: number | null;
};

export type StatisticsSuite = {
  id: number;
  name: string;
  parentSuiteId: number | null;
  path: string;
  depth: number;
};

export type StatisticsTestCase = {
  title: string;
  /** True when a Related link points to a work item of the set's saved query. */
  linkedToQueryItem: boolean;
  /** Azure priority 1 (highest) to 4, when set. */
  priority?: number | null;
};

export function emptyOutcomeCounts(): OutcomeCounts {
  return { notRun: 0, passed: 0, failed: 0, notApplicable: 0, other: 0 };
}

export function outcomeCategory(outcome: Outcome | null | undefined): OutcomeCategory {
  const normalized = (outcome ?? '').trim().toLowerCase();
  if (normalized === 'passed') return 'passed';
  if (normalized === 'failed') return 'failed';
  if (normalized === 'notapplicable') return 'notApplicable';
  if (normalized === '' || normalized === 'notrun' || normalized === 'unspecified' || normalized === 'none' || normalized === 'active')
    return 'notRun';
  return 'other';
}

export function totalOf(counts: OutcomeCounts): number {
  return OUTCOME_CATEGORIES.reduce((sum, category) => sum + counts[category], 0);
}
