import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import type { AdoRuntime } from '../../composition/runtime.js';
import type { SetRepositoryPort } from '../../../application/ports/set-repository.port.js';
import { registerTestStatisticsRoute } from './test-statistics-route.js';

const context = { organization: 'org', project: 'proj' };
const set = { id: 'set', name: 'Release', planId: '1', rootSuiteId: '10', queryId: 'q' };

function services() {
  return {
    testManagement: {
      loadSuiteTree: vi.fn(async () => ({ id: 10, name: 'Root', parentSuiteId: null, path: 'Root', children: [] })),
      listTestCasesInSuite: vi.fn(async () => []),
      loadPointsForSuite: vi.fn(async () => [{ pointId: 1, suiteId: 10, workItemId: 5, configurationId: 1, configurationName: 'W', lastRunId: null, lastResultId: null, lastOutcome: 'Passed' }]),
      listRunsForPlan: vi.fn(async () => []),
      loadResultsForRun: vi.fn(async () => [])
    },
    testCaseHydration: { hydrateTestCases: vi.fn(async () => new Map()) },
    workItemHydration: { hydrateWorkItems: vi.fn() },
    savedQuery: { listSavedQueries: vi.fn(), executeQuery: vi.fn(async () => ({ workItemIds: [], relations: [] })) }
  };
}

async function call(route: ReturnType<typeof registerTestStatisticsRoute>, method: string, path: string, search = '') {
  const req = Readable.from([]) as IncomingMessage;
  req.url = path + search;
  const response = { status: 0, body: {} as Record<string, unknown>, headers: {} as Record<string, string> };
  const res = {
    set statusCode(value: number) { response.status = value; },
    setHeader(name: string, value: string) { response.headers[name] = value; },
    once() {}, removeListener() {}, writableEnded: false,
    end(value: string) { response.body = JSON.parse(value); }
  } as unknown as ServerResponse;
  const handled = await route(method, path, req, res);
  return { handled, ...response };
}

function route(overrides: Partial<AdoRuntime> = {}) {
  const snapshotServices = vi.fn(() => services());
  const ado = { resolveContext: async () => context, snapshotServices, ...overrides } as unknown as AdoRuntime;
  const sets = { getById: async (id: string) => (id === 'set' ? set : null) } as unknown as SetRepositoryPort;
  return { route: registerTestStatisticsRoute(ado, sets), snapshotServices };
}

describe('statistics route', () => {
  it('ignores other paths', async () => {
    expect((await call(route().route, 'GET', '/phase2/sets/set/release-matrix')).handled).toBe(false);
  });

  it('returns the statistics source with the context identity of the set', async () => {
    const { route: handler, snapshotServices } = route();
    const response = await call(handler, 'GET', '/phase2/sets/set/statistics');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({ planId: 1, rootSuiteId: 10, contextIdentity: 'https://dev.azure.com/org/proj', points: [{ pointId: 1, currentOutcome: 'Passed' }] });
    expect(snapshotServices).toHaveBeenCalledWith(context, expect.any(AbortSignal), undefined, { refreshId: expect.any(String) });
    await call(handler, 'GET', '/phase2/sets/set/statistics', '?refreshId=00000000-0000-4000-8000-000000000001&preview=1');
    expect(snapshotServices).toHaveBeenLastCalledWith(context, expect.any(AbortSignal), undefined, { refreshId: '00000000-0000-4000-8000-000000000001', preview: true });
  });

  it('prefers the set-bound Azure context', async () => {
    const { route: handler, snapshotServices } = route();
    const sets = { getById: async () => ({ ...set, organization: 'other', project: 'p2' }) } as unknown as SetRepositoryPort;
    const ado = { resolveContext: async () => context, snapshotServices } as unknown as AdoRuntime;
    const response = await call(registerTestStatisticsRoute(ado, sets), 'GET', '/phase2/sets/set/statistics');
    expect(response.body.contextIdentity).toBe('https://dev.azure.com/other/p2');
    expect(handler).toBeTypeOf('function');
  });

  it('rejects other methods, unknown sets and runtimes without read services', async () => {
    expect((await call(route().route, 'POST', '/phase2/sets/set/statistics')).status).toBe(405);
    expect((await call(route().route, 'GET', '/phase2/sets/missing/statistics')).body).toMatchObject({ code: 'SET_NOT_FOUND' });
    const unavailable = await call(route({ snapshotServices: undefined }).route, 'GET', '/phase2/sets/set/statistics');
    expect(unavailable).toMatchObject({ status: 500, body: { message: 'Statistik ist in dieser Laufzeit nicht verfügbar.' } });
  });
});
