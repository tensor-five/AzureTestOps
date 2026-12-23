import * as React from 'react';
import { useClientPorts } from '../../app/composition/client-ports-context.js';
import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import {
  computeStatisticsView,
  currentDayKey,
  DEFAULT_STATISTICS_LAYOUT,
  DEFAULT_STATISTICS_PREFERENCE,
  moveWidget,
  STATISTICS_PERIODS,
  updateWidget,
  type StatisticsLayout,
  type StatisticsPeriod,
  type StatisticsPreference,
  type StatisticsWidgetId,
  type TestStatistics,
  type WidgetPlacement
} from '../../application/use-cases/compute-statistics-view.use-case.js';
import { currentTimeZone } from '../../shared/utils/time-zone-day-key.js';
import { StatisticsBoard } from './statistics-board.js';
import { formatDayKey } from './statistics-format.js';
import { statisticsLayoutStore } from './statistics-layout-store.js';
import { statisticsPreferenceStore } from './statistics-preference-store.js';
import { useTestStatistics } from './use-test-statistics.js';
import { WidgetCustomizer } from './widget-customizer.js';
import type { WidgetContext } from './widgets/widget-context.js';
import './statistics.css';

export type StatisticsRefreshState = { refresh(): void; loading: boolean; pending: boolean; lastUpdatedAt: number | null; cachedData: boolean; failed: boolean };

type Props = {
  setId: string;
  getWorkItemHref?: (workItemId: number) => string | null;
  onRefreshStateChange?: (state: StatisticsRefreshState | null) => void;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
};

export function StatisticsPane({ setId, getWorkItemHref, onRefreshStateChange, now }: Props): React.ReactElement {
  const ports = useClientPorts();
  const model = useTestStatistics(setId, ports.testStatistics);
  const [preference, setPreference] = React.useState<StatisticsPreference>(
    () => statisticsPreferenceStore.load({ scopeKey: setId }) ?? DEFAULT_STATISTICS_PREFERENCE
  );
  const preferenceRef = React.useRef(preference);
  const update = React.useCallback((patch: Partial<StatisticsPreference>) => {
    // Persist outside the state updater: React may invoke updaters twice.
    const next = { ...preferenceRef.current, ...patch };
    preferenceRef.current = next;
    setPreference(next);
    statisticsPreferenceStore.save(next, { scopeKey: setId });
  }, [setId]);
  const [layout, setLayout] = React.useState<StatisticsLayout>(() => statisticsLayoutStore.load() ?? DEFAULT_STATISTICS_LAYOUT);
  const layoutRef = React.useRef(layout);
  const saveLayout = React.useCallback((next: StatisticsLayout) => {
    layoutRef.current = next;
    setLayout(next);
    statisticsLayoutStore.save(next);
  }, []);
  const [customizing, setCustomizing] = React.useState(false);
  const layoutActions = React.useMemo(() => ({
    change: (id: StatisticsWidgetId, patch: Partial<Omit<WidgetPlacement, 'id'>>) => saveLayout(updateWidget(layoutRef.current, id, patch)),
    move: (id: StatisticsWidgetId, targetId: StatisticsWidgetId) =>
      saveLayout(moveWidget(layoutRef.current, id, layoutRef.current.widgets.findIndex(widget => widget.id === targetId))),
    reset: () => saveLayout({ ...DEFAULT_STATISTICS_LAYOUT, personalTester: layoutRef.current.personalTester }),
    setPersonalTester: (name: string | null) => saveLayout({ ...layoutRef.current, personalTester: name })
  }), [saveLayout]);
  const clock = React.useCallback(() => (now ?? (() => new Date()))(), [now]);
  const timeZone = React.useMemo(() => currentTimeZone(), []);
  const [todayKey, setTodayKey] = React.useState(() => currentDayKey(clock(), timeZone));
  React.useEffect(() => {
    // Move the window forward at midnight while the view stays open.
    const timer = setInterval(() => setTodayKey(currentDayKey(clock(), timeZone)), 60_000);
    return () => clearInterval(timer);
  }, [clock, timeZone]);

  React.useEffect(() => {
    onRefreshStateChange?.({ refresh: model.reload, loading: model.loading, pending: false, lastUpdatedAt: model.lastUpdatedAt,
      cachedData: model.source?.freshness.cacheUsed ?? false, failed: model.error !== null });
  }, [onRefreshStateChange, model.reload, model.loading, model.lastUpdatedAt, model.source, model.error]);
  React.useEffect(() => () => onRefreshStateChange?.(null), [onRefreshStateChange]);

  const source = model.source;
  // todayKey is a dependency so the window recomputes once the calendar day changes.
  const statistics = React.useMemo(() => source ? computeStatisticsView(source, preference, clock(), timeZone) : null,
    [source, preference, clock, timeZone, todayKey]);

  return (
    <section className="statistics-pane" aria-label="Statistik Ansicht">
      <div className="statistics-heading">
        <h2>Statistik</h2>
        <p>Entwicklung der Testergebnisse in der ausgewählten Suite</p>
      </div>
      {source && statistics && <Toolbar source={source} statistics={statistics} preference={preference} update={update}
        customizing={customizing} onToggleCustomize={() => setCustomizing(open => !open)} />}
      {model.error && <div className="statistics-error" role="alert">{model.source ? `Aktualisierung fehlgeschlagen: ${model.error}` : model.error}</div>}
      {model.loading && !source && <div role="status" className="statistics-empty">Statistik wird geladen …</div>}
      {source && statistics && (statistics.suite === null
        ? <div className="statistics-empty">Die gespeicherte Suite ist nicht mehr Teil dieses Sets.</div>
        : (
          <div className={customizing ? 'statistics-workspace statistics-workspace-customizing' : 'statistics-workspace'}>
            <div className="statistics-workspace-main">
              <StatisticsBoard layout={layout} onMove={layoutActions.move} context={{
                source, statistics, preference, update, layout, setPersonalTester: layoutActions.setPersonalTester,
                getWorkItemHref, since: formatDayKey(statistics.days[0])
              } satisfies WidgetContext} />
              <UnmatchedNote count={source.unmatchedResultCount} />
            </div>
            {customizing && <WidgetCustomizer layout={layout} onChange={layoutActions.change} onMove={layoutActions.move}
              onReset={layoutActions.reset} onClose={() => setCustomizing(false)} />}
          </div>
        ))}
    </section>
  );
}

function Toolbar({ source, statistics, preference, update, customizing, onToggleCustomize }: {
  source: TestStatisticsSource; statistics: TestStatistics; preference: StatisticsPreference; update(patch: Partial<StatisticsPreference>): void;
  customizing: boolean; onToggleCustomize(): void;
}): React.ReactElement {
  const configurations = statistics.configurations;
  const missingConfiguration = preference.configurationId !== null && !configurations.some(entry => entry.id === preference.configurationId);
  const configurationValue = missingConfiguration && preference.configurationId !== null
    ? [...configurations, { id: preference.configurationId, name: `#${preference.configurationId} (nicht in dieser Suite)` }] : configurations;
  return (
    <div className="statistics-toolbar">
      <label>Suite
        <select aria-label="Suite" value={statistics.suite?.id ?? source.rootSuiteId} onChange={event => update({ suiteId: Number(event.target.value) })}>
          {source.suites.map(suite => (
            <option key={suite.id} value={suite.id}>{`${'\u00a0\u00a0'.repeat(suite.depth)}${suite.name} (#${suite.id})`}</option>
          ))}
        </select>
      </label>
      <label>Zeitraum
        <select aria-label="Zeitraum" value={preference.days} onChange={event => update({ days: Number(event.target.value) as StatisticsPeriod })}>
          {STATISTICS_PERIODS.map(days => <option key={days} value={days}>{`Letzte ${days} Tage`}</option>)}
        </select>
      </label>
      <label>Konfiguration
        <select aria-label="Konfiguration" value={preference.configurationId ?? ''}
          onChange={event => update({ configurationId: event.target.value ? Number(event.target.value) : null })}>
          <option value="">Alle Konfigurationen</option>
          {configurationValue.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
      </label>
      <label className="statistics-checkbox">
        <input type="checkbox" checked={preference.includeChildren} onChange={event => update({ includeChildren: event.target.checked })} />
        Unter-Suites einschließen
      </label>
      <button type="button" className="statistics-customize-toggle" aria-expanded={customizing} onClick={onToggleCustomize}>
        {customizing ? 'Anpassen beenden' : 'Widgets anpassen'}
      </button>
      {missingConfiguration && (
        <p className="statistics-toolbar-hint" role="note">
          Die gewählte Konfiguration hat in dieser Suite keine Test Points.{' '}
          <button type="button" className="statistics-link-button" onClick={() => update({ configurationId: null })}>Alle Konfigurationen anzeigen</button>
        </p>
      )}
    </div>
  );
}

function UnmatchedNote({ count }: { count: number }): React.ReactElement | null {
  if (count === 0) return null;
  return (
    <p className="statistics-hint" role="note">
      {count === 1
        ? '1 Result aus einer Suite dieses Sets ließ sich keinem aktuellen Test Point eindeutig zuordnen und fehlt im Verlauf.'
        : `${count} Results aus Suites dieses Sets ließen sich keinem aktuellen Test Point eindeutig zuordnen und fehlen im Verlauf.`}
    </p>
  );
}
