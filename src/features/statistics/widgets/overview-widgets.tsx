import * as React from 'react';
import { percentOf, runCount, totalOf, type OutcomeCounts, type TestStatistics } from '../../../application/use-cases/compute-statistics-view.use-case.js';
import { BurndownChart } from '../burndown-chart.js';
import { ChartLegend, outcomeSeries, StackedChart } from '../stacked-chart.js';
import { formatDayKey, formatFullDayKey, formatPercent, formatSignedDelta } from '../statistics-format.js';
import type { WidgetContext } from './widget-context.js';

export function KpisWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { statistics, since } = context;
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

export function TrendWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const series = outcomeSeries(context.statistics.trend.map(day => day.counts));
  return (
    <>
      <StackedChart data={context.statistics.trend} series={series} mode="area" height={280} label="Outcome-Trend" unit="Test Points" />
      <ChartLegend series={series} />
    </>
  );
}

export function ActivityWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const series = outcomeSeries(context.statistics.activity.map(day => day.counts), { includeNotRun: false });
  return (
    <>
      <StackedChart data={context.statistics.activity} series={series} mode="bar" height={200} label="Testaktivität" unit="Results" />
      <ChartLegend series={series} />
    </>
  );
}

export function BurndownWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { burndown } = context.statistics.insights;
  const today = burndown.days[burndown.days.length - 1];
  const gap = today && today.ideal !== null ? today.open - Math.round(today.ideal) : null;
  return (
    <>
      <div className="statistics-inline-controls">
        <label>Stichtag
          <input type="date" aria-label="Stichtag" value={burndown.target ?? ''}
            onChange={event => context.update({ burndownTarget: event.target.value || undefined })} />
        </label>
        {gap !== null && (
          <span className={gap > 0 ? 'statistics-kpi-delta-bad' : 'statistics-kpi-delta-good'}>
            {gap > 0 ? `${gap} über Plan` : 'Im Plan'}
          </span>
        )}
      </div>
      <BurndownChart data={burndown.days} height={200} />
      <ul className="statistics-legend" aria-label="Legende">
        <li><i className="statistics-swatch statistics-burndown-swatch-open" aria-hidden="true" />Offene Points</li>
        {!burndown.target
          ? <li>Stichtag wählen für die Planlinie</li>
          : burndown.days[0]?.ideal === null
            ? <li>Der Stichtag liegt vor dem Zeitraum, daher gibt es keine Planlinie.</li>
            : <li><i className="statistics-swatch statistics-burndown-swatch-ideal" aria-hidden="true" />
              {`Plan von ${formatDayKey(burndown.days[0].day)} bis ${formatDayKey(burndown.target)}`}</li>}
      </ul>
    </>
  );
}
