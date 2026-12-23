import { sanitizeMatrixConfig, type MatrixConfig } from "../../domain/release-matrix/matrix-config.js";
import { sanitizeStatisticsLayout, type StatisticsLayout } from "../../domain/test-statistics/statistics-layout.js";
import { sanitizeStatisticsPreference, type StatisticsPreference } from "../../domain/test-statistics/statistics-preference.js";
import { sanitizeSetColorRules, type SetColorRulesBySetId } from "./color-rule-preference.js";

export type ThemeModePreference = "system" | "light" | "dark";

/**
 * Persisted layout per Set: item positions on the canvas plus collapsed Test Suite ids.
 * Filled in Phase 6 (RelationsView) — kept generic-record here so Phase 1 can persist
 * the schema envelope without locking the field shape too early.
 *
 * `workItemOrder` is the user-curated ordering of Work Items in the right
 * column (drag-and-drop reorder). Stored as the raw `WorkItem.id` sequence so
 * stale ids dropped from the active set survive a round-trip without
 * silently shifting the ordering of items still in the snapshot.
 *
 * `testCaseOrder` holds the same idea per Test Suite: a map from suite id to
 * an ordered list of `workItemId`s. Reordering is constrained to one suite —
 * the keying mirrors that constraint and keeps stale ids from one suite
 * influencing another.
 */
export type SetLayoutPreference = {
  positions?: Record<string, { x: number; y: number }>;
  collapsedSuites?: string[];
  hideEmptySuites?: boolean;
  workItemOrder?: number[];
  /** Enables free vertical Bug slots for Magic Sort in this set. */
  magicSortAddSpacer?: boolean;
  /** Persisted vertical slot per Bug when free Magic Sort slots are enabled. */
  workItemSpacerPositions?: Record<string, number>;
  /** Compact Stack of Bug references and fixed free Spacer slots. */
  workItemSpacerLayout?: Array<number | null>;
  testCaseOrder?: Record<string, number[]>;
};

export type SetLayoutPreferencesBySetId = Record<string, SetLayoutPreference>;

/**
 * Persisted filter state per Set, split per column. The right column ("Work
 * Items") does not get an `lastOutcomes` axis — outcomes only exist on Test
 * Cases. Empty arrays / blank strings mean "no filter applied" and are
 * normalized away by the sanitizer so the on-disk file stays compact.
 */
export type TestCaseColumnFilterPreference = {
  titleQuery?: string;
  lastOutcomes?: string[];
  states?: string[];
  assignedTo?: string[];
  tags?: string[];
  workItemTypes?: string[];
  relationVisibility?: RelationVisibilityPreference;
};

export type WorkItemColumnFilterPreference = {
  titleQuery?: string;
  states?: string[];
  assignedTo?: string[];
  tags?: string[];
  workItemTypes?: string[];
  relationVisibility?: RelationVisibilityPreference;
  openBugsOnly?: boolean;
};

export type RelationVisibilityPreference = "all" | "linked" | "unlinked";

export type SetFilterPreference = {
  testCases?: TestCaseColumnFilterPreference;
  workItems?: WorkItemColumnFilterPreference;
};

export type SetFiltersBySetId = Record<string, SetFilterPreference>;

export type AdoContextPreference = {
  organization: string;
  project: string;
};

/**
 * A Set bundles a Test Plan + root Suite + Saved Query into one switchable unit.
 * Phase 4 fills in the typed shape; until then the array is sanitized but the
 * inner objects are passed through opaquely.
 */
export type SetPreference = {
  id: string;
  name: string;
  planId: string;
  planName?: string;
  rootSuiteId: string;
  rootSuiteName?: string;
  queryId: string;
  queryName?: string;
  organization?: string;
  project?: string;
};

export type UserPreferences = {
  themeMode?: ThemeModePreference;
  sets?: SetPreference[];
  activeSetId?: string;
  adoContext?: AdoContextPreference;
  setLayouts?: SetLayoutPreferencesBySetId;
  setFilters?: SetFiltersBySetId;
  setColorRules?: SetColorRulesBySetId;
  setReleaseMatrices?: Record<string, MatrixConfig>;
  setStatistics?: Record<string, StatisticsPreference>;
  /** Dashboard widget layout, shared by every set. */
  statisticsLayout?: StatisticsLayout;
  updatedAt?: string;
};

export function sanitizeUserPreferences(value: unknown): UserPreferences {
  if (!isPlainRecord(value)) {
    return {};
  }

  const candidate = value;
  const next: UserPreferences = {};

  if (candidate.themeMode === "system" || candidate.themeMode === "light" || candidate.themeMode === "dark") {
    next.themeMode = candidate.themeMode;
  }

  if (Array.isArray(candidate.sets)) {
    const deduped = new Map<string, SetPreference>();
    candidate.sets.forEach((entry) => {
      const set = sanitizeSetPreference(entry);
      if (set && !deduped.has(set.id)) {
        deduped.set(set.id, set);
      }
    });
    if (deduped.size > 0) {
      next.sets = [...deduped.values()];
    }
  }

  if (typeof candidate.activeSetId === "string") {
    const id = candidate.activeSetId.trim();
    if (id.length > 0) {
      next.activeSetId = id;
    }
  }

  const adoContext = sanitizeAdoContextPreference(candidate.adoContext);
  if (adoContext) {
    next.adoContext = adoContext;
  }

  if (isPlainRecord(candidate.setLayouts)) {
    const sanitized: SetLayoutPreferencesBySetId = {};
    Object.entries(candidate.setLayouts).forEach(([setId, layout]) => {
      const trimmedSetId = setId.trim();
      if (trimmedSetId.length === 0) {
        return;
      }
      const sanitizedLayout = sanitizeSetLayoutPreference(layout);
      if (sanitizedLayout) {
        sanitized[trimmedSetId] = sanitizedLayout;
      }
    });
    if (Object.keys(sanitized).length > 0) {
      next.setLayouts = sanitized;
    }
  }

  if (isPlainRecord(candidate.setFilters)) {
    const sanitized: SetFiltersBySetId = {};
    Object.entries(candidate.setFilters).forEach(([setId, filterState]) => {
      const trimmedSetId = setId.trim();
      if (trimmedSetId.length === 0) {
        return;
      }
      const sanitizedFilter = sanitizeSetFilterPreference(filterState);
      if (sanitizedFilter) {
        sanitized[trimmedSetId] = sanitizedFilter;
      }
    });
    // Preserve an explicitly-empty map so a "clear-last-filter" patch can
    // overwrite the current state instead of being treated as "no change".
    next.setFilters = sanitized;
  }

  if (isPlainRecord(candidate.setColorRules)) {
    const rules: SetColorRulesBySetId = {};
    for (const [id, raw] of Object.entries(candidate.setColorRules)) {
      const value = sanitizeSetColorRules(raw);
      if (id.trim() && value) rules[id.trim()] = value;
    }
    next.setColorRules = rules;
  }

  if (isPlainRecord(candidate.setReleaseMatrices)) {
    const matrices: Record<string, MatrixConfig> = {};
    for (const [id, raw] of Object.entries(candidate.setReleaseMatrices)) {
      const value = sanitizeMatrixConfig(raw);
      if (id.trim() && value) matrices[id.trim()] = value;
    }
    next.setReleaseMatrices = matrices;
  }

  if (isPlainRecord(candidate.setStatistics)) {
    const statistics: Record<string, StatisticsPreference> = {};
    for (const [id, raw] of Object.entries(candidate.setStatistics)) {
      const value = sanitizeStatisticsPreference(raw);
      if (id.trim() && value) statistics[id.trim()] = value;
    }
    next.setStatistics = statistics;
  }

  const statisticsLayout = sanitizeStatisticsLayout(candidate.statisticsLayout);
  if (statisticsLayout) {
    next.statisticsLayout = statisticsLayout;
  }

  if (typeof candidate.updatedAt === "string") {
    next.updatedAt = candidate.updatedAt;
  }

  return next;
}

export function sanitizeSetPreference(value: unknown): SetPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const id = readNonEmptyString(value.id);
  const planId = readNonEmptyString(value.planId);
  const rootSuiteId = readNonEmptyString(value.rootSuiteId);
  const queryId = readNonEmptyString(value.queryId);

  if (!id || !planId || !rootSuiteId || !queryId) {
    return null;
  }

  return {
    id,
    name: readNonEmptyString(value.name) ?? id,
    planId,
    planName: readNonEmptyString(value.planName),
    rootSuiteId,
    rootSuiteName: readNonEmptyString(value.rootSuiteName),
    queryId,
    queryName: readNonEmptyString(value.queryName),
    organization: readNonEmptyString(value.organization),
    project: readNonEmptyString(value.project)
  };
}

export function sanitizeAdoContextPreference(value: unknown): AdoContextPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const organization = readNonEmptyString(value.organization);
  const project = readNonEmptyString(value.project);
  if (!organization || !project) {
    return null;
  }

  return { organization, project };
}

export function sanitizeSetFilterPreference(value: unknown): SetFilterPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const next: SetFilterPreference = {};

  const testCases = sanitizeTestCaseColumnFilter(value.testCases);
  if (testCases) {
    next.testCases = testCases;
  }

  const workItems = sanitizeWorkItemColumnFilter(value.workItems);
  if (workItems) {
    next.workItems = workItems;
  }

  return Object.keys(next).length === 0 ? null : next;
}

function isRelationVisibility(value: unknown): value is RelationVisibilityPreference {
  return value === "all" || value === "linked" || value === "unlinked";
}

function sanitizeTestCaseColumnFilter(
  value: unknown
): TestCaseColumnFilterPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const next: TestCaseColumnFilterPreference = {};
  applyTitleQuery(next, value.titleQuery);
  applyStringList(next, "lastOutcomes", value.lastOutcomes);
  applyStringList(next, "states", value.states);
  applyStringList(next, "assignedTo", value.assignedTo);
  applyStringList(next, "tags", value.tags);
  applyStringList(next, "workItemTypes", value.workItemTypes);
  if (isRelationVisibility(value.relationVisibility)) {
    next.relationVisibility = value.relationVisibility;
  }

  return Object.keys(next).length === 0 ? null : next;
}

function sanitizeWorkItemColumnFilter(
  value: unknown
): WorkItemColumnFilterPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const next: WorkItemColumnFilterPreference = {};
  applyTitleQuery(next, value.titleQuery);
  applyStringList(next, "states", value.states);
  applyStringList(next, "assignedTo", value.assignedTo);
  applyStringList(next, "tags", value.tags);
  applyStringList(next, "workItemTypes", value.workItemTypes);
  if (isRelationVisibility(value.relationVisibility)) {
    next.relationVisibility = value.relationVisibility;
  }
  if (typeof value.openBugsOnly === "boolean") {
    next.openBugsOnly = value.openBugsOnly;
  }

  return Object.keys(next).length === 0 ? null : next;
}

function applyTitleQuery(target: { titleQuery?: string }, raw: unknown): void {
  if (typeof raw !== "string") {
    return;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return;
  }
  target.titleQuery = trimmed;
}

function applyStringList<T extends Record<string, unknown>>(
  target: T,
  key: keyof T,
  raw: unknown
): void {
  if (!Array.isArray(raw)) {
    return;
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") {
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  if (cleaned.length === 0) {
    return;
  }
  (target as Record<string, unknown>)[key as string] = cleaned;
}

function sanitizeSetLayoutPreference(value: unknown): SetLayoutPreference | null {
  if (!isPlainRecord(value)) {
    return null;
  }

  const next: SetLayoutPreference = {};

  if (isPlainRecord(value.positions)) {
    const positions: Record<string, { x: number; y: number }> = {};
    Object.entries(value.positions).forEach(([workItemId, position]) => {
      const trimmedKey = workItemId.trim();
      if (trimmedKey.length === 0 || !isPlainRecord(position)) {
        return;
      }
      const x = readFiniteNumber(position.x);
      const y = readFiniteNumber(position.y);
      if (x === null || y === null) {
        return;
      }
      positions[trimmedKey] = { x, y };
    });
    if (Object.keys(positions).length > 0) {
      next.positions = positions;
    }
  }

  if (Array.isArray(value.collapsedSuites)) {
    const collapsed = [...new Set(value.collapsedSuites)]
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter((entry) => entry.length > 0);
    if (collapsed.length > 0) {
      next.collapsedSuites = collapsed;
    }
  }

  if (typeof value.hideEmptySuites === "boolean") {
    next.hideEmptySuites = value.hideEmptySuites;
  }

  if (Array.isArray(value.workItemOrder)) {
    const seen = new Set<number>();
    const ordered: number[] = [];
    for (const entry of value.workItemOrder) {
      const id = readPositiveInteger(entry);
      if (id === null || seen.has(id)) {
        continue;
      }
      seen.add(id);
      ordered.push(id);
    }
    if (ordered.length > 0) {
      next.workItemOrder = ordered;
    }
  }

  if (typeof value.magicSortAddSpacer === "boolean") {
    next.magicSortAddSpacer = value.magicSortAddSpacer;
  }

  const spacerPositions = sanitizeWorkItemSpacerPositions(value.workItemSpacerPositions);
  if (spacerPositions) {
    next.workItemSpacerPositions = spacerPositions;
  }
  const spacerLayout = sanitizeWorkItemSpacerLayout(value.workItemSpacerLayout);
  if (spacerLayout) next.workItemSpacerLayout = spacerLayout;

  if (isPlainRecord(value.testCaseOrder)) {
    const sanitized: Record<string, number[]> = {};
    Object.entries(value.testCaseOrder).forEach(([rawSuiteId, rawIds]) => {
      const suiteId = typeof rawSuiteId === "string" ? rawSuiteId.trim() : "";
      if (suiteId.length === 0 || !Array.isArray(rawIds)) {
        return;
      }
      const seen = new Set<number>();
      const ordered: number[] = [];
      for (const entry of rawIds) {
        const id = readPositiveInteger(entry);
        if (id === null || seen.has(id)) {
          continue;
        }
        seen.add(id);
        ordered.push(id);
      }
      if (ordered.length > 0) {
        sanitized[suiteId] = ordered;
      }
    });
    if (Object.keys(sanitized).length > 0) {
      next.testCaseOrder = sanitized;
    }
  }

  if (Object.keys(next).length === 0) {
    return null;
  }

  return next;
}

function sanitizeWorkItemSpacerLayout(value: unknown): Array<number | null> | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<number>();
  return value.flatMap((entry) => {
    if (entry === null) return [null];
    const id = readPositiveInteger(entry);
    if (id === null || seen.has(id)) return [];
    seen.add(id);
    return [id];
  });
}

function readPositiveInteger(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  if (!Number.isInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

function sanitizeWorkItemSpacerPositions(value: unknown): Record<string, number> | undefined {
  if (!isPlainRecord(value)) {
    return undefined;
  }
  const next: Record<string, number> = {};
  Object.entries(value).forEach(([rawId, rawPosition]) => {
    const id = rawId.trim();
    const position = typeof rawPosition === "number" && Number.isInteger(rawPosition) && rawPosition >= 0
      ? rawPosition
      : null;
    if (id.length > 0 && position !== null) {
      next[id] = position;
    }
  });
  return Object.keys(next).length > 0 ? next : undefined;
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
