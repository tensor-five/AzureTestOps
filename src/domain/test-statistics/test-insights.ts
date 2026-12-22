import { daysBetween } from './day-window.js';
import type { DatedResult } from './dated-results.js';
import {
  emptyOutcomeCounts,
  outcomeCategory,
  type OutcomeCategory,
  type OutcomeCounts,
  type StatisticsPoint,
  type StatisticsTestCase
} from './statistics-model.js';

/** Bucket for results or points without a known person. */
export const UNKNOWN_PERSON = null;

export type TesterStatistics = {
  /** Display name; `null` when Azure did not report who executed the results. */
  name: string | null;
  /** Results executed in the window, by outcome. */
  counts: OutcomeCounts;
  total: number;
  /** Results that turned a point from not failed into failed. */
  newFailures: number;
  /** Failed points this person brought back to passed. */
  fixes: number;
  distinctTestCases: number;
  activeDays: number;
  /** Consecutive active days ending today or yesterday; 0 when the latest activity is older. */
  currentStreak: number;
  lastActiveDay: string | null;
  medianDurationMs: number | null;
  /** Results per day of the window, aligned with `TestInsights.days`. */
  perDay: number[];
};

export type AssignmentStatistics = {
  /** Assigned tester; `null` for unassigned points. */
  name: string | null;
  counts: OutcomeCounts;
  total: number;
};

export type Transition = {
  kind: 'regression' | 'fix';
  pointId: number;
  workItemId: number;
  title: string;
  configurationName: string | null;
  day: string;
  runBy: string | null;
};

export type BurndownDay = { day: string; open: number; ideal: number | null };

export type GroupedOutcomeCounts = { key: string; label: string; counts: OutcomeCounts };

export type DurationStatistics = {
  /** Number of results in the window that report a duration. */
  sampleCount: number;
  medianMs: number | null;
  totalMs: number;
  slowest: Array<{ workItemId: number; title: string; medianMs: number; runs: number }>;
};

export type TestInsights = {
  days: string[];
  testers: TesterStatistics[];
  assignments: AssignmentStatistics[];
  transitions: { regressions: number; fixes: number; items: Transition[] };
  burndown: { target: string | null; days: BurndownDay[] };
  byPriority: GroupedOutcomeCounts[];
  byConfiguration: GroupedOutcomeCounts[];
  durations: DurationStatistics;
};

export type InsightInput = {
  points: readonly StatisticsPoint[];
  resultsByPoint: ReadonlyMap<number, readonly DatedResult[]>;
  testCases: Readonly<Record<string, StatisticsTestCase>>;
  days: string[];
  todayKey: string;
  /** Not-run points per day of the window, from the outcome trend. */
  openPerDay: number[];
  /** Optional due day for the burndown's ideal line. */
  burndownTarget?: string | null;
  transitionLimit?: number;
  slowestLimit?: number;
};

const DEFAULT_TRANSITION_LIMIT = 8;
const DEFAULT_SLOWEST_LIMIT = 5;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Person-, quality- and duration-centred figures for the dashboard widgets of one suite selection. */
export function computeInsights(input: InsightInput): TestInsights {
  const firstDay = input.days[0];
  const windowResults = input.points.flatMap(point =>
    (input.resultsByPoint.get(point.pointId) ?? []).filter(result => result.day >= firstDay).map(result => ({ point, result })));
  return {
    days: input.days,
    testers: testers(input, windowResults),
    assignments: assignments(input.points),
    transitions: transitions(input, input.transitionLimit ?? DEFAULT_TRANSITION_LIMIT),
    burndown: burndown(input),
    byPriority: byPriority(input.points, input.testCases),
    byConfiguration: byConfiguration(input.points),
    durations: durations(windowResults, input.testCases, input.slowestLimit ?? DEFAULT_SLOWEST_LIMIT)
  };
}

export function emptyInsights(days: string[]): TestInsights {
  return {
    days, testers: [], assignments: [], transitions: { regressions: 0, fixes: 0, items: [] },
    burndown: { target: null, days: days.map(day => ({ day, open: 0, ideal: null })) },
    byPriority: [], byConfiguration: [], durations: { sampleCount: 0, medianMs: null, totalMs: 0, slowest: [] }
  };
}

/** Median of a non-empty list; `null` otherwise. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

type WindowResult = { point: StatisticsPoint; result: DatedResult };

function testers(input: InsightInput, windowResults: readonly WindowResult[]): TesterStatistics[] {
  const dayIndex = new Map(input.days.map((day, index) => [day, index]));
  const byName = new Map<string | null, { counts: OutcomeCounts; total: number; newFailures: number; fixes: number;
    cases: Set<number>; days: Set<string>; durations: number[]; perDay: number[] }>();
  const entryFor = (name: string | null) => {
    let entry = byName.get(name);
    if (!entry) {
      entry = { counts: emptyOutcomeCounts(), total: 0, newFailures: 0, fixes: 0, cases: new Set(), days: new Set(), durations: [], perDay: input.days.map(() => 0) };
      byName.set(name, entry);
    }
    return entry;
  };
  for (const { point, result } of windowResults) {
    const entry = entryFor(result.runBy ?? UNKNOWN_PERSON);
    entry.counts[result.category] += 1;
    entry.total += 1;
    entry.cases.add(point.workItemId);
    entry.days.add(result.day);
    entry.perDay[dayIndex.get(result.day)!] += 1;
    if (typeof result.durationMs === 'number') entry.durations.push(result.durationMs);
    const previous = previousVerdict(input.resultsByPoint.get(point.pointId) ?? [], result);
    if (result.category === 'failed' && previous !== 'failed') entry.newFailures += 1;
    if (result.category === 'passed' && previous === 'failed') entry.fixes += 1;
  }
  return [...byName].map(([name, entry]) => {
    const activeDays = [...entry.days].sort();
    return {
      name, counts: entry.counts, total: entry.total, newFailures: entry.newFailures, fixes: entry.fixes,
      distinctTestCases: entry.cases.size, activeDays: activeDays.length,
      currentStreak: streak(activeDays, input.todayKey), lastActiveDay: activeDays.at(-1) ?? null,
      medianDurationMs: median(entry.durations), perDay: entry.perDay
    };
  }).sort((left, right) => right.total - left.total || compareNames(left.name, right.name));
}

/**
 * Latest Passed/Failed verdict before `result` on the same point; `null` when there is none.
 * Blocked, not applicable and other outcomes are skipped, as in the transitions widget.
 */
function previousVerdict(results: readonly DatedResult[], result: DatedResult): OutcomeCategory | null {
  for (let index = results.indexOf(result) - 1; index >= 0; index--)
    if (results[index].category === 'passed' || results[index].category === 'failed') return results[index].category;
  return null;
}

function streak(sortedDays: readonly string[], todayKey: string): number {
  const last = sortedDays.at(-1);
  if (!last || daysBetween(last, todayKey) > 1) return 0;
  let count = 1;
  for (let index = sortedDays.length - 1; index > 0; index--) {
    if (daysBetween(sortedDays[index - 1], sortedDays[index]) !== 1) break;
    count++;
  }
  return count;
}

function assignments(points: readonly StatisticsPoint[]): AssignmentStatistics[] {
  const byName = new Map<string | null, OutcomeCounts>();
  for (const point of points) {
    const name = point.tester ?? UNKNOWN_PERSON;
    const counts = byName.get(name) ?? emptyOutcomeCounts();
    counts[outcomeCategory(point.currentOutcome)] += 1;
    byName.set(name, counts);
  }
  return [...byName].map(([name, counts]) => ({ name, counts, total: sum(counts) }))
    .sort((left, right) => right.counts.notRun - left.counts.notRun || right.total - left.total || compareNames(left.name, right.name));
}

function transitions(input: InsightInput, limit: number): TestInsights['transitions'] {
  const firstDay = input.days[0];
  const items: Transition[] = [];
  for (const point of input.points) {
    let previous: OutcomeCategory | null = null;
    for (const result of input.resultsByPoint.get(point.pointId) ?? []) {
      if (result.category !== 'passed' && result.category !== 'failed') continue;
      const kind = previous === 'passed' && result.category === 'failed' ? 'regression' : previous === 'failed' && result.category === 'passed' ? 'fix' : null;
      if (kind && result.day >= firstDay) items.push({
        kind, pointId: point.pointId, workItemId: point.workItemId, title: titleOf(input.testCases, point.workItemId),
        configurationName: point.configurationName, day: result.day, runBy: result.runBy ?? null
      });
      previous = result.category;
    }
  }
  items.sort((left, right) => right.day.localeCompare(left.day) || left.workItemId - right.workItemId || left.pointId - right.pointId);
  return {
    regressions: items.filter(item => item.kind === 'regression').length,
    fixes: items.filter(item => item.kind === 'fix').length,
    items: items.slice(0, limit)
  };
}

function burndown(input: InsightInput): TestInsights['burndown'] {
  const target = input.burndownTarget && DAY_KEY.test(input.burndownTarget) ? input.burndownTarget : null;
  const start = input.openPerDay[0] ?? 0;
  const span = target ? daysBetween(input.days[0], target) : 0;
  return {
    target,
    days: input.days.map((day, index) => ({
      day,
      open: input.openPerDay[index] ?? 0,
      // Straight line from the open points on the first day to zero on the due day.
      ideal: target && span > 0 ? Math.max(0, (start * (span - daysBetween(input.days[0], day))) / span) : null
    }))
  };
}

function byPriority(points: readonly StatisticsPoint[], testCases: Readonly<Record<string, StatisticsTestCase>>): GroupedOutcomeCounts[] {
  const groups = new Map<string, GroupedOutcomeCounts>();
  for (const point of points) {
    const priority = testCases[String(point.workItemId)]?.priority ?? null;
    const key = priority === null ? 'none' : String(priority);
    const group = groups.get(key) ?? { key, label: priority === null ? 'Ohne Priorität' : `Priorität ${priority}`, counts: emptyOutcomeCounts() };
    group.counts[outcomeCategory(point.currentOutcome)] += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => (left.key === 'none' ? 1 : 0) - (right.key === 'none' ? 1 : 0) || left.key.localeCompare(right.key));
}

function byConfiguration(points: readonly StatisticsPoint[]): GroupedOutcomeCounts[] {
  const groups = new Map<string, GroupedOutcomeCounts>();
  for (const point of points) {
    const key = point.configurationId === null ? 'none' : String(point.configurationId);
    const label = point.configurationName ?? (point.configurationId === null ? 'Ohne Konfiguration' : `#${point.configurationId}`);
    const group = groups.get(key) ?? { key, label, counts: emptyOutcomeCounts() };
    group.counts[outcomeCategory(point.currentOutcome)] += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => left.label.localeCompare(right.label) || left.key.localeCompare(right.key));
}

function durations(windowResults: readonly WindowResult[], testCases: Readonly<Record<string, StatisticsTestCase>>, limit: number): DurationStatistics {
  const all: number[] = [];
  const byCase = new Map<number, number[]>();
  for (const { point, result } of windowResults) {
    if (typeof result.durationMs !== 'number') continue;
    all.push(result.durationMs);
    byCase.set(point.workItemId, [...(byCase.get(point.workItemId) ?? []), result.durationMs]);
  }
  const slowest = [...byCase].map(([workItemId, values]) => ({ workItemId, title: titleOf(testCases, workItemId), medianMs: median(values)!, runs: values.length }))
    .sort((left, right) => right.medianMs - left.medianMs || left.workItemId - right.workItemId)
    .slice(0, limit);
  return { sampleCount: all.length, medianMs: median(all), totalMs: all.reduce((total, value) => total + value, 0), slowest };
}

function titleOf(testCases: Readonly<Record<string, StatisticsTestCase>>, workItemId: number): string {
  return testCases[String(workItemId)]?.title ?? `#${workItemId}`;
}

function sum(counts: OutcomeCounts): number {
  return counts.notRun + counts.passed + counts.failed + counts.notApplicable + counts.other;
}

/** Named people first, alphabetically; the unknown bucket last. */
function compareNames(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left.localeCompare(right, 'de');
}
