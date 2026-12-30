// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import { buildClientPortsStub, WithClientPorts } from '../../app/composition/test-client-ports.js';
import { StatisticsPane, type StatisticsRefreshState } from './statistics-pane.js';
import { DEFAULT_STATISTICS_LAYOUT } from '../../application/use-cases/compute-statistics-view.use-case.js';
import { statisticsLayoutStore } from './statistics-layout-store.js';
import { statisticsPreferenceStore } from './statistics-preference-store.js';
import { niceMax } from './stacked-chart.js';
import { formatFullDayKey, formatSignedDelta } from './statistics-format.js';

const now = () => new Date('2026-12-22T12:00:00Z');

function source(overrides: Partial<TestStatisticsSource> = {}): TestStatisticsSource {
  return {
    planId: 1,
    rootSuiteId: 1,
    suites: [
      { id: 1, name: 'Release 2.2.0', parentSuiteId: null, path: 'Release 2.2.0', depth: 0 },
      { id: 2, name: 'Smoke', parentSuiteId: 1, path: 'Release 2.2.0/Smoke', depth: 1 },
      { id: 3, name: 'Regression', parentSuiteId: 1, path: 'Release 2.2.0/Regression', depth: 1 }
    ],
    points: [
      { pointId: 11, workItemId: 100, suiteId: 2, configurationId: 1, configurationName: 'Windows', currentOutcome: 'Failed', lastResetToActive: null },
      { pointId: 12, workItemId: 101, suiteId: 2, configurationId: 2, configurationName: 'Linux', currentOutcome: 'Passed', lastResetToActive: null },
      { pointId: 13, workItemId: 102, suiteId: 3, configurationId: 1, configurationName: 'Windows', currentOutcome: 'NotRun', lastResetToActive: null },
      { pointId: 14, workItemId: 103, suiteId: 3, configurationId: 1, configurationName: 'Windows', currentOutcome: 'NotApplicable', lastResetToActive: null }
    ],
    results: [
      ...['Passed', 'Failed', 'Passed', 'Failed'].map((outcome, index) => ({ pointId: 11, outcome, completedDate: `2026-12-1${5 + index}T08:00:00Z` })),
      { pointId: 12, outcome: 'Passed', completedDate: '2026-12-20T08:00:00Z' },
      { pointId: 14, outcome: 'NotApplicable', completedDate: '2026-12-21T08:00:00Z' }
    ],
    testCases: { '100': { title: 'Login mit SSO', linkedToQueryItem: false }, '101': { title: 'Export', linkedToQueryItem: true } },
    bugLinks: { available: true },
    historyDays: 91,
    unmatchedResultCount: 0,
    loadedAt: '2026-12-22T11:00:00Z',
    freshness: { sourceReadAt: '2026-12-22T11:00:00Z', cacheUsed: false },
    ...overrides
  };
}

function mount(load: (setId: string, signal?: AbortSignal) => Promise<TestStatisticsSource>, props: Partial<React.ComponentProps<typeof StatisticsPane>> = {}) {
  const ports = buildClientPortsStub({ testStatistics: { load: vi.fn(load) } });
  const view = render(<WithClientPorts ports={ports}><StatisticsPane setId="set-a" now={now} {...props} /></WithClientPorts>);
  return { view, load: ports.testStatistics!.load as ReturnType<typeof vi.fn> };
}

const ALL_VISIBLE = { ...DEFAULT_STATISTICS_LAYOUT, widgets: DEFAULT_STATISTICS_LAYOUT.widgets.map(widget => ({ ...widget, visible: true })) };

beforeEach(() => {
  statisticsPreferenceStore.clearForTests();
  statisticsLayoutStore.clearForTests();
  // The classic dashboard tests look at every widget; layout behaviour has its own tests in statistics-widgets.spec.tsx.
  statisticsLayoutStore.save(ALL_VISIBLE);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('StatisticsPane', () => {
  it('reads current data when the preview of older data fails', async () => {
    const { load } = mount(vi.fn().mockRejectedValueOnce(new Error('Suite fehlt')).mockResolvedValue(source()));
    expect(await screen.findByRole('img', { name: /^Outcome-Trend:/ })).toBeTruthy();
    expect(load.mock.calls.map(call => Boolean((call[2] as { preview?: boolean }).preview))).toEqual([true, false]);
    expect(screen.queryByText(/Suite fehlt/)).toBeNull();
  });

  it('shows KPIs, trend, activity, child suites, flaky tests and failed tests without bug links', async () => {
    mount(async () => source(), { getWorkItemHref: id => `https://ado/${id}` });
    await screen.findByText('Outcome-Trend');

    const kpi = (label: string) => screen.getByText(label, { selector: '.statistics-kpi-label' }).parentElement!;
    expect(within(kpi('Test Points')).getByText('4')).toBeTruthy();
    expect(within(kpi('Run %')).getByText('75')).toBeTruthy();
    expect(within(kpi('Passed %')).getByText('25')).toBeTruthy();
    expect(within(kpi('Failed %')).getByText('25')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Outcome-Trend: Not run 1, Passed 1, Failed 1, Not applicable 1 am 22\.12\./ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /Testaktivität/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Smoke/ }).textContent).toContain('50 % passed');

    const flaky = screen.getByText('Flaky Tests').closest('article')!;
    expect(within(flaky).getByText('1', { selector: '.statistics-badge' })).toBeTruthy();
    expect(within(flaky).getByRole('link', { name: /#100 Login mit SSO/ }).getAttribute('href')).toBe('https://ado/100');
    expect(within(flaky).getByText('Windows · 3 Wechsel')).toBeTruthy();

    const unlinked = screen.getByText('Failed ohne Bug-Verknüpfung').closest('article')!;
    expect(within(unlinked).getByText('failed seit 18.12.')).toBeTruthy();
    const stale = screen.getByText('Liegengeblieben').closest('article')!;
    expect(within(stale).getByText('Nie ausgeführt').nextSibling?.textContent).toBe('1');
  });

  it('persists the selected suite, period, configuration and sub-suite option per set', async () => {
    const save = vi.spyOn(statisticsPreferenceStore, 'save');
    mount(async () => source());
    await screen.findByText('Outcome-Trend');

    fireEvent.click(within(screen.getByText('Unter-Suites im Vergleich').closest('article')!).getByRole('button', { name: /Regression/ }));
    expect((screen.getByLabelText('Suite') as HTMLSelectElement).value).toBe('3');
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ suiteId: 3 }), { scopeKey: 'set-a' });
    expect(screen.getByText('Diese Suite hat keine Unter-Suites.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Zeitraum'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Konfiguration'), { target: { value: '1' } });
    fireEvent.click(screen.getByLabelText('Unter-Suites einschließen'));
    expect(save).toHaveBeenLastCalledWith({ suiteId: 3, days: 30, configurationId: 1, includeChildren: false }, { scopeKey: 'set-a' });
    expect(save).toHaveBeenCalledTimes(4);
  });

  it('restores a persisted suite and falls back to the root suite when it no longer exists', async () => {
    statisticsPreferenceStore.save({ suiteId: 2, days: 7, includeChildren: true, configurationId: null }, { scopeKey: 'set-a' });
    mount(async () => source());
    await screen.findByText('Outcome-Trend');
    expect((screen.getByLabelText('Suite') as HTMLSelectElement).value).toBe('2');
    expect((screen.getByLabelText('Zeitraum') as HTMLSelectElement).value).toBe('7');
    cleanup();

    statisticsPreferenceStore.save({ suiteId: 99, days: 7, includeChildren: true, configurationId: 5 }, { scopeKey: 'set-a' });
    mount(async () => source());
    await screen.findByText('Outcome-Trend');
    expect((screen.getByLabelText('Suite') as HTMLSelectElement).value).toBe('1');
    expect(screen.getByRole('option', { name: '#5 (nicht in dieser Suite)' })).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('Die gewählte Konfiguration hat in dieser Suite keine Test Points.');
    expect(screen.getByText('Keine Test Points in der Auswahl')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Alle Konfigurationen anzeigen' }));
    expect(screen.queryByRole('note')).toBeNull();
    expect((screen.getByLabelText('Konfiguration') as HTMLSelectElement).value).toBe('');
  });

  it('reports refresh state to the header and keeps the last data after a failed refresh', async () => {
    let refresh: StatisticsRefreshState | null = null;
    let fail = false;
    const { load } = mount(async () => { if (fail) throw new Error('Azure nicht erreichbar'); return source(); },
      { onRefreshStateChange: state => { refresh = state; } });
    await screen.findByText('Outcome-Trend');
    await waitFor(() => expect(refresh).toMatchObject({ loading: false, failed: false, lastUpdatedAt: Date.parse('2026-12-22T11:00:00Z') }));

    fail = true;
    React.act(() => refresh!.refresh());
    await screen.findByText('Aktualisierung fehlgeschlagen: Azure nicht erreichbar');
    expect(screen.getByText('Outcome-Trend')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(refresh).toMatchObject({ failed: true }));
  });

  it('explains unavailable bug links, empty lists and unmatched results', async () => {
    mount(async () => source({
      bugLinks: { available: false, message: 'Query konnte nicht gelesen werden: 403' },
      results: [], unmatchedResultCount: 3,
      points: [{ pointId: 1, workItemId: 1, suiteId: 1, configurationId: null, configurationName: null, currentOutcome: 'Passed', lastResetToActive: null }]
    }));
    await screen.findByText('Outcome-Trend');
    expect(screen.getByText('Nicht verfügbar: Query konnte nicht gelesen werden: 403')).toBeTruthy();
    expect(screen.getByText('Keine wechselhaften Ergebnisse im Zeitraum.')).toBeTruthy();
    expect(screen.getByText(/3 Results aus Suites dieses Sets/)).toBeTruthy();
    expect(screen.getByText('Erreicht')).toBeTruthy();
    cleanup();
    mount(async () => source({ unmatchedResultCount: 1 }));
    expect(await screen.findByText(/^1 Result aus einer Suite dieses Sets/)).toBeTruthy();
  });

  it('shows a load error without data and an unavailable runtime', async () => {
    mount(async () => { throw new Error('Set nicht gefunden.'); });
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toBe('Set nicht gefunden.');
    cleanup();
    render(<WithClientPorts ports={buildClientPortsStub()}><StatisticsPane setId="x" /></WithClientPorts>);
    expect((await screen.findByRole('alert')).textContent).toBe('Statistik ist in dieser Laufzeit nicht verfügbar.');
  });

  it('shows a tooltip with the counts of the hovered day', async () => {
    mount(async () => source());
    await screen.findByText('Outcome-Trend');
    const hit = document.querySelector('.statistics-chart-hit')!;
    vi.spyOn(hit, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 828, top: 0, height: 240, right: 828, bottom: 240, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.mouseMove(hit, { clientX: 828 });
    const tooltip = await screen.findByRole('status');
    expect(tooltip.textContent).toContain('22.12.');
    expect(tooltip.textContent).toContain('Test Points4');
    fireEvent.mouseLeave(hit);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('statistics formatting', () => {
  it('formats axis maxima, deltas and dates', () => {
    expect([0, 4, 10, 64, 70, 250].map(niceMax)).toEqual([4, 4, 20, 80, 80, 400]);
    expect([formatSignedDelta(2.4, 'pp'), formatSignedDelta(-3), formatSignedDelta(0.2)]).toEqual(['+2 pp', '−3', '±0']);
    expect(formatFullDayKey('2026-12-29')).toBe('29.12.2026');
  });
});
