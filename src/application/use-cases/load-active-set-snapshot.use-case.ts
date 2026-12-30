import { settleOutcomeReads } from './matrix-outcome-target.js';
import type { Set } from "../../domain/sets/set.js";
import type { ActiveSetSnapshot } from "../dto/active-set-snapshot.dto.js";
import type { AdoContextPort } from "../ports/ado-context.port.js";
import type { SavedQueryPort } from "../ports/saved-query.port.js";
import type { SetRepositoryPort } from "../ports/set-repository.port.js";
import type { TestCaseHydrationPort } from "../ports/test-case-hydration.port.js";
import type { TestManagementReadPort } from "../ports/test-management.port.js";
import type { TestResultHistoryPort } from '../ports/test-result-history.port.js';
import type { DataFreshness } from '../dto/data-freshness.dto.js';
import { combineDataFreshness } from '../services/data-freshness.js';
import type { WorkItemHydrationPort } from "../ports/work-item-hydration.port.js";

import { loadTestCaseProjections } from "./load-test-case-projections.use-case.js";
import { runSavedQuery } from "./run-saved-query.use-case.js";

export type SnapshotProgressStage =
  | "context"
  | "test-cases"
  | "saved-query"
  | "aggregate"
  | "done";

export type SnapshotProgressEvent = {
  stage: SnapshotProgressStage;
  done: number;
  total: number;
  message?: string;
};

export type LoadActiveSetSnapshotInput = {
  /** Immutable read configuration already resolved by the server composition. */
  resolvedSet?: Set;
  /**
   * Override the active set. When omitted, the repository's active id is used;
   * the use case throws if neither is available.
   */
  setId?: string;
};

export type LoadActiveSetSnapshotDeps = {
  setRepository: SetRepositoryPort;
  testManagement: TestManagementReadPort;
  testResultHistory?: TestResultHistoryPort;
  testCaseHydration: TestCaseHydrationPort;
  workItemHydration: WorkItemHydrationPort;
  savedQuery: SavedQueryPort;
  /** Age of data taken from other views; set by the shared read composition. */
  readFreshness?: () => DataFreshness | undefined;
  /** Optional fail-fast guard: throws when ADO context is not yet configured. */
  adoContext?: AdoContextPort;
  /** Forwarded to the underlying projections fan-out. Defaults to 8. */
  concurrency?: number;
  signal?: AbortSignal;
  /** Injectable clock for deterministic tests. Defaults to `() => new Date()`. */
  now?: () => Date;
  /** Optional progress sink — called once per major load stage. */
  onProgress?: (event: SnapshotProgressEvent) => void;
};

/**
 * Composes Phase 2 (Test Management projections) and Phase 3 (Saved Query +
 * hydrated work items) into a single {@link ActiveSetSnapshot} for the active
 * Set. The snapshot is the read-side input for the RelationsView UI.
 *
 * Numeric parsing of `planId` / `rootSuiteId` happens here (one place, not in
 * every adapter), so the persistence layer can stay string-typed.
 *
 * Progress events fire at the boundary of each major load stage. They are not
 * granular per HTTP call — that level of detail would tightly couple the use
 * case to adapter internals; the SSE consumer is happy with stage labels.
 */
export async function loadActiveSetSnapshot(
  input: LoadActiveSetSnapshotInput,
  deps: LoadActiveSetSnapshotDeps
): Promise<ActiveSetSnapshot> {
  deps.signal?.throwIfAborted();
  const startedAt = (deps.now ?? (() => new Date()))().toISOString();
  const onProgress = deps.onProgress ?? noopProgress;

  onProgress({ stage: "context", done: 0, total: 1 });
  if (deps.adoContext) {
    const context = await deps.adoContext.getContext();
    if (!context) {
      throw new AdoContextMissingError();
    }
  }
  const set = input.resolvedSet ?? await resolveSet(input.setId, deps.setRepository);
  onProgress({ stage: "context", done: 1, total: 1, message: set.name });

  const planId = parsePositiveInt(set.planId, "planId", set.id);
  const rootSuiteId = parsePositiveInt(set.rootSuiteId, "rootSuiteId", set.id);

  onProgress({ stage: "test-cases", done: 0, total: 1 });
  onProgress({ stage: "saved-query", done: 0, total: 1 });

  const [testCaseLoad, queryRun] = await settleOutcomeReads([
    loadTestCaseProjections(
      { planId, rootSuiteId },
      {
        testManagement: deps.testManagement,
        testResultHistory: deps.testResultHistory,
        testCaseHydration: deps.testCaseHydration,
        concurrency: deps.concurrency, signal: deps.signal
      }
    ).then((result) => {
      onProgress({
        stage: "test-cases",
        done: 1,
        total: 1,
        message: `${result.projections.length} test cases`
      });
      return result;
    }),
    runSavedQuery(
      { queryId: set.queryId },
      {
        savedQuery: deps.savedQuery,
        workItemHydration: deps.workItemHydration
      }
    ).then((result) => {
      onProgress({
        stage: "saved-query",
        done: 1,
        total: 1,
        message: `${result.workItems.length} work items`
      });
      return result;
    })
  ] as const);
  deps.signal?.throwIfAborted();

  onProgress({ stage: "aggregate", done: 1, total: 1 });

  const now = (deps.now ?? (() => new Date()))();
  const snapshot: ActiveSetSnapshot = {
    set,
    suiteTree: testCaseLoad.suiteTree,
    projections: testCaseLoad.projections,
    workItemsFromQuery: queryRun.workItems,
    loadedAt: now.toISOString(),
    freshness: combineDataFreshness(startedAt, [testCaseLoad.freshness, deps.readFreshness?.()])
  };

  onProgress({ stage: "done", done: 1, total: 1 });
  return snapshot;
}

async function resolveSet(
  requestedId: string | undefined,
  repository: SetRepositoryPort
): Promise<Set> {
  const id = (requestedId ?? (await repository.getActiveId()))?.trim();
  if (!id) {
    throw new NoActiveSetError();
  }
  const set = await repository.getById(id);
  if (!set) {
    throw new SetNotFoundError(id);
  }
  return set;
}

function parsePositiveInt(value: string, field: "planId" | "rootSuiteId", setId: string): number {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new InvalidSetIdentifierError(setId, field, value);
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new InvalidSetIdentifierError(setId, field, value);
  }
  return parsed;
}

const noopProgress = (_event: SnapshotProgressEvent): void => {};

export class AdoContextMissingError extends Error {
  public readonly code = "ADO_CONTEXT_MISSING";
  public constructor() {
    super("Azure DevOps context (organization / project) is not configured.");
    this.name = "AdoContextMissingError";
  }
}

export class NoActiveSetError extends Error {
  public readonly code = "NO_ACTIVE_SET";
  public constructor() {
    super("No active Set selected and no setId provided.");
    this.name = "NoActiveSetError";
  }
}

export class SetNotFoundError extends Error {
  public readonly code = "SET_NOT_FOUND";
  public constructor(public readonly setId: string) {
    super(`Set "${setId}" not found.`);
    this.name = "SetNotFoundError";
  }
}

export class InvalidSetIdentifierError extends Error {
  public readonly code = "INVALID_SET_IDENTIFIER";
  public constructor(
    public readonly setId: string,
    public readonly field: "planId" | "rootSuiteId",
    public readonly value: string
  ) {
    super(`Set "${setId}" has an invalid ${field}: ${JSON.stringify(value)}.`);
    this.name = "InvalidSetIdentifierError";
  }
}
