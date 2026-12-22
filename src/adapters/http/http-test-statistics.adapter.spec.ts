// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpTestStatisticsAdapter } from './http-test-statistics.adapter.js';

function stubFetch(status: number, payload: unknown) {
  const spy = vi.fn(async () => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', spy);
  return spy;
}

describe('HttpTestStatisticsAdapter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the statistics source of an encoded set id', async () => {
    const spy = stubFetch(200, { suites: [], points: [], results: [], planId: 1 });
    const controller = new AbortController();
    await expect(new HttpTestStatisticsAdapter().load('a/b', controller.signal)).resolves.toMatchObject({ planId: 1 });
    expect(spy).toHaveBeenCalledWith('/phase2/sets/a%2Fb/statistics', expect.objectContaining({ method: 'GET', signal: controller.signal }));
  });

  it('rejects incomplete payloads and server errors', async () => {
    stubFetch(200, { suites: [] });
    await expect(new HttpTestStatisticsAdapter().load('s')).rejects.toThrow('Statistikdaten sind unvollständig.');
    stubFetch(500, { code: 'STATISTICS_READ_FAILED', message: 'kaputt' });
    await expect(new HttpTestStatisticsAdapter().load('s')).rejects.toThrow('kaputt');
  });
});
