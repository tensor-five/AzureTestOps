import type { Outcome } from '../test-management/outcome.js';

/**
 * Every outcome Azure DevOps reports (TestOutcome), in display order.
 * The first four are the Azure outcome trend's own series and are always shown.
 */
export const OUTCOME_CATEGORIES = [
  'notRun', 'passed', 'failed', 'notApplicable', 'blocked', 'paused', 'inProgress', 'inconclusive',
  'notExecuted', 'timeout', 'aborted', 'warning', 'error', 'notImpacted'
] as const;

export type KnownOutcomeCategory = (typeof OUTCOME_CATEGORIES)[number];

/** Series the Azure outcome trend always shows, even at zero. */
export const CORE_OUTCOME_CATEGORIES: readonly KnownOutcomeCategory[] = ['notRun', 'passed', 'failed', 'notApplicable'];

/**
 * A known Azure outcome, or the outcome's own Azure name for a value Azure adds later.
 * Nothing is folded into a catch-all bucket.
 */
export type OutcomeCategory = KnownOutcomeCategory | (string & {});

/** Known outcomes are always present; an outcome Azure adds later appears under its own name once counted. */
export type OutcomeCounts = Record<KnownOutcomeCategory, number> & Partial<Record<string, number>>;

const OUTCOME_LABELS: Record<KnownOutcomeCategory, string> = {
  notRun: 'Not run', passed: 'Passed', failed: 'Failed', notApplicable: 'Not applicable', blocked: 'Blocked',
  paused: 'Paused', inProgress: 'In progress', inconclusive: 'Inconclusive', notExecuted: 'Not executed',
  timeout: 'Timeout', aborted: 'Aborted', warning: 'Warning', error: 'Error', notImpacted: 'Not impacted'
};

const KNOWN_BY_AZURE_NAME: ReadonlyMap<string, KnownOutcomeCategory> = new Map(
  OUTCOME_CATEGORIES.map(category => [category.toLowerCase(), category])
);

export function isKnownOutcomeCategory(category: OutcomeCategory): category is KnownOutcomeCategory {
  return Object.hasOwn(OUTCOME_LABELS, category);
}

/** Display label: the Azure outcome name, spaced like the Azure outcome trend. */
export function outcomeLabel(category: OutcomeCategory): string {
  return isKnownOutcomeCategory(category) ? OUTCOME_LABELS[category] : category;
}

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
  return Object.fromEntries(OUTCOME_CATEGORIES.map(category => [category, 0])) as OutcomeCounts;
}

export function addOutcome(counts: OutcomeCounts, category: OutcomeCategory, amount = 1): void {
  // defineProperty keeps names such as "__proto__" or "constructor" as plain own counters.
  Object.defineProperty(counts, category, { value: countOf(counts, category) + amount, enumerable: true, writable: true, configurable: true });
}

export function countOf(counts: OutcomeCounts, category: OutcomeCategory): number {
  return Object.hasOwn(counts, category) ? counts[category] ?? 0 : 0;
}

export function outcomeCategory(outcome: Outcome | null | undefined): OutcomeCategory {
  const trimmed = (outcome ?? '').trim();
  const normalized = trimmed.toLowerCase();
  // Unspecified/None/Active are what Azure reports for a point that was never run or reset to active.
  if (normalized === '' || normalized === 'unspecified' || normalized === 'none' || normalized === 'active') return 'notRun';
  return KNOWN_BY_AZURE_NAME.get(normalized) ?? trimmed;
}

export function totalOf(counts: OutcomeCounts): number {
  return Object.values(counts).reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/**
 * Categories to show for a set of counts: the core trend series always, every other outcome only when it occurs.
 * Known outcomes keep their fixed order; outcomes Azure adds later follow alphabetically.
 */
export function outcomeCategoriesIn(countsList: readonly OutcomeCounts[], options: { includeNotRun?: boolean } = {}): OutcomeCategory[] {
  const present = new Set<string>();
  for (const counts of countsList)
    for (const [category, value] of Object.entries(counts)) if ((value ?? 0) > 0) present.add(category);
  const known = OUTCOME_CATEGORIES.filter(category => CORE_OUTCOME_CATEGORIES.includes(category) || present.has(category));
  const added = [...present].filter(category => !isKnownOutcomeCategory(category)).sort((a, b) => a.localeCompare(b));
  return [...known, ...added].filter(category => options.includeNotRun !== false || category !== 'notRun');
}
