import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAzureFixture } from '../../../tests/e2e/release-matrix-v3/azure-fixture.js';
import type { SharedRead } from '../../application/ports/shared-read.port.js';
import { loadActiveSetSnapshot } from '../../application/use-cases/load-active-set-snapshot.use-case.js';
import { loadReleaseMatrix } from '../../application/use-cases/load-release-matrix.use-case.js';
import { loadTestStatisticsSource } from '../../application/use-cases/load-test-statistics-source.use-case.js';
import { recordMatrixOutcome } from '../../application/use-cases/record-matrix-outcome.use-case.js';
import { loadWithCurrentStructure } from '../bootstrap/routes/route-helpers.js';
import { buildRuntime } from './runtime.js';

const context = { organization: 'contract-org', project: 'contract-project' };
const page = 'page-load';
const pathOf = (url: string) => new URL(url).pathname;

describe('one data load for all views', () => {
  let directory: string;
  beforeEach(async () => { directory = await mkdtemp(path.join(tmpdir(), 'azure-testops-shared-')); });
  afterEach(async () => { vi.useRealTimers(); await rm(directory, { recursive: true, force: true }); });

  async function harness() {
    const azure = makeAzureFixture();
    const runtime = buildRuntime({ userPreferencesFilePath: path.join(directory, 'preferences.json'), httpClient: azure.client });
    await runtime.adoContext.setContext(context);
    const set = await runtime.setRepository.create({ name: 'Release', planId: '1', rootSuiteId: '1', queryId: 'empty' }, { id: 'release' });
    // Suites deleted in Azure answer 404, as their points and test cases no longer exist.
    const deleted = new Set<number>();
    const get = azure.client.get.bind(azure.client);
    azure.client.get = async (url: string) => {
      const suite = /suites\/(\d+)\/(points|testcases)/i.exec(url);
      return suite && deleted.has(Number(suite[1])) ? { status: 404, json: {} } : get(url);
    };
    const signal = new AbortController().signal;
    const services = (read: SharedRead) => runtime.ado.snapshotServices!(context, new AbortController().signal, undefined, read);
    return { azure, runtime,
      deleteSuite: (id: number) => { deleted.add(id); azure.suites.splice(azure.suites.findIndex(suite => suite.id === id), 1); },
      matching: (read: SharedRead) => loadWithCurrentStructure(() => services(read),
        deps => loadActiveSetSnapshot({ setId: 'release' }, { ...deps, setRepository: runtime.setRepository }), signal),
      statistics: (read: SharedRead) => loadWithCurrentStructure(() => services(read), deps => loadTestStatisticsSource(set, deps), signal),
      matrix: (read: SharedRead) => loadWithCurrentStructure(() => runtime.ado.matrixServices!(context, { sharedRead: read }),
        deps => loadReleaseMatrix(1, deps, { versionSuiteIds: [20] }), signal) };
  }

  it('opens the statistics after Zuordnung without a single Azure request and with identical figures', async () => {
    const f = await harness();
    const matching = await f.matching({ refreshId: page });
    const before = f.azure.reads.length;
    const shared = await f.statistics({ refreshId: page });
    expect(f.azure.reads.slice(before)).toEqual([]);
    expect(shared.freshness.cacheUsed).toBe(true);
    expect(Date.parse(shared.freshness.sourceReadAt)).toBeGreaterThanOrEqual(Date.parse(matching.freshness!.sourceReadAt));
    const fresh = await f.statistics({ refreshId: randomUUID() });
    const { loadedAt: _a, freshness: _b, ...sharedFigures } = shared;
    const { loadedAt: _c, freshness: _d, ...freshFigures } = fresh;
    expect(sharedFigures).toEqual(freshFigures);
  });

  it('joins a load that is still running instead of starting a second one', async () => {
    const f = await harness();
    await Promise.all([f.matching({ refreshId: page }), f.statistics({ refreshId: page })]);
    expect(new Set(f.azure.reads).size).toBe(f.azure.reads.length);
  });

  it('reads only the suite catalog and other roots for the matrix', async () => {
    const f = await harness();
    await f.matching({ refreshId: page });
    const before = f.azure.reads.length;
    await f.matrix({ refreshId: page });
    expect(f.azure.reads.slice(before).map(pathOf).filter(value => /(testcases|points|runs|results|workitems)$/i.test(value))).toEqual([]);
  });

  it('shows a written outcome in the other view without rereading older results', async () => {
    const f = await harness();
    await f.matching({ refreshId: page });
    const write = f.runtime.ado.matrixServices!(context);
    const written = await recordMatrixOutcome({ planId: 1, suiteId: 22, workItemId: 201, pointId: 22201, outcome: 'Passed' },
      { execution: write.execution, outcomeRead: write.outcomeRead! });
    const before = f.azure.reads.length;
    const statistics = await f.statistics({ refreshId: page });
    expect(statistics.points.find(point => point.pointId === 22201)?.currentOutcome).toBe('Passed');
    const resultReads = f.azure.reads.slice(before).map(pathOf).filter(value => /results$/i.test(value));
    expect(resultReads).toHaveLength(1);
    expect(resultReads[0]).toContain(`/runs/${written.runId}/`.replace('runs', 'Runs'));
  });

  it('keeps a quick second refresh complete for other views and never rejuvenates shared results', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
    const results = () => f.azure.reads.map(pathOf).filter(value => /results$/i.test(value)).length;
    const f = await harness();
    await f.matching({ refreshId: page });
    const initial = results();
    vi.setSystemTime(new Date('2026-12-30T10:00:30Z'));
    await f.matching({ refreshId: 'second' });
    expect(results()).toBe(initial);
    vi.setSystemTime(new Date('2026-12-30T10:05:00Z'));
    const statistics = await f.statistics({ refreshId: 'second' });
    expect(results()).toBe(initial);
    expect(statistics.freshness.sourceReadAt).toBe('2026-12-30T10:00:00.000Z');
    // Five minutes old by now: an explicit refresh must reread them.
    await f.statistics({ refreshId: 'third' });
    expect(results()).toBe(initial * 2);
  });

  it('drops data read before Azure confirmed a write', async () => {
    const f = await harness();
    const finish = f.runtime.ado.beginTestWrite!(context, 1);
    await f.statistics({ refreshId: page });
    finish(1);
    const before = f.azure.reads.length;
    await f.statistics({ refreshId: page });
    const reread = f.azure.reads.slice(before).map(pathOf);
    expect(reread.some(value => /points$/i.test(value))).toBe(true);
    expect(reread.some(value => /runs\/1\/results$/i.test(value))).toBe(true);
    expect(reread.some(value => /workitems$/i.test(value))).toBe(false);
  });

  it('never keeps older results under a newer run revision', async () => {
    const f = await harness();
    const run = f.azure.runs[0] as { revision?: number; totalTests?: number };
    Object.assign(run, { revision: 1, totalTests: f.azure.results.length });
    const outcome = async (refreshId: string) => (await f.statistics({ refreshId })).results.find(result => result.pointId === 22101)?.outcome;
    const original = await outcome(page);
    expect(original).not.toBe('Failed');
    f.azure.results.find(result => Number(result.testPoint?.id) === 22101)!.outcome = 'Failed';
    run.revision = 2;
    // An own write elsewhere in the plan rereads the run list, but keeps the results of this run.
    f.runtime.ado.beginTestWrite!(context, 1)(999);
    expect(await outcome(page)).toBe(original);
    expect(await outcome('refresh')).toBe('Failed');
  });

  it('opens the matrix although a suite was created after Zuordnung had loaded', async () => {
    const f = await harness();
    await f.matching({ refreshId: page });
    f.azure.suites.push({ ...f.azure.suites.find(suite => suite.id === 52)!, id: 60, name: 'Neu' });
    const before = f.azure.reads.length;
    expect((await f.matrix({ refreshId: page })).suites.map(suite => suite.id)).toContain(60);
    expect(f.azure.reads.slice(before).map(pathOf).filter(value => /results$/i.test(value))).toEqual([]);
  });

  it('opens Zuordnung although a suite was deleted after the statistics had loaded', async () => {
    const f = await harness();
    await f.statistics({ refreshId: page });
    f.deleteSuite(52);
    const snapshot = await f.matching({ refreshId: page });
    expect(JSON.stringify(snapshot.suiteTree)).not.toContain('"id":52,');
    expect((await f.statistics({ refreshId: page })).suites.map(suite => suite.id)).not.toContain(52);
  });

  it('opens Zuordnung although a queried bug was deleted after the statistics had loaded', async () => {
    const f = await harness();
    const get = f.azure.client.get;
    let bugs = [101, 777];
    f.azure.client.get = async (url: string) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname.toLowerCase().includes('/wit/wiql/')) return { status: 200, json: { queryType: 'flat', workItems: bugs.map(id => ({ id })) } };
      return searchParams.get('ids')?.split(',').includes('777') ? { status: 404, json: {} } : get(url);
    };
    await f.statistics({ refreshId: page });
    bugs = [101];
    expect((await f.matching({ refreshId: page })).workItemsFromQuery.map(item => item.id)).toEqual([101]);
  });

  it('keeps the loaded data for other views when Azure is temporarily unavailable', async () => {
    const f = await harness();
    const loaded = await f.statistics({ refreshId: page });
    f.azure.client.get = async () => ({ status: 401, json: {} });
    await expect(f.matching({ refreshId: page })).rejects.toThrow('401');
    expect((await f.statistics({ refreshId: page })).points).toEqual(loaded.points);
    expect((await f.statistics({ refreshId: 'reload', preview: true })).points).toEqual(loaded.points);
  });

  it('does not hand results confirmed by an older run list to a later refresh', async () => {
    const f = await harness();
    const target = f.azure.runs[0] as Record<string, unknown>;
    Object.assign(target, { revision: 1, totalTests: f.azure.results.length });
    const outcome = (source: Awaited<ReturnType<typeof f.statistics>>) => source.results.find(result => result.pointId === 22101)?.outcome;
    await f.statistics({ refreshId: page });
    // 24 new runs occupy every reader, so the first refresh reaches the known run only after the second one started.
    const others = Array.from({ length: 24 }, (_, index) => ({ ...target, id: 1000 + index, totalTests: 0 }));
    f.azure.runs.splice(0, 1, ...others as unknown as typeof f.azure.runs, target as unknown as (typeof f.azure.runs)[number]);
    const get = f.azure.client.get;
    let release!: () => void, waiting = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    f.azure.client.get = async (url: string) => { if (/runs\/10\d\d\/results/i.test(url)) { waiting++; await gate; } return get(url); };
    const first = f.matching({ refreshId: 'first' });
    await vi.waitFor(() => expect(waiting).toBe(24));
    f.azure.results.find(result => Number(result.testPoint?.id) === 22101)!.outcome = 'Failed';
    target.revision = 2;
    const second = f.statistics({ refreshId: 'second' });
    await vi.waitFor(() => expect(waiting).toBe(48));
    release();
    await first;
    expect(outcome(await second)).toBe('Failed');
    expect(outcome(await f.statistics({ refreshId: 'third' }))).toBe('Failed');
  });

  it('reports a failure without a second attempt when no older data was involved', async () => {
    const f = await harness();
    f.azure.client.get = async () => ({ status: 404, json: {} });
    const signal = new AbortController().signal;
    const services = vi.fn(() => f.runtime.ado.snapshotServices!(context, signal, undefined, { refreshId: page }));
    const set = await f.runtime.setRepository.getById('release');
    await expect(loadWithCurrentStructure(services, deps => loadTestStatisticsSource(set!, deps), signal)).rejects.toThrow();
    expect(services).toHaveBeenCalledOnce();
  });
});
