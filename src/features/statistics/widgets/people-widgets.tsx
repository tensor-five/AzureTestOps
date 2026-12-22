import * as React from 'react';
import type { TesterStatistics } from '../../../application/use-cases/compute-statistics-view.use-case.js';
import { formatDayKey, formatPercent } from '../statistics-format.js';
import type { WidgetContext } from './widget-context.js';
import { EmptyNote, Facts, formatDuration, OutcomeRow, passRate, personLabel } from './widget-parts.js';

const ROW_LIMIT = 8;
const HEATMAP_LIMIT = 8;

export function PersonalWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const named = context.statistics.insights.testers.filter(tester => tester.name !== null);
  if (named.length === 0) return <EmptyNote>Im Zeitraum hat niemand mit bekanntem Namen getestet.</EmptyNote>;
  const stored = context.layout.personalTester;
  // Without a stored choice the most active person is shown; a stored name without results stays selectable.
  const selectedName = stored ?? named[0].name!;
  const tester = named.find(entry => entry.name === selectedName) ?? null;
  const options = stored && !tester ? [...named.map(entry => entry.name!), stored] : named.map(entry => entry.name!);
  const rank = tester ? named.indexOf(tester) + 1 : null;
  const AUTOMATIC = '';
  return (
    <>
      <div className="statistics-inline-controls">
        <label>Tester
          <select aria-label="Tester" value={stored ?? AUTOMATIC}
            onChange={event => context.setPersonalTester(event.target.value === AUTOMATIC ? null : event.target.value)}>
            <option value={AUTOMATIC}>{`Aktivste Person (${named[0].name})`}</option>
            {options.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        {rank !== null && <span className="statistics-hint">{`Platz ${rank} von ${named.length}`}</span>}
      </div>
      {!tester
        ? <EmptyNote>{`${selectedName} hat im Zeitraum seit ${context.since} keine Results ausgeführt.`}</EmptyNote>
        : <PersonalFacts tester={tester} days={context.statistics.insights.days} />}
    </>
  );
}

function PersonalFacts({ tester, days }: { tester: TesterStatistics; days: readonly string[] }): React.ReactElement {
  const rate = passRate(tester.counts);
  const peak = Math.max(1, ...tester.perDay);
  return (
    <>
      <Facts items={[
        { label: 'Results', value: String(tester.total) },
        { label: 'Passed-Quote', value: rate === null ? '—' : formatPercent(rate) },
        { label: 'Testfälle', value: String(tester.distinctTestCases) },
        { label: 'Aktive Tage', value: String(tester.activeDays) },
        { label: 'Serie', value: tester.currentStreak === 1 ? '1 Tag' : `${tester.currentStreak} Tage` },
        { label: 'Neue Failures', value: String(tester.newFailures) },
        { label: 'Fixes bestätigt', value: String(tester.fixes) },
        { label: 'Median-Dauer', value: tester.medianDurationMs === null ? '—' : formatDuration(tester.medianDurationMs) }
      ]} />
      <div className="statistics-sparkbars" role="img" aria-label={`Results pro Tag, zuletzt aktiv am ${tester.lastActiveDay ? formatDayKey(tester.lastActiveDay) : '—'}`}>
        {tester.perDay.map((count, index) => (
          <span key={days[index]} title={`${formatDayKey(days[index])}: ${count}`} style={{ height: `${Math.max(count > 0 ? 12 : 4, (count / peak) * 100)}%` }}
            className={count > 0 ? 'statistics-sparkbar-active' : undefined} />
        ))}
      </div>
    </>
  );
}

export function TestersWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const testers = context.statistics.insights.testers;
  if (testers.length === 0) return <EmptyNote>{`Seit ${context.since} wurden keine Results ausgeführt.`}</EmptyNote>;
  return (
    <>
      <ul className="statistics-rows">
        {testers.slice(0, ROW_LIMIT).map(tester => {
          const rate = passRate(tester.counts);
          return (
            <OutcomeRow key={tester.name ?? '∅'} label={personLabel(tester.name)} counts={tester.counts} includeNotRun={false}
              value={`${tester.total} · ${rate === null ? '—' : `${formatPercent(rate)} passed`}`}
              title={`${personLabel(tester.name)}: ${tester.counts.passed} passed, ${tester.counts.failed} failed, ${tester.distinctTestCases} Testfälle`} />
          );
        })}
      </ul>
      <MoreNote total={testers.length} />
    </>
  );
}

export function AssignmentsWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const assignments = context.statistics.insights.assignments;
  if (assignments.length === 0) return <EmptyNote>Keine Test Points in der Auswahl.</EmptyNote>;
  return (
    <>
      <ul className="statistics-rows">
        {assignments.slice(0, ROW_LIMIT).map(entry => (
          <OutcomeRow key={entry.name ?? '∅'} label={personLabel(entry.name, 'Nicht zugewiesen')} counts={entry.counts}
            value={`${entry.counts.notRun} von ${entry.total} offen`} />
        ))}
      </ul>
      <MoreNote total={assignments.length} />
    </>
  );
}

export function BugFinderWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const finders = context.statistics.insights.testers.filter(tester => tester.newFailures > 0)
    .sort((left, right) => right.newFailures - left.newFailures || right.total - left.total);
  if (finders.length === 0) return <EmptyNote>{`Seit ${context.since} ist kein Test neu fehlgeschlagen.`}</EmptyNote>;
  const top = finders[0].newFailures;
  return (
    <>
      <ol className="statistics-ranking">
        {finders.slice(0, ROW_LIMIT).map(tester => (
          <li key={tester.name ?? '∅'}>
            <span className="statistics-suite-name">{personLabel(tester.name)}</span>
            <span className="statistics-ranking-bar" aria-hidden="true"><span style={{ width: `${(tester.newFailures / top) * 100}%` }} /></span>
            <span className="statistics-suite-value">{tester.newFailures === 1 ? '1 neuer Fehler' : `${tester.newFailures} neue Fehler`}</span>
          </li>
        ))}
      </ol>
      <MoreNote total={finders.length} />
    </>
  );
}

export function HeatmapWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { testers, days } = context.statistics.insights;
  if (testers.length === 0) return <EmptyNote>{`Seit ${context.since} wurden keine Results ausgeführt.`}</EmptyNote>;
  const shown = testers.slice(0, HEATMAP_LIMIT);
  const peak = Math.max(1, ...shown.flatMap(tester => tester.perDay));
  return (
    <>
      <div className="statistics-heatmap" style={{ gridTemplateColumns: `minmax(5rem, 9rem) repeat(${days.length}, minmax(0, 1fr))` }}
        role="table" aria-label="Results pro Tester und Tag">
        {shown.map(tester => (
          <div key={tester.name ?? '∅'} role="row" className="statistics-heatmap-row">
            <span role="rowheader" className="statistics-suite-name">{personLabel(tester.name)}</span>
            {tester.perDay.map((count, index) => (
              <span key={days[index]} role="cell" className="statistics-heatmap-cell" title={`${personLabel(tester.name)} · ${formatDayKey(days[index])}: ${count}`}
                aria-label={`${formatDayKey(days[index])}: ${count}`}
                style={{ opacity: count === 0 ? undefined : 0.25 + 0.75 * (count / peak) }} data-active={count > 0 ? 'true' : undefined} />
            ))}
          </div>
        ))}
      </div>
      <p className="statistics-hint">{`${formatDayKey(days[0])} bis ${formatDayKey(days[days.length - 1])}, kräftiger = mehr Results (max. ${peak} pro Tag)`}</p>
      <MoreNote total={testers.length} limit={HEATMAP_LIMIT} />
    </>
  );
}

function MoreNote({ total, limit = ROW_LIMIT }: { total: number; limit?: number }): React.ReactElement | null {
  return total > limit ? <p className="statistics-hint">{`und ${total - limit} weitere`}</p> : null;
}
