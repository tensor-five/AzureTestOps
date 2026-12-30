import type { LoadActiveSetSnapshotDeps } from '../../application/use-cases/load-active-set-snapshot.use-case.js';
import type { MatrixWriteHttpMetrics } from '../../shared/azure-devops/matrix-write-http-metrics.js';
import { createMatrixReadHttpClient } from '../../shared/azure-devops/matrix-read-http-client.js';
import type { MatrixReadDiagnostics } from '../../shared/diagnostics/matrix-read-diagnostics.js';
import type { MatrixReadDeps } from "../../application/use-cases/load-release-matrix.use-case.js";
import { AzureTestExecutionAdapter } from "../../adapters/azure-devops/test-management/azure-test-execution.adapter.js";
import type { TestExecutionPort } from "../../application/ports/test-execution.port.js";
import type { TestPointResetPort } from '../../application/ports/test-point-reset.port.js';
import type { TestCaseTagsPort } from '../../application/ports/test-case-tags.port.js';
import { AzureTestCaseTagsAdapter } from '../../adapters/azure-devops/test-management/azure-test-case-tags.adapter.js';
import type { TestOutcomeReadPort } from '../../application/ports/test-outcome-read.port.js';
import { AzureTestOutcomeReadAdapter } from '../../adapters/azure-devops/test-management/azure-test-outcome-read.adapter.js';
import { AzureTestPointResetAdapter } from '../../adapters/azure-devops/test-management/azure-test-point-reset.adapter.js';
import os from "node:os";
import path from "node:path";

import { AzureCliPreflightAdapter } from "../../adapters/azure-devops/auth/azure-cli-preflight.adapter.js";
import { AzureSavedQueryAdapter } from "../../adapters/azure-devops/queries/azure-saved-query.adapter.js";
import { AzureTestCatalogAdapter } from "../../adapters/azure-devops/test-management/azure-test-catalog.adapter.js";
import { AzureTestManagementAdapter } from "../../adapters/azure-devops/test-management/azure-test-management.adapter.js";
import { WorkItemBackedTestCaseHydrationAdapter } from "../../adapters/azure-devops/test-management/work-item-backed-test-case-hydration.adapter.js";
import { AzureRelationAdapter } from "../../adapters/azure-devops/work-items/azure-relation.adapter.js";
import { AzureWorkItemHydrationAdapter } from "../../adapters/azure-devops/work-items/azure-work-item-hydration.adapter.js";
import { LowdbAdoContextAdapter } from "../../adapters/persistence/settings/lowdb-ado-context.adapter.js";
import { LowdbUserPreferencesAdapter } from "../../adapters/persistence/settings/lowdb-user-preferences.adapter.js";
import { LowdbSetRepository } from "../../adapters/persistence/settings/set-repository.adapter.js";
import type { AdoContextPort } from "../../application/ports/ado-context.port.js";
import type { AuthPreflightPort } from "../../application/ports/auth-preflight.port.js";
import type { RelationPort } from "../../application/ports/relation.port.js";
import type { SavedQueryPort } from "../../application/ports/saved-query.port.js";
import type { SetRepositoryPort } from "../../application/ports/set-repository.port.js";
import type { TestCaseHydrationPort } from "../../application/ports/test-case-hydration.port.js";
import type { TestCatalogPort } from "../../application/ports/test-catalog.port.js";
import type { TestManagementReadPort } from "../../application/ports/test-management.port.js";
import type { UserPreferencesPort } from "../../application/ports/user-preferences.port.js";
import type { WorkItemHydrationPort } from "../../application/ports/work-item-hydration.port.js";
import { AzureCliTokenProvider } from "../../shared/azure-devops/azure-cli-token-provider.js";
import { FetchAzureRestClient } from "../../shared/azure-devops/fetch-azure-rest-client.js";
import { buildAdoBaseUrl, type AzureRestHttpClient } from "../../shared/azure-devops/azure-rest-client.js";
import { InMemoryTestResultHistoryAdapter } from '../../adapters/persistence/memory/in-memory-test-result-history.adapter.js';
import { InMemorySharedReadStore, type SharedReadOptions } from '../../adapters/persistence/memory/in-memory-shared-read-store.js';
import type { SharedRead } from '../../application/ports/shared-read.port.js';
import { createThrottledAzureClient, readConcurrencyFromEnv } from '../../shared/azure-devops/throttled-azure-client.js';
import { historyInvalidatingTestWrites } from '../../adapters/persistence/memory/history-invalidating-test-writes.js';

/** Returns true when older shared data was used; the caller then retries once with new services. */
export type SharedStructure = { discardSharedStructure?: () => boolean };

export type AdoRuntime = {
  /** With `sharedRead` the reads join the data set shared by all views; without it they stay isolated. */
  snapshotServices?(context: {organization: string; project: string}, signal: AbortSignal, diagnostics?: MatrixReadDiagnostics, sharedRead?: SharedRead): Pick<LoadActiveSetSnapshotDeps,
    'testManagement' | 'testResultHistory' | 'testCaseHydration' | 'workItemHydration' | 'savedQuery' | 'readFreshness'> & SharedStructure;
  /**
   * The active organization/project the rest of the runtime should use.
   * Resolved lazily on each call so a context change at runtime takes effect
   * without restarting the server.
   */
  resolveContext(): Promise<{ organization: string; project: string }>;
  /** Fences the shared execution data for a whole write operation, including its confirmation. Pass the created run when finishing. */
  beginTestWrite?(context: {organization: string; project: string}, planId: number): (runId?: number | null) => void;
  testManagement(): Promise<TestManagementReadPort>;
  testCatalog(): Promise<TestCatalogPort>;
  workItemHydration(): Promise<WorkItemHydrationPort>;
  testCaseHydration(): Promise<TestCaseHydrationPort>;
  savedQuery(): Promise<SavedQueryPort>;
  relations(): Promise<RelationPort>;
  matrixServices?(context: {organization: string; project: string}, options?: { signal?: AbortSignal; diagnostics?: MatrixReadDiagnostics; writeMetrics?: MatrixWriteHttpMetrics; sharedRead?: SharedRead }): MatrixReadDeps & SharedStructure & {execution: TestExecutionPort; pointReset?: TestPointResetPort; outcomeRead?: TestOutcomeReadPort; caseTags?: TestCaseTagsPort};
};

export type RuntimeOptions = {
  /** Override `~/.azure-testops/user-preferences.json`. */
  userPreferencesFilePath?: string;
  /** Local user identity used to scope lowdb preferences. */
  localUserId?: string;
  /** Inject a stub HTTP client for tests. */
  httpClient?: AzureRestHttpClient;
};

export type Runtime = {
  preflight: AuthPreflightPort;
  userPreferences: UserPreferencesPort;
  setRepository: SetRepositoryPort;
  adoContext: AdoContextPort;
  ado: AdoRuntime;
};

const ADO_DIR_NAME = ".azure-testops";

/**
 * Composition root for the local server. Wires lowdb persistence, the auth
 * preflight adapter, and a memoizing factory of Azure adapters scoped to the
 * currently configured ADO context.
 *
 * Adapter creation is lazy and cached per (organization, project) tuple so
 * configuring or switching a tenant does not leak per-call connections.
 */
export function buildRuntime(options: RuntimeOptions = {}): Runtime {
  const userPreferencesFilePath =
    options.userPreferencesFilePath ?? path.join(os.homedir(), ADO_DIR_NAME, "user-preferences.json");
  const localUserId = options.localUserId ?? "local-user";

  const userPreferences = new LowdbUserPreferencesAdapter(userPreferencesFilePath, localUserId);
  const setRepository = new LowdbSetRepository({ preferences: userPreferences });
  const adoContext = new LowdbAdoContextAdapter(userPreferences);
  const preflight = new AzureCliPreflightAdapter();

  const httpClient = options.httpClient ?? buildDefaultHttpClient();
  const testResultHistory = new InMemoryTestResultHistoryAdapter();
  const sharedReads = new InMemorySharedReadStore();
  const share = (contextKey: string, read: SharedRead | undefined, options: Omit<SharedReadOptions, 'read'>) =>
    read ? sharedReads.forRequest(contextKey, { ...options, read }) : null;

  let cached: { key: string; bundle: ResolvedAdoBundle } | null = null;

  const resolveContext = async (): Promise<{ organization: string; project: string }> => {
    const context = await adoContext.getContext();
    if (!context) {
      throw new AdoContextNotConfiguredError();
    }
    return context;
  };

  const resolveBundle = async (): Promise<ResolvedAdoBundle> => {
    const context = await resolveContext();
    const key = `${context.organization}::${context.project}`;
    if (cached && cached.key === key) {
      return cached.bundle;
    }
    const workItemHydration = new AzureWorkItemHydrationAdapter(httpClient, context);
    const bundle: ResolvedAdoBundle = {
      testManagement: new AzureTestManagementAdapter(httpClient, context),
      testCatalog: new AzureTestCatalogAdapter(httpClient, context),
      workItemHydration,
      testCaseHydration: new WorkItemBackedTestCaseHydrationAdapter(workItemHydration),
      savedQuery: new AzureSavedQueryAdapter(httpClient, context),
      relations: fencedRelations(new AzureRelationAdapter(httpClient, context), ids => sharedReads.beginRelationWrite(ids))
    };
    cached = { key, bundle };
    return bundle;
  };

  const ado: AdoRuntime = {
    resolveContext,
    beginTestWrite: (context, planId) => {
      const contextKey = buildAdoBaseUrl(context).toLowerCase();
      const finishHistory = testResultHistory.beginWrite(contextKey, planId);
      const finish = sharedReads.beginTestWrite(contextKey, planId);
      return runId => {
        finishHistory();
        finish();
        if (runId) sharedReads.beginTestWrite(contextKey, planId, runId)();
      };
    },
    snapshotServices: (context, signal, diagnostics, sharedRead) => {
      const readClient = createMatrixReadHttpClient(httpClient, {signal, diagnostics});
      const contextKey = buildAdoBaseUrl(context).toLowerCase();
      const shared = share(contextKey, sharedRead, { signal, diagnostics });
      const testManagement = new AzureTestManagementAdapter(readClient, context);
      const azureWorkItems = new AzureWorkItemHydrationAdapter(readClient, context);
      const savedQuery = new AzureSavedQueryAdapter(readClient, context);
      const workItemHydration = shared?.workItemHydration(azureWorkItems) ?? azureWorkItems;
      return {testManagement: shared?.testManagement(testManagement) ?? testManagement,
        // A preview takes any results already loaded; the 60 second history only speeds up current reads.
        ...(sharedRead?.preview ? {} : { testResultHistory: testResultHistory.forContext(contextKey, diagnostics, shared?.resultHistory) }),
        workItemHydration,
        testCaseHydration: new WorkItemBackedTestCaseHydrationAdapter(workItemHydration),
        savedQuery: shared?.savedQuery(savedQuery) ?? savedQuery,
        ...(shared ? { readFreshness: shared.readFreshness, discardSharedStructure: shared.discardSharedStructure } : {})};
    },
    matrixServices: (context, options) => {
      const writeClient = options?.writeMetrics ? options.writeMetrics.wrap(httpClient) : httpClient;
      const readClient = options && !options.writeMetrics ? createMatrixReadHttpClient(httpClient, options) : writeClient;
      const contextKey = buildAdoBaseUrl(context).toLowerCase();
      const writes = historyInvalidatingTestWrites(new AzureTestExecutionAdapter(writeClient, context),
        new AzureTestPointResetAdapter(writeClient, context), (planId, runId) => {
          const finishHistory = testResultHistory.beginWrite(contextKey, planId);
          const finishShared = sharedReads.beginTestWrite(contextKey, planId, runId);
          return () => { finishHistory(); finishShared(); };
        });
      const shared = share(contextKey, options?.sharedRead, { signal: options?.signal, diagnostics: options?.diagnostics });
      const testManagement = new AzureTestManagementAdapter(readClient, context);
      const testCatalog = new AzureTestCatalogAdapter(readClient, context);
      const workItems = new AzureWorkItemHydrationAdapter(readClient, context);
      return {
        testManagement: shared?.testManagement(testManagement) ?? testManagement,
        ...(options?.sharedRead?.preview ? {} : { testResultHistory: testResultHistory.forContext(contextKey, options?.diagnostics, shared?.resultHistory) }),
        testCatalog: shared?.testCatalog(testCatalog) ?? testCatalog,
        caseTags: new AzureTestCaseTagsAdapter(readClient, context),
        testCaseHydration: new WorkItemBackedTestCaseHydrationAdapter(shared?.workItemHydration(workItems) ?? workItems),
        ...(shared ? { readFreshness: shared.readFreshness, discardSharedStructure: shared.discardSharedStructure } : {}),
        execution: writes.execution,
        outcomeRead: new AzureTestOutcomeReadAdapter(readClient, context),
        pointReset: writes.pointReset
      };
    },
    testManagement: async () => (await resolveBundle()).testManagement,
    testCatalog: async () => (await resolveBundle()).testCatalog,
    workItemHydration: async () => (await resolveBundle()).workItemHydration,
    testCaseHydration: async () => (await resolveBundle()).testCaseHydration,
    savedQuery: async () => (await resolveBundle()).savedQuery,
    relations: async () => (await resolveBundle()).relations
  };

  return {
    preflight,
    userPreferences,
    setRepository,
    adoContext,
    ado
  };
}

/** Drops both linked work items from the shared data before and after a relation write, even an uncertain one. */
function fencedRelations(relations: RelationPort, beginWrite: (ids: readonly number[]) => () => void): RelationPort {
  const attempt = async (link: Parameters<RelationPort['addRelation']>[0], write: () => Promise<void>): Promise<void> => {
    const finish = beginWrite([link.sourceWorkItemId, link.targetWorkItemId]);
    try { await write(); } finally { finish(); }
  };
  return {
    addRelation: link => attempt(link, () => relations.addRelation(link)),
    removeRelation: link => attempt(link, () => relations.removeRelation(link))
  };
}

type ResolvedAdoBundle = {
  testManagement: TestManagementReadPort;
  testCatalog: TestCatalogPort;
  workItemHydration: WorkItemHydrationPort;
  testCaseHydration: TestCaseHydrationPort;
  savedQuery: SavedQueryPort;
  relations: RelationPort;
};

function buildDefaultHttpClient(): AzureRestHttpClient {
  const tokenProvider = new AzureCliTokenProvider();
  return createThrottledAzureClient(new FetchAzureRestClient({
    bearer: () => tokenProvider.getAccessToken().then(({ accessToken }) => ({ accessToken })),
    pat: () => process.env.ADO_PAT ?? process.env.AZURE_DEVOPS_EXT_PAT ?? null
  }), { maxConcurrentReads: readConcurrencyFromEnv(process.env.ADO_READ_CONCURRENCY) });
}

export class AdoContextNotConfiguredError extends Error {
  public readonly code = "ADO_CONTEXT_NOT_CONFIGURED";
  public constructor() {
    super("Azure DevOps context (organization / project) is not configured.");
    this.name = "AdoContextNotConfiguredError";
  }
}
