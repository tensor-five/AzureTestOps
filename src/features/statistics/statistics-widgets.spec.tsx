// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import { DEFAULT_STATISTICS_LAYOUT, type StatisticsLayout } from '../../application/use-cases/compute-statistics-view.use-case.js';
import { buildClientPortsStub, WithClientPorts } from '../../app/composition/test-client-ports.js';
import { StatisticsPane } from './statistics-pane.js';
import { statisticsLayoutStore } from './statistics-layout-store.js';
import { statisticsPreferenceStore } from './statistics-preference-store.js';
import { formatDuration } from './widgets/widget-parts.js';

const now = () => new Date('2026-12-22T12:00:00Z');

function source(overrides: Partial<TestStatisticsSource> = {}): TestStatisticsSource {
  return {
    planId: 1,
    rootSuiteId: 1,
    suites: [
      { id: 1, name: 'Release', parentSuiteId: null, path: 'Release', depth: 0 },
      { id: 2, name: 'Smoke', parentSuiteId: 1, path: 'Release/Smoke', depth: 1 }
    ],
    points: [
      { pointId: 11, workItemId: 100, suiteId: 2, configurationId: 1, configurationName: 'Windows', currentOutcome: 'Failed', lastResetToActive: null, tester: 'Anna' },
      { pointId: 12, workItemId: 101, suiteId: 2, configurationId: 2, configurationName: 'Linux', currentOutcome: 'Passed', lastResetToActive: null, tester: 'Ben' },
      { pointId: 13, workItemId: 102, suiteId: 1, configurationId: 1, configurationName: 'Windows', currentOutcome: 'NotRun', lastResetToActive: null, tester: 'Ben' },
      { pointId: 14, workItemId: 103, suiteId: 1, configurationId: 1, configurationName: 'Windows', currentOutcome: 'NotRun', lastResetToActive: null }
    ],
    results: [
      { pointId: 11, outcome: 'Passed', completedDate: '2026-12-15T08:00:00Z', runBy: 'Ben', durationMs: 60_000 },
      { pointId: 11, outcome: 'Failed', completedDate: '2026-12-20T08:00:00Z', runBy: 'Anna', durationMs: 120_000 },
      { pointId: 11, outcome: 'Failed', completedDate: '2026-12-21T08:00:00Z', runBy: 'Anna' },
      { pointId: 12, outcome: 'Failed', completedDate: '2026-12-19T08:00:00Z', runBy: 'Anna', durationMs: 30_000 },
      { pointId: 12, outcome: 'Passed', completedDate: '2026-12-22T08:00:00Z', runBy: 'Ben', durationMs: 45_000 }
    ],
    testCases: {
      '100': { title: 'Login', linkedToQueryItem: false, priority: 1 },
      '101': { title: 'Export', linkedToQueryItem: true, priority: 2 },
      '102': { title: 'Import', linkedToQueryItem: false }
    },
    bugLinks: { available: true },
    historyDays: 91,
    unmatchedResultCount: 0,
    loadedAt: '2026-12-22T11:00:00Z',
    freshness: { sourceReadAt: '2026-12-22T11:00:00Z', cacheUsed: false },
    ...overrides
  };
}

function layoutWith(visible: string[], extra: Partial<StatisticsLayout> = {}): StatisticsLayout {
  return { ...DEFAULT_STATISTICS_LAYOUT, ...extra, widgets: DEFAULT_STATISTICS_LAYOUT.widgets.map(widget => ({ ...widget, visible: visible.includes(widget.id) })) };
}

async function mount(data: TestStatisticsSource = source()) {
  const ports = buildClientPortsStub({ testStatistics: { load: vi.fn(async () => data) } });
  render(<WithClientPorts ports={ports}><StatisticsPane setId="set-a" now={now} /></WithClientPorts>);
  await screen.findByRole('button', { name: 'Widgets anpassen' });
}

const widget = (title: string) => screen.getByRole('heading', { name: title, level: 3 }).closest('article')!;
const boardTitles = () => [...document.querySelectorAll('.statistics-board h3')].map(node => node.textContent);

beforeEach(() => { statisticsPreferenceStore.clearForTests(); statisticsLayoutStore.clearForTests(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('statistics widgets', () => {
  it('shows the default widgets on the 12-column grid with their configured width', async () => {
    await mount();
    expect(boardTitles()).toEqual(['Kennzahlen', 'Outcome-Trend', 'Persönliche Bilanz', 'Tester-Rangliste', 'Regressionen und Fixes',
      'Zugewiesen vs. erledigt', 'Bug-Finder', 'Burndown Not run']);
    expect(widget('Outcome-Trend').style.getPropertyValue('--statistics-span')).toBe('8');
    expect(screen.queryByRole('heading', { name: 'Flaky Tests' })).toBeNull();
  });

  it('names Blocked, Paused and outcomes Azure adds later in trend and activity instead of a catch-all bucket', async () => {
    statisticsLayoutStore.save(layoutWith(['trend', 'activity']));
    const base = source();
    await mount(source({
      points: [...base.points, { pointId: 15, workItemId: 104, suiteId: 1, configurationId: 1, configurationName: 'Windows', currentOutcome: 'Paused', lastResetToActive: null }],
      results: [...base.results,
        { pointId: 13, outcome: 'Blocked', completedDate: '2026-12-21T09:00:00Z', runBy: 'Ben' },
        { pointId: 14, outcome: 'Quarantined', completedDate: '2026-12-21T10:00:00Z', runBy: 'Ben' }]
    }));
    const trendLegend = within(widget('Outcome-Trend')).getByRole('list', { name: 'Legende' });
    expect(within(trendLegend).getAllByRole('listitem').map(item => item.textContent))
      // Points 13 and 14 ended 21.12. as Blocked and Quarantined, point 15 is Paused today.
      .toEqual(['Not run', 'Passed', 'Failed', 'Not applicable', 'Blocked', 'Paused', 'Quarantined']);
    expect(screen.getByRole('img', { name: /^Outcome-Trend: .*Blocked 0, Paused 1, Quarantined 0 am 22\.12\./ })).toBeTruthy();
    const activityLegend = within(widget('Testaktivität')).getByRole('list', { name: 'Legende' });
    expect(within(activityLegend).getAllByRole('listitem').map(item => item.textContent))
      .toEqual(['Passed', 'Failed', 'Not applicable', 'Blocked', 'Quarantined']);
    expect(document.body.textContent).not.toMatch(/\bOther\b/);
  });

  it('shows, sizes, reorders and resets widgets from the customize panel and persists the shared layout', async () => {
    const save = vi.spyOn(statisticsLayoutStore, 'save');
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Widgets anpassen' }));
    const panel = screen.getByRole('complementary', { name: 'Widgets anpassen' });
    expect(within(panel).getByText('8 von 17 sichtbar')).toBeTruthy();

    fireEvent.click(within(panel).getByRole('checkbox', { name: /Flaky Tests/ }));
    expect(screen.getByRole('heading', { name: 'Flaky Tests' })).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText('Breite Outcome-Trend'), { target: { value: '6' } });
    expect(widget('Outcome-Trend').style.getPropertyValue('--statistics-span')).toBe('6');
    fireEvent.click(within(panel).getByRole('button', { name: 'Outcome-Trend nach oben' }));
    expect(boardTitles().slice(0, 2)).toEqual(['Outcome-Trend', 'Kennzahlen']);
    fireEvent.click(within(panel).getByRole('button', { name: 'Outcome-Trend nach unten' }));
    expect(boardTitles().slice(0, 2)).toEqual(['Kennzahlen', 'Outcome-Trend']);
    expect((within(panel).getByRole('button', { name: 'Kennzahlen nach oben' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Kennzahlen/ }));
    expect(screen.queryByRole('heading', { name: 'Kennzahlen' })).toBeNull();

    const saved = save.mock.calls.at(-1)![0];
    expect(saved.widgets[0]).toEqual({ id: 'kpis', visible: false, width: 12 });
    expect(saved.widgets.find(entry => entry.id === 'trend')).toEqual({ id: 'trend', visible: true, width: 6 });
    expect(statisticsLayoutStore.load()).toEqual(saved);

    fireEvent.click(within(panel).getByRole('button', { name: 'Standard wiederherstellen' }));
    expect(boardTitles()[0]).toBe('Kennzahlen');
    fireEvent.click(within(panel).getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByRole('complementary', { name: 'Widgets anpassen' })).toBeNull();
  });

  it('moves widgets by dragging their handle onto another widget', async () => {
    await mount();
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(screen.getByTitle('Burndown Not run verschieben'), { dataTransfer });
    fireEvent.dragOver(widget('Kennzahlen'), { dataTransfer });
    expect(widget('Kennzahlen').className).toContain('statistics-widget-drop');
    fireEvent.drop(widget('Kennzahlen'), { dataTransfer });
    expect(boardTitles()[0]).toBe('Burndown Not run');
    expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'burndown');
    expect(statisticsLayoutStore.load()!.widgets[0].id).toBe('burndown');
  });

  it('shows everything is hidden when no widget is visible', async () => {
    statisticsLayoutStore.save(layoutWith([]));
    await mount();
    expect(screen.getByText(/Alle Widgets sind ausgeblendet/)).toBeTruthy();
  });

  it('summarises one tester and remembers the chosen person for every set', async () => {
    statisticsLayoutStore.save(layoutWith(['personal']));
    await mount();
    const personal = widget('Persönliche Bilanz');
    expect((within(personal).getByLabelText('Tester') as HTMLSelectElement).value).toBe('');
    expect(within(personal).getByRole('option', { name: 'Aktivste Person (Anna)' })).toBeTruthy();
    expect(within(personal).getByText('Platz 1 von 2')).toBeTruthy();
    const fact = (label: string) => within(personal).getByText(label).nextSibling?.textContent;
    expect(fact('Results')).toBe('3');
    expect(fact('Passed-Quote')).toBe('0 %');
    expect(fact('Neue Failures')).toBe('2');
    expect(fact('Serie')).toBe('3 Tage');
    expect(fact('Median-Dauer')).toBe('1 min 15 s');

    fireEvent.change(within(personal).getByLabelText('Tester'), { target: { value: 'Ben' } });
    expect(fact('Results')).toBe('2');
    expect(fact('Fixes bestätigt')).toBe('1');
    expect(fact('Serie')).toBe('1 Tag');
    expect(statisticsLayoutStore.load()!.personalTester).toBe('Ben');
    fireEvent.change(within(personal).getByLabelText('Tester'), { target: { value: 'Anna' } });
    // Pinning the most active person keeps it even when someone else becomes more active later.
    expect(statisticsLayoutStore.load()!.personalTester).toBe('Anna');
    fireEvent.change(within(personal).getByLabelText('Tester'), { target: { value: '' } });
    expect(statisticsLayoutStore.load()!.personalTester).toBeNull();
    cleanup();

    statisticsLayoutStore.save(layoutWith(['personal'], { personalTester: 'Clara' }));
    await mount();
    expect(within(widget('Persönliche Bilanz')).getByText(/Clara hat im Zeitraum seit 08\.12\. keine Results ausgeführt/)).toBeTruthy();
  });

  it('ranks testers, assignments and bug finders and shows the activity heatmap', async () => {
    statisticsLayoutStore.save(layoutWith(['testers', 'assignments', 'bugFinder', 'heatmap']));
    await mount();
    const rows = (title: string) => [...widget(title).querySelectorAll('li')].map(row => row.textContent);
    expect(rows('Tester-Rangliste')).toEqual(['Anna3 · 0 % passed', 'Ben2 · 100 % passed']);
    expect(rows('Zugewiesen vs. erledigt')).toEqual(['Ben1 von 2 offen', 'Nicht zugewiesen1 von 1 offen', 'Anna0 von 1 offen']);
    expect(rows('Bug-Finder')).toEqual(['Anna2 neue Fehler']);
    const heatmap = within(widget('Aktivitäts-Heatmap')).getByRole('table', { name: 'Results pro Tester und Tag' });
    expect(within(heatmap).getAllByRole('row')).toHaveLength(2);
    expect(within(heatmap).getAllByRole('cell', { name: '21.12.: 1' })).toHaveLength(1);
  });

  it('lists regressions and fixes, groups by priority and configuration and reports durations', async () => {
    statisticsLayoutStore.save(layoutWith(['transitions', 'priority', 'configurations', 'durations']));
    await mount();
    const transitions = widget('Regressionen und Fixes');
    expect(transitions.querySelector('.statistics-transition-summary')!.textContent).toBe('1 Regressionen1 Fixes');
    expect([...transitions.querySelectorAll('.statistics-list li')].map(row => row.textContent)).toEqual([
      '↑#101 Export22.12. · Ben · Linux', '↓#100 Login20.12. · Anna · Windows'
    ]);
    expect([...widget('Outcome nach Priorität').querySelectorAll('li')].map(row => row.textContent)).toEqual([
      'Priorität 10 % passed · 1', 'Priorität 2100 % passed · 1', 'Ohne Priorität0 % passed · 2'
    ]);
    expect([...widget('Outcome je Konfiguration').querySelectorAll('li')].map(row => row.textContent?.split(/\d/)[0])).toEqual(['Linux', 'Windows']);
    const durations = widget('Ausführungsdauer');
    expect(within(durations).getByText('Median pro Result').nextSibling?.textContent).toBe('53 s');
    expect(within(durations).getByText('Summe (4 Results)').nextSibling?.textContent).toBe('4 min 15 s');
    expect([...durations.querySelectorAll('.statistics-list li')].map(row => row.textContent)).toEqual(['#100 Login1 min 30 s · 2×', '#101 Export38 s · 2×']);
  });

  it('draws the burndown and stores its due day per set', async () => {
    statisticsLayoutStore.save(layoutWith(['burndown']));
    const save = vi.spyOn(statisticsPreferenceStore, 'save');
    await mount();
    const burndown = widget('Burndown Not run');
    expect(within(burndown).getByText('Stichtag wählen für die Planlinie')).toBeTruthy();
    fireEvent.change(within(burndown).getByLabelText('Stichtag'), { target: { value: '2026-12-24' } });
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ burndownTarget: '2026-12-24' }), { scopeKey: 'set-a' });
    expect(within(burndown).getByRole('img', { name: /Burndown: 2 offene Test Points am 22\.12\., Plan \d+/ })).toBeTruthy();
    expect(within(burndown).getByText(/über Plan|Im Plan/)).toBeTruthy();
    expect(within(burndown).getByText('Plan von 08.12. bis 24.12.')).toBeTruthy();
    fireEvent.change(within(burndown).getByLabelText('Stichtag'), { target: { value: '2026-12-01' } });
    expect(within(burndown).getByText('Der Stichtag liegt vor dem Zeitraum, daher gibt es keine Planlinie.')).toBeTruthy();
  });

  it('explains empty person and duration widgets instead of showing zeros', async () => {
    statisticsLayoutStore.save(layoutWith(['personal', 'testers', 'bugFinder', 'heatmap', 'durations', 'transitions']));
    await mount(source({ results: [] }));
    expect(within(widget('Persönliche Bilanz')).getByText('Im Zeitraum hat niemand mit bekanntem Namen getestet.')).toBeTruthy();
    expect(within(widget('Tester-Rangliste')).getByText('Seit 08.12. wurden keine Results ausgeführt.')).toBeTruthy();
    expect(within(widget('Bug-Finder')).getByText('Seit 08.12. ist kein Test neu fehlgeschlagen.')).toBeTruthy();
    expect(within(widget('Ausführungsdauer')).getByText('Azure meldet für die Results seit 08.12. keine Ausführungsdauer.')).toBeTruthy();
    expect(within(widget('Regressionen und Fixes')).getByText(/kein Test zwischen Passed und Failed gewechselt/)).toBeTruthy();
  });

  it('formats durations for people', () => {
    expect([850, 12_000, 184_000, 180_000, 3_900_000, 3_600_000].map(formatDuration)).toEqual(['850 ms', '12 s', '3 min 4 s', '3 min', '1 h 5 min', '1 h']);
  });
});
