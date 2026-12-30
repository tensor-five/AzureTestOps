import { describe, expect, it, vi } from 'vitest';
import type { SharedRead } from '../../../application/ports/shared-read.port.js';
import type { TestManagementReadPort } from '../../../application/ports/test-management.port.js';
import type { WorkItem } from '../../../domain/work-items/work-item.js';
import { InMemorySharedReadStore } from './in-memory-shared-read-store.js';

const workItem = (id: number, title = `Item ${id}`): WorkItem => ({ id, title, workItemType: 'Bug', state: 'Active', assignedTo: null, tags: [], areaPath: null, priority: null, relatedIds: [] });

function management() {
  return {
    loadSuiteTree: vi.fn(async (_plan: number, id: number) => ({ id, name: 'Root', parentSuiteId: null, path: 'Root', children: [] })),
    listTestCasesInSuite: vi.fn(async () => [1]),
    loadPointsForSuite: vi.fn(async () => []),
    listRunsForPlan: vi.fn(async () => []),
    loadResultsForRun: vi.fn(async (_run: number) => [])
  } satisfies TestManagementReadPort;
}
let refreshes = 0;
const refresh = (): SharedRead => ({ refreshId: `refresh-${++refreshes}` });
const anyAge: SharedRead = { refreshId: 'page', preview: true };
const deferred = <T>() => {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

describe('shared read store', () => {
  it('serves loaded requests without Azure and reports the original source age', async () => {
    let now = Date.parse('2026-12-30T10:00:00Z');
    const store = new InMemorySharedReadStore({ now: () => now });
    const azure = management();
    const first = store.forRequest('org', { read: refresh() });
    await first.testManagement(azure).loadPointsForSuite(1, 2);
    expect(first.readFreshness()).toBeUndefined();
    now += 3_600_000;
    const second = store.forRequest('org', { read: anyAge });
    await second.testManagement(azure).loadPointsForSuite(1, 2);
    expect(azure.loadPointsForSuite).toHaveBeenCalledTimes(1);
    expect(second.readFreshness()).toEqual({ sourceReadAt: '2026-12-30T10:00:00.000Z', cacheUsed: true, outdated: true });
    await second.testManagement(azure).loadPointsForSuite(1, 3);
    await store.forRequest('other', { read: anyAge }).testManagement(azure).loadPointsForSuite(1, 2);
    expect(azure.loadPointsForSuite).toHaveBeenCalledTimes(3);
  });

  it('rereads for a fresh request, which then serves everyone', async () => {
    const store = new InMemorySharedReadStore();
    const azure = management();
    await store.forRequest('org', { read: refresh() }).testManagement(azure).listTestCasesInSuite(1, 2);
    azure.listTestCasesInSuite.mockResolvedValue([1, 2]);
    const second = store.forRequest('org', { read: refresh() });
    expect(await second.testManagement(azure).listTestCasesInSuite(1, 2)).toEqual([1, 2]);
    expect(await second.testManagement(azure).listTestCasesInSuite(1, 2)).toEqual([1, 2]);
    expect(await store.forRequest('org', { read: anyAge }).testManagement(azure).listTestCasesInSuite(1, 2)).toEqual([1, 2]);
    expect(azure.listTestCasesInSuite).toHaveBeenCalledTimes(2);
  });

  it('joins a running read and falls back to its own read when the owner is aborted', async () => {
    const store = new InMemorySharedReadStore();
    const azure = management();
    const running = deferred<never[]>();
    azure.loadResultsForRun.mockReturnValueOnce(running.promise);
    const owner = store.forRequest('org', { read: refresh() }).testManagement(azure).loadResultsForRun(7);
    const joined = store.forRequest('org', { read: anyAge }).testManagement(azure).loadResultsForRun(7);
    await Promise.resolve();
    expect(azure.loadResultsForRun).toHaveBeenCalledTimes(1);
    running.reject(new DOMException('gone', 'AbortError'));
    await expect(owner).rejects.toThrow('gone');
    expect(await joined).toEqual([]);
    expect(azure.loadResultsForRun).toHaveBeenCalledTimes(2);
  });

  it('keeps the previous data when a refresh fails', async () => {
    const store = new InMemorySharedReadStore();
    const azure = management();
    await store.forRequest('org', { read: refresh() }).testManagement(azure).listTestCasesInSuite(1, 2);
    azure.listTestCasesInSuite.mockRejectedValueOnce(new Error('offline'));
    await expect(store.forRequest('org', { read: refresh() }).testManagement(azure).listTestCasesInSuite(1, 2)).rejects.toThrow('offline');
    expect(await store.forRequest('org', { read: anyAge }).testManagement(azure).listTestCasesInSuite(1, 2)).toEqual([1]);
    expect(azure.listTestCasesInSuite).toHaveBeenCalledTimes(2);
  });

  it('drops execution state on test writes, fences running reads and keeps results of other runs', async () => {
    const store = new InMemorySharedReadStore();
    const azure = management();
    const load = async () => {
      const read = store.forRequest('org', { read: anyAge }).testManagement(azure);
      await Promise.all([read.loadPointsForSuite(1, 2), read.listRunsForPlan(1), read.loadResultsForRun(7), read.loadResultsForRun(8), read.listTestCasesInSuite(1, 2)]);
    };
    await load();
    const stale = deferred<never[]>();
    const finish = store.beginTestWrite('org', undefined, 7);
    azure.loadPointsForSuite.mockReturnValueOnce(stale.promise);
    const during = store.forRequest('org', { read: anyAge }).testManagement(azure).loadPointsForSuite(1, 2);
    finish();
    finish();
    stale.resolve([]);
    await during;
    await load();
    expect(azure.loadPointsForSuite).toHaveBeenCalledTimes(3);
    expect(azure.listRunsForPlan).toHaveBeenCalledTimes(2);
    expect(azure.loadResultsForRun.mock.calls.map(call => call[0])).toEqual([7, 8, 7]);
    expect(azure.listTestCasesInSuite).toHaveBeenCalledTimes(1);
    store.beginTestWrite('org', 99)();
    await load();
    expect(azure.loadPointsForSuite).toHaveBeenCalledTimes(3);
  });

  it('shares work items per id, keeps the requested order and never keeps missing items', async () => {
    const store = new InMemorySharedReadStore();
    const hydrateWorkItems = vi.fn(async (ids: number[]) => new Map(ids.filter(id => id !== 9).map(id => [id, workItem(id)])));
    const loaded = () => store.forRequest('org', { read: anyAge }).workItemHydration({ hydrateWorkItems });
    await loaded().hydrateWorkItems([1, 2]);
    expect([...(await loaded().hydrateWorkItems([3, 1, 9, 2])).keys()]).toEqual([3, 1, 2]);
    await loaded().hydrateWorkItems([9, 1]);
    store.beginRelationWrite([1, 3])();
    await loaded().hydrateWorkItems([1, 2, 3]);
    expect(hydrateWorkItems.mock.calls.map(call => call[0])).toEqual([[1, 2], [3, 9], [9], [1, 3]]);
  });

  it('rereads joined work items in one batch when their owner fails', async () => {
    const store = new InMemorySharedReadStore();
    const running = deferred<Map<number, WorkItem>>();
    const owner = store.forRequest('org', { read: refresh() }).workItemHydration({ hydrateWorkItems: () => running.promise }).hydrateWorkItems([1, 2]);
    const hydrateWorkItems = vi.fn(async (ids: number[]) => new Map(ids.map(id => [id, workItem(id)])));
    const joined = store.forRequest('org', { read: anyAge }).workItemHydration({ hydrateWorkItems }).hydrateWorkItems([1, 2, 3]);
    running.reject(new Error('owner failed'));
    await expect(owner).rejects.toThrow('owner failed');
    expect([...(await joined).keys()]).toEqual([1, 2, 3]);
    expect(hydrateWorkItems.mock.calls.map(call => call[0])).toEqual([[3], [1, 2]]);
    // The repeated read is shared as well.
    await store.forRequest('org', { read: anyAge }).workItemHydration({ hydrateWorkItems }).hydrateWorkItems([1, 2, 3]);
    expect(hydrateWorkItems).toHaveBeenCalledTimes(2);
  });

  it('shares query and catalog reads but not the pickers, and respects aborts', async () => {
    const store = new InMemorySharedReadStore();
    const executeQuery = vi.fn(async () => ({ workItemIds: [1], relations: [] }));
    const listSavedQueries = vi.fn(async () => []), listTestPlans = vi.fn(async () => []), listSuitesForPlan = vi.fn(async () => []);
    const request = store.forRequest('org', { read: anyAge });
    const query = request.savedQuery({ executeQuery, listSavedQueries }), catalog = request.testCatalog({ listTestPlans, listSuitesForPlan });
    await query.executeQuery('q'); await query.executeQuery('q');
    expect(executeQuery).toHaveBeenCalledTimes(1);
    await catalog.listSuitesForPlan(1);
    await query.executeQuery('q');
    expect(executeQuery).toHaveBeenCalledTimes(1);
    await query.listSavedQueries(); await query.listSavedQueries();
    await catalog.listTestPlans(); await catalog.listTestPlans();
    expect(listSavedQueries).toHaveBeenCalledTimes(2);
    expect(listTestPlans).toHaveBeenCalledTimes(2);
    const aborted = store.forRequest('org', { read: anyAge, signal: AbortSignal.abort() });
    await expect(aborted.savedQuery({ executeQuery, listSavedQueries }).executeQuery('q')).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('continues an interrupted refresh in another view, accepting nothing older than the refresh', async () => {
    const store = new InMemorySharedReadStore();
    const azure = management();
    const load = (read: SharedRead, run: number) => store.forRequest('org', { read }).testManagement(azure).loadResultsForRun(run);
    await load(refresh(), 1);
    await load(refresh(), 2);
    const clicked = refresh();
    await load(clicked, 1);
    await load(clicked, 1);
    await load(clicked, 2);
    expect(azure.loadResultsForRun.mock.calls.map(call => call[0])).toEqual([1, 2, 1, 2]);
    const preview = store.forRequest('org', { read: { ...clicked, preview: true } });
    await preview.testManagement(azure).loadResultsForRun(1);
    expect(preview.readFreshness()?.outdated).toBeUndefined();
  });

  it('forgets work items a refresh no longer returns', async () => {
    const store = new InMemorySharedReadStore();
    const hydrateWorkItems = vi.fn(async (ids: number[]) => new Map(ids.map(id => [id, workItem(id)])));
    await store.forRequest('org', { read: refresh() }).workItemHydration({ hydrateWorkItems }).hydrateWorkItems([1, 2]);
    hydrateWorkItems.mockImplementation(async () => new Map([[1, workItem(1)]]));
    await store.forRequest('org', { read: refresh() }).workItemHydration({ hydrateWorkItems }).hydrateWorkItems([1, 2]);
    expect([...(await store.forRequest('org', { read: anyAge }).workItemHydration({ hydrateWorkItems }).hydrateWorkItems([1, 2])).keys()]).toEqual([1]);
  });

  it('above its limit drops older data first and otherwise keeps what is current', async () => {
    const store = new InMemorySharedReadStore({ maxWeight: 3 });
    const azure = management();
    const read = async (shared: SharedRead) => { for (const run of [1, 2, 3, 4]) await store.forRequest('org', { read: shared }).testManagement(azure).loadResultsForRun(run); };
    const first = refresh(), second = refresh();
    await read(first);
    await read(first);
    expect(azure.loadResultsForRun).toHaveBeenCalledTimes(5);
    await read(second);
    await read(second);
    expect(azure.loadResultsForRun).toHaveBeenCalledTimes(10);
  });
});
