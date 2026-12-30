import type { DataFreshness } from '../../../application/dto/data-freshness.dto.js';
import type { SharedResultHistory } from './in-memory-test-result-history.adapter.js';
import type { SavedQueryPort } from '../../../application/ports/saved-query.port.js';
import type { SharedRead } from '../../../application/ports/shared-read.port.js';
import type { TestCatalogPort } from '../../../application/ports/test-catalog.port.js';
import type { TestManagementReadPort } from '../../../application/ports/test-management.port.js';
import type { WorkItemHydrationPort } from '../../../application/ports/work-item-hydration.port.js';
import type { WorkItem } from '../../../domain/work-items/work-item.js';
import type { ViewReadDiagnostics } from '../../../shared/diagnostics/view-read-diagnostics.js';

/** `finished.at` is the store sequence when Azure had answered; copies of a stamp share it. */
type Stamp = { sequence: number; readAt: number; finished: { at?: number } };
type Loaded = Stamp & { value: unknown; weight: number };
type Pending = Stamp & { promise: Promise<unknown> };
type Entry = { contextKey: string; resource: Resource; planId?: number; id?: number; loaded?: Loaded; pending?: Pending };
type Resource = 'tree' | 'cases' | 'points' | 'runs' | 'results' | 'query' | 'catalog' | 'work-item';
type Target = { resource: Resource; planId?: number; id?: number; detail?: string | number };
type Options = { now?: () => number; maxWeight?: number };
export type SharedReadOptions = { read: SharedRead; signal?: AbortSignal; diagnostics?: ViewReadDiagnostics };

/** Items (test results, points, work items …) kept across all contexts. */
const DEFAULT_MAX_WEIGHT = 400_000;
const MAX_REFRESH_IDS = 64;

/**
 * Runtime-only data set shared by all views, so one load serves every screen.
 *
 * Entries have no expiry: views show the source age, and an explicit refresh replaces them.
 * Every read is stamped with a sequence number when it starts. A request accepts only reads
 * started since its refresh id first appeared; a preview accepts any. Running reads are joined, but
 * stay owned by the request that started them: when that one is aborted, joiners read for themselves.
 */
export class InMemorySharedReadStore {
  private readonly entries = new Map<string, Entry>();
  /** Sequence at which each refresh began. Unknown ids simply start a new refresh. */
  private readonly refreshes = new Map<string, number>();
  private latestRefresh = 0;
  private sequence = 0;
  private weight = 0;
  private readonly now: () => number;
  private readonly maxWeight: number;

  public constructor(options: Options = {}) {
    this.now = options.now ?? Date.now;
    this.maxWeight = Math.max(0, options.maxWeight ?? DEFAULT_MAX_WEIGHT);
  }

  public forRequest(contextKey: string, options: SharedReadOptions): SharedReadRequest {
    return new SharedReadRequest(this, contextKey, options, this.refreshStart(options.read.refreshId), this.now());
  }

  private refreshStart(refreshId: string): number {
    const sequence = this.refreshes.get(refreshId) ?? (this.latestRefresh = ++this.sequence);
    this.refreshes.delete(refreshId);
    this.refreshes.set(refreshId, sequence);
    if (this.refreshes.size > MAX_REFRESH_IDS) this.refreshes.delete(this.refreshes.keys().next().value!);
    return sequence;
  }

  /**
   * Drops execution state before and after a write attempt. Results of other runs stay valid:
   * a write only ever creates a new run or changes the named one.
   */
  public beginTestWrite(contextKey: string, planId?: number, runId?: number): () => void {
    return this.fence(entry => entry.contextKey === contextKey && (
      ((entry.resource === 'points' || entry.resource === 'runs') && (planId === undefined || entry.planId === planId))
      || (entry.resource === 'results' && entry.id === runId)));
  }

  /** Forces suites, memberships, points, run lists and query results to be read together again. Run results stay valid. */
  public discardStructure(contextKey: string, planIds: ReadonlySet<number>, queryKeys: ReadonlySet<string>): void {
    this.fence((entry, key) => queryKeys.has(key)
      || (entry.contextKey === contextKey && entry.planId !== undefined && planIds.has(entry.planId)));
  }

  /** Relations are written through the global context; the ids are dropped in every context. */
  public beginRelationWrite(workItemIds: readonly number[]): () => void {
    return this.fence(entry => entry.resource === 'work-item' && workItemIds.includes(entry.id!));
  }

  /** @internal Newest acceptable value or running read. */
  public find(key: string, after: number): { loaded?: Loaded; pending?: Pending } {
    const entry = this.entries.get(key);
    if (!entry) return {};
    this.entries.delete(key);
    this.entries.set(key, entry);
    return {
      ...(entry.loaded && entry.loaded.sequence > after ? { loaded: entry.loaded } : {}),
      ...(entry.pending && entry.pending.sequence > after ? { pending: entry.pending } : {})
    };
  }

  /** @internal Sequence of the latest started read or refresh. */
  public get position(): number { return this.sequence; }

  /**
   * @internal Data the result history revalidated keeps its original age and is only as current as the
   * run list that confirmed it, so a refresh started after that list does not accept it.
   */
  public adopt(key: string, contextKey: string, target: Target, value: unknown, readAt: number, confirmedBy: number): void {
    if ((this.entries.get(key)?.loaded?.sequence ?? 0) >= confirmedBy) return;
    const entry = this.entries.get(key) ?? { contextKey, resource: target.resource, planId: target.planId, id: target.id };
    this.entries.set(key, entry);
    this.store(key, entry, { sequence: confirmedBy, readAt, finished: { at: confirmedBy }, value, weight: weightOf(value) });
  }

  /** @internal Publishes a running read. An `undefined` value means "not returned by Azure" and is never kept. */
  public start<T>(key: string, contextKey: string, target: Target, read: () => Promise<T>, started?: (stamp: Stamp) => void): Promise<T> {
    const entry = this.entries.get(key) ?? { contextKey, resource: target.resource, planId: target.planId, id: target.id };
    const stamp: Stamp = { sequence: ++this.sequence, readAt: this.now(), finished: {} };
    started?.(stamp);
    const promise = read();
    const pending: Pending = { ...stamp, promise };
    entry.pending = pending;
    this.entries.set(key, entry);
    const settle = (value: unknown, succeeded: boolean) => {
      stamp.finished.at = this.sequence;
      if (entry.pending === pending) entry.pending = undefined;
      // An invalidated entry is no longer in the map, so a read that began before a write cannot return.
      if (this.entries.get(key) !== entry) return;
      if (succeeded && (!entry.loaded || entry.loaded.sequence < stamp.sequence)) {
        if (value !== undefined) this.store(key, entry, { ...stamp, value, weight: weightOf(value) });
        else this.unload(entry);
      }
      if (!entry.loaded && !entry.pending) this.entries.delete(key);
    };
    promise.then(value => settle(value, true), () => settle(undefined, false));
    return promise;
  }

  /**
   * Above the limit, data from before the latest refresh goes first, least recently used first. If that is
   * not enough the new value is not kept: evicting current data in reading order would leave no reuse at all.
   */
  private store(key: string, entry: Entry, loaded: Loaded): void {
    this.unload(entry);
    if (this.weight + loaded.weight > this.maxWeight) {
      for (const [otherKey, other] of this.entries) {
        if (this.weight + loaded.weight <= this.maxWeight) break;
        if (other !== entry && other.loaded && !other.pending && other.loaded.sequence <= this.latestRefresh) this.remove(otherKey, other);
      }
    }
    if (this.weight + loaded.weight <= this.maxWeight) {
      entry.loaded = loaded;
      this.weight += loaded.weight;
    } else if (!entry.pending) this.entries.delete(key);
  }

  private fence(matches: (entry: Entry, key: string) => boolean): () => void {
    const invalidate = () => { for (const [key, entry] of this.entries) if (matches(entry, key)) this.remove(key, entry); };
    invalidate();
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      invalidate();
    };
  }

  private remove(key: string, entry: Entry): void {
    this.entries.delete(key);
    this.unload(entry);
  }
  private unload(entry: Entry): void {
    this.weight -= entry.loaded?.weight ?? 0;
    entry.loaded = undefined;
  }
}

/** Port decorators for one view request; tracks the age of the shared data that request really used. */
export class SharedReadRequest {
  private oldestReuse: number | null = null;
  private outdated = false;
  private readonly after: number;
  /** Which read of the run list and of each run's results this request really used. */
  private readonly used = new Map<string, Stamp>();
  private readonly plans = new Set<number>();
  private readonly queries = new Set<string>();
  /** Everything up to this sequence existed before this request; unlike timestamps this is exact. */
  private readonly createdAt: number;
  private usedOlder = false;

  public constructor(private readonly store: InMemorySharedReadStore, private readonly contextKey: string,
    private readonly options: SharedReadOptions, private readonly refreshStart: number, private readonly startedAt: number) {
    this.after = options.read.preview ? 0 : refreshStart;
    this.createdAt = store.position;
  }

  /** Undefined while only data read since this request began was used. */
  public readonly readFreshness = (): DataFreshness | undefined => this.oldestReuse === null ? undefined
    : { sourceReadAt: new Date(this.oldestReuse).toISOString(), cacheUsed: true, ...(this.outdated ? { outdated: true } : {}) };

  /** Connects the 60 second result history: it must neither rejuvenate shared results nor hide its own from other views. */
  public readonly resultHistory: SharedResultHistory = {
    source: (planId, runId) => {
      const runs = this.used.get(this.key({ resource: 'runs', planId })), results = this.used.get(this.key({ resource: 'results', id: runId }));
      return runs && results ? { readAt: results.readAt, matchesRunList: results.sequence > (runs.finished.at ?? Infinity) } : undefined;
    },
    reused: (planId, runId, results, readAt) => {
      const target: Target = { resource: 'results', id: runId };
      const runs = this.used.get(this.key({ resource: 'runs', planId }));
      if (runs) this.store.adopt(this.key(target), this.contextKey, target, results, readAt, runs.sequence);
    }
  };

  /**
   * Shared suites or runs may no longer exist in Azure, or miss new ones, so reading only the gaps can fail.
   * Returns whether older shared data was involved and a second attempt with a current structure makes sense.
   */
  public readonly discardSharedStructure = (): boolean => {
    if (!this.usedOlder || this.options.read.preview) return false;
    this.store.discardStructure(this.contextKey, this.plans, this.queries);
    return true;
  };

  public testManagement(source: TestManagementReadPort): TestManagementReadPort {
    return {
      loadSuiteTree: (planId, suiteId) => this.read({ resource: 'tree', planId, detail: suiteId }, () => source.loadSuiteTree(planId, suiteId)),
      listTestCasesInSuite: (planId, suiteId) => this.read({ resource: 'cases', planId, detail: suiteId }, () => source.listTestCasesInSuite(planId, suiteId)),
      loadPointsForSuite: (planId, suiteId) => this.read({ resource: 'points', planId, detail: suiteId }, () => source.loadPointsForSuite(planId, suiteId)),
      listRunsForPlan: (planId, signal) => this.read({ resource: 'runs', planId }, () => source.listRunsForPlan(planId, signal), signal),
      loadResultsForRun: (runId, signal) => this.read({ resource: 'results', id: runId }, () => source.loadResultsForRun(runId, signal), signal)
    };
  }

  public testCatalog(source: TestCatalogPort): TestCatalogPort {
    return {
      listTestPlans: () => source.listTestPlans(),
      listSuitesForPlan: planId => this.read({ resource: 'catalog', planId }, () => source.listSuitesForPlan(planId))
    };
  }

  public savedQuery(source: SavedQueryPort): SavedQueryPort {
    return {
      listSavedQueries: () => source.listSavedQueries(),
      executeQuery: queryId => this.read({ resource: 'query', detail: queryId }, () => source.executeQuery(queryId))
    };
  }

  /** Shared per id, so different id lists of the views still hit the same data; gaps are read in one batch. */
  public workItemHydration(source: WorkItemHydrationPort): WorkItemHydrationPort {
    return {
      hydrateWorkItems: async ids => {
        const unique = [...new Set(ids)];
        const targets = new Map(unique.map(id => [id, { resource: 'work-item' as const, id }]));
        const missing = unique.filter(id => {
          const found = this.store.find(this.key(targets.get(id)!), this.after);
          return !found.loaded && !found.pending;
        });
        const readBatch = (batchIds: readonly number[]) => {
          const batch = batchIds.length > 0 ? source.hydrateWorkItems([...batchIds]) : null;
          return new Map(batch ? batchIds.map(id => [id, this.store.start(this.key(targets.get(id)!), this.contextKey, targets.get(id)!,
            () => batch.then(items => items.get(id)))] as const) : []);
        };
        const started = readBatch(missing);
        // Joined reads may still fail with their owner; collect those gaps for one batch of our own.
        const retry: number[] = [];
        const items = new Map<number, WorkItem>();
        const failed = (settled: readonly PromiseSettledResult<void>[]) => { for (const result of settled) if (result.status === 'rejected') throw result.reason; };
        failed(await Promise.allSettled(unique.map(async id => {
          const own = started.get(id);
          const item = own ? await own : await this.reuse<WorkItem | undefined>(targets.get(id)!, () => { retry.push(id); return Promise.resolve(undefined); });
          if (item) items.set(id, item);
        })));
        failed(await Promise.allSettled([...readBatch(retry)].map(async ([id, read]) => { const item = await read; if (item) items.set(id, item); })));
        this.options.signal?.throwIfAborted();
        // Preserve the requested order, independent of which entries were shared.
        return new Map(unique.flatMap(id => items.has(id) ? [[id, items.get(id)!] as const] : []));
      }
    };
  }

  private async read<T>(target: Target, source: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    this.options.signal?.throwIfAborted();
    signal?.throwIfAborted();
    if (target.planId !== undefined) this.plans.add(target.planId);
    if (target.resource === 'query') this.queries.add(this.key(target));
    const value = await this.reuse(target, () => this.store.start(this.key(target), this.contextKey, target, source, stamp => this.track(target, stamp)));
    this.options.signal?.throwIfAborted();
    signal?.throwIfAborted();
    return value;
  }

  private async reuse<T>(target: Target, source: () => Promise<T>): Promise<T> {
    const { loaded, pending } = this.store.find(this.key(target), this.after);
    if (loaded) return this.take(target, loaded, loaded.value as T);
    if (!pending) return source();
    try {
      return this.take(target, pending, await pending.promise as T);
    } catch {
      // The owner failed or was aborted. This request still needs the data and applies its own retry policy.
      this.options.signal?.throwIfAborted();
      return source();
    }
  }

  private track(target: Target, stamp: Stamp): void {
    if (target.resource === 'runs' || target.resource === 'results') this.used.set(this.key(target), stamp);
  }

  private take<T>(target: Target, stamp: Stamp, value: T): T {
    this.track(target, stamp);
    this.options.diagnostics?.addCount('sharedReads');
    if (stamp.sequence <= this.createdAt) this.usedOlder = true;
    if (stamp.sequence <= this.refreshStart) this.outdated = true;
    if (stamp.readAt < this.startedAt || this.outdated) this.oldestReuse = Math.min(this.oldestReuse ?? stamp.readAt, stamp.readAt);
    return value;
  }

  private key(target: Target): string {
    return JSON.stringify([this.contextKey, target.resource, target.planId ?? null, target.id ?? null, target.detail ?? null]);
  }
}

function weightOf(value: unknown): number { return Array.isArray(value) ? value.length + 1 : 1; }
