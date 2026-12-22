import * as React from 'react';
import { useClientPorts } from '../../app/composition/client-ports-context.js';
import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import {
  computeStatisticsView,
  currentDayKey,
  DEFAULT_STATISTICS_PREFERENCE,
  percentOf,
  runCount,
  STATISTICS_PERIODS,
  totalOf,
  type OutcomeCounts,
  type StatisticsPeriod,
  type StatisticsPreference,
  type TestStatistics
} from '../../application/use-cases/compute-statistics-view.use-case.js';
import { currentTimeZone } from '../../shared/utils/time-zone-day-key.js';
import { ChartLegend, OUTCOME_SERIES, StackedChart } from './stacked-chart.js';
import { formatDayKey, formatFullDayKey, formatPercent, formatSignedDelta } from './statistics-format.js';
import { statisticsPreferenceStore } from './statistics-preference-store.js';
import { useTestStatistics } from './use-test-statistics.js';
import './statistics.css';

export type StatisticsRefreshState = { refresh(): void; loading: boolean; pending: boolean; lastUpdatedAt: number | null; cachedData: boolean; failed: boolean };

type Props = {
  setId: string;
  getWorkItemHref?: (workItemId: number) => string | null;
  onRefreshStateChange?: (state: StatisticsRefreshState | null) => void;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
};

const ACTIVITY_SERIES = OUTCOME_SERIES.filter(series => series.key !== 'notRun');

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
      {source && statistics && <Toolbar source={source} statistics={statistics} preference={preference} update={update} />}
      {model.error && <div className="statistics-error" role="alert">{model.source ? `Aktualisierung fehlgeschlagen: ${model.error}` : model.error}</div>}
      {model.loading && !source && <div role="status" className="statistics-empty">Statistik wird geladen …</div>}
      {source && statistics && (statistics.suite === null
        ? <div className="statistics-empty">Die gespeicherte Suite ist nicht mehr Teil dieses Sets.</div>
        : <Dashboard source={source} statistics={statistics} update={update} getWorkItemHref={getWorkItemHref} />)}
    </section>
  );
}

function Toolbar({ source, statistics, preference, update }: {
  source: TestStatisticsSource; statistics: TestStatistics; preference: StatisticsPreference; update(patch: Partial<StatisticsPreference>): void;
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
      {missingConfiguration && (
        <p className="statistics-toolbar-hint" role="note">
          Die gewählte Konfiguration hat in dieser Suite keine Test Points.{' '}
          <button type="button" className="statistics-link-button" onClick={() => update({ configurationId: null })}>Alle Konfigurationen anzeigen</button>
        </p>
      )}
    </div>
  );
}

function Dashboard({ source, statistics, update, getWorkItemHref }: {
  source: TestStatisticsSource; statistics: TestStatistics; update(patch: Partial<StatisticsPreference>): void;
  getWorkItemHref?: (workItemId: number) => string | null;
}): React.ReactElement {
  const since = formatDayKey(statistics.days[0]);
  return (
    <>
      <Kpis statistics={statistics} since={since} />
      <article className="statistics-card statistics-card-wide">
        <header><h3>Outcome-Trend</h3><span>Test Points je Tagesende, {statistics.suite?.path}</span></header>
        <StackedChart data={statistics.trend} series={OUTCOME_SERIES} mode="area" height={280} label="Outcome-Trend" unit="Test Points" />
        <ChartLegend series={OUTCOME_SERIES} />
      </article>
      <div className="statistics-grid">
        <article className="statistics-card">
          <header><h3>Testaktivität</h3><span>Ausgeführte Results pro Tag</span></header>
          <StackedChart data={statistics.activity} series={ACTIVITY_SERIES} mode="bar" height={200} label="Testaktivität" unit="Results" />
          <ChartLegend series={ACTIVITY_SERIES} />
        </article>
        <article className="statistics-card">
          <header><h3>Unter-Suites im Vergleich</h3><span>Aktueller Stand</span></header>
          <SuiteBreakdown statistics={statistics} onSelect={suiteId => update({ suiteId })} />
        </article>
        <article className="statistics-card">
          <header><h3>Flaky Tests</h3><span className="statistics-badge statistics-badge-warning">{statistics.flaky.total}</span></header>
          <p className="statistics-hint">Mindestens zwei Wechsel zwischen Passed und Failed seit {since}</p>
          {statistics.flaky.items.length === 0
            ? <p className="statistics-empty-inline">Keine wechselhaften Ergebnisse im Zeitraum.</p>
            : <ul className="statistics-list">{statistics.flaky.items.map(item => (
              <li key={item.pointId}>
                <WorkItemLink id={item.workItemId} title={item.title} href={getWorkItemHref?.(item.workItemId) ?? null} />
                <span>{item.configurationName ? `${item.configurationName} · ` : ''}{item.flips} Wechsel</span>
              </li>))}</ul>}
          {statistics.flaky.total > statistics.flaky.items.length && <p className="statistics-hint">{`und ${statistics.flaky.total - statistics.flaky.items.length} weitere`}</p>}
        </article>
        <article className="statistics-card">
          <header><h3>Failed ohne Bug-Verknüpfung</h3>
            {statistics.failedWithoutBug.available && <span className="statistics-badge statistics-badge-danger">{statistics.failedWithoutBug.items.length}</span>}</header>
          {!statistics.failedWithoutBug.available
            ? <p className="statistics-hint" role="note">Nicht verfügbar: {source.bugLinks.message ?? 'Die Query des Sets konnte nicht gelesen werden.'}</p>
            : statistics.failedWithoutBug.items.length === 0
              ? <p className="statistics-empty-inline">Jeder fehlgeschlagene Testfall ist mit einem Work Item der Query verknüpft.</p>
              : <ul className="statistics-list">{statistics.failedWithoutBug.items.map(item => (
                <li key={item.workItemId}>
                  <WorkItemLink id={item.workItemId} title={item.title} href={getWorkItemHref?.(item.workItemId) ?? null} />
                  <span>{item.failingSince ? `failed seit ${item.failingSinceIsLowerBound ? 'spätestens ' : ''}${formatDayKey(item.failingSince)}` : 'failed'}</span>
                </li>))}</ul>}
          <dl className="statistics-facts">
            <div><dt>Nie ausgeführt</dt><dd>{statistics.stale.neverRun}</dd></div>
            <div><dt>{`Seit ${statistics.stale.thresholdDays}+ Tagen nicht ausgeführt`}</dt><dd>{statistics.stale.notExecutedRecently}</dd></div>
          </dl>
        </article>
      </div>
      {source.unmatchedResultCount > 0 && (
        <p className="statistics-hint" role="note">
          {source.unmatchedResultCount === 1
            ? '1 Result aus einer Suite dieses Sets ließ sich keinem aktuellen Test Point eindeutig zuordnen und fehlt im Verlauf.'
            : `${source.unmatchedResultCount} Results aus Suites dieses Sets ließen sich keinem aktuellen Test Point eindeutig zuordnen und fehlen im Verlauf.`}
        </p>
      )}
    </>
  );
}

function Kpis({ statistics, since }: { statistics: TestStatistics; since: string }): React.ReactElement {
  const { current, start } = statistics;
  const total = totalOf(current);
  const share = (counts: OutcomeCounts, part: number) => percentOf(part, totalOf(counts));
  const tiles: Array<{ label: string; value: string; delta: string; tone: 'good' | 'bad' | 'neutral' }> = [
    // Azure has no membership dates, so the point total is the current set over the whole window and has no delta.
    { label: 'Test Points', value: String(total), delta: `${runCount(current)} ausgeführt, ${current.notRun} offen`, tone: 'neutral' },
    deltaTile('Run %', share(current, runCount(current)), share(start, runCount(start)), since, 1),
    deltaTile('Passed %', share(current, current.passed), share(start, start.passed), since, 1),
    deltaTile('Failed %', share(current, current.failed), share(start, start.failed), since, -1),
    { label: 'Not applicable', value: String(current.notApplicable), delta: `${formatPercent(share(current, current.notApplicable))} der Points`, tone: 'neutral' },
    forecastTile(statistics)
  ];
  return (
    <div className="statistics-kpis">
      {tiles.map(tile => (
        <div key={tile.label} className="statistics-kpi">
          <span className="statistics-kpi-label">{tile.label}</span>
          <strong className="statistics-kpi-value">{tile.value}</strong>
          <span className={`statistics-kpi-delta statistics-kpi-delta-${tile.tone}`}>{tile.delta}</span>
        </div>
      ))}
    </div>
  );
}

function deltaTile(label: string, current: number, start: number, since: string, direction: 1 | -1) {
  const delta = Math.round(current) - Math.round(start);
  const tone: 'good' | 'bad' | 'neutral' = delta === 0 ? 'neutral' : delta * direction > 0 ? 'good' : 'bad';
  return { label, value: String(Math.round(current)), delta: `${formatSignedDelta(delta, 'pp')} seit ${since}`, tone };
}

function forecastTile(statistics: TestStatistics) {
  const forecast = statistics.forecast;
  if (forecast.status === 'empty') return { label: 'Prognose 100 % run', value: '—', delta: 'Keine Test Points in der Auswahl', tone: 'neutral' as const };
  if (forecast.status === 'complete') return { label: 'Prognose 100 % run', value: 'Erreicht', delta: 'Alle Points ausgeführt', tone: 'good' as const };
  if (forecast.status === 'stalled') return { label: 'Prognose 100 % run', value: 'Offen', delta: 'Kein Fortschritt im Zeitraum', tone: 'bad' as const };
  const rate = forecast.ratePerDay.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  return { label: 'Prognose 100 % run', value: formatFullDayKey(forecast.day), delta: `bei ${rate} Points/Tag`, tone: 'neutral' as const };
}

function SuiteBreakdown({ statistics, onSelect }: { statistics: TestStatistics; onSelect(suiteId: number): void }): React.ReactElement {
  if (statistics.childSuites.length === 0) return <p className="statistics-empty-inline">Diese Suite hat keine Unter-Suites.</p>;
  return (
    <ul className="statistics-suites">
      {statistics.childSuites.map(({ suite, counts }) => {
        const total = totalOf(counts);
        return (
          <li key={suite.id}>
            <button type="button" onClick={() => onSelect(suite.id)} title={`${suite.path} auswählen`}>
              <span className="statistics-suite-name">{suite.name}</span>
              <span className="statistics-suite-bar" aria-hidden="true">
                {OUTCOME_SERIES.map(series => counts[series.key] > 0
                  ? <span key={series.key} className={`statistics-fill-${series.key}`} style={{ flexGrow: counts[series.key] }} /> : null)}
              </span>
              <span className="statistics-suite-value">{total > 0 ? `${formatPercent(percentOf(counts.passed, total))} passed` : 'leer'}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function WorkItemLink({ id, title, href }: { id: number; title: string; href: string | null }): React.ReactElement {
  const label = <><span className="statistics-id">#{id}</span> {title}</>;
  return href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
}
