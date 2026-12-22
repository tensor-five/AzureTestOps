import * as React from 'react';
import { totalOf, type GroupedOutcomeCounts } from '../../../application/use-cases/compute-statistics-view.use-case.js';
import { formatDayKey } from '../statistics-format.js';
import type { WidgetContext } from './widget-context.js';
import { EmptyNote, Facts, formatDuration, OutcomeBar, OutcomeRow, passedShare, WorkItemLink } from './widget-parts.js';

export function TransitionsWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { transitions } = context.statistics.insights;
  return (
    <>
      <div className="statistics-transition-summary">
        <span className="statistics-transition-regression"><b>{transitions.regressions}</b> Regressionen</span>
        <span className="statistics-transition-fix"><b>{transitions.fixes}</b> Fixes</span>
      </div>
      {transitions.items.length === 0
        ? <EmptyNote>{`Seit ${context.since} hat kein Test zwischen Passed und Failed gewechselt.`}</EmptyNote>
        : <ul className="statistics-list">{transitions.items.map((item, index) => (
          // A point can change twice on one day, so the position keeps keys unique.
          <li key={`${item.pointId}-${item.day}-${item.kind}-${index}`}>
            <span className="statistics-transition-item">
              <i className={`statistics-transition-mark statistics-transition-${item.kind}`} aria-label={item.kind === 'regression' ? 'Regression' : 'Fix'}>
                {item.kind === 'regression' ? '↓' : '↑'}
              </i>
              <WorkItemLink id={item.workItemId} title={item.title} href={context.getWorkItemHref?.(item.workItemId) ?? null} />
            </span>
            <span>{[formatDayKey(item.day), item.runBy, item.configurationName].filter(Boolean).join(' · ')}</span>
          </li>))}</ul>}
    </>
  );
}

export function FailedWithoutBugWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { failedWithoutBug } = context.statistics;
  if (!failedWithoutBug.available)
    return <p className="statistics-hint" role="note">Nicht verfügbar: {context.source.bugLinks.message ?? 'Die Query des Sets konnte nicht gelesen werden.'}</p>;
  if (failedWithoutBug.items.length === 0)
    return <EmptyNote>Jeder fehlgeschlagene Testfall ist mit einem Work Item der Query verknüpft.</EmptyNote>;
  return (
    <ul className="statistics-list">{failedWithoutBug.items.map(item => (
      <li key={item.workItemId}>
        <WorkItemLink id={item.workItemId} title={item.title} href={context.getWorkItemHref?.(item.workItemId) ?? null} />
        <span>{item.failingSince ? `failed seit ${item.failingSinceIsLowerBound ? 'spätestens ' : ''}${formatDayKey(item.failingSince)}` : 'failed'}</span>
      </li>))}</ul>
  );
}

export function FlakyWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { flaky } = context.statistics;
  return (
    <>
      <p className="statistics-hint">Mindestens zwei Wechsel zwischen Passed und Failed seit {context.since}</p>
      {flaky.items.length === 0
        ? <EmptyNote>Keine wechselhaften Ergebnisse im Zeitraum.</EmptyNote>
        : <ul className="statistics-list">{flaky.items.map(item => (
          <li key={item.pointId}>
            <WorkItemLink id={item.workItemId} title={item.title} href={context.getWorkItemHref?.(item.workItemId) ?? null} />
            <span>{item.configurationName ? `${item.configurationName} · ` : ''}{item.flips} Wechsel</span>
          </li>))}</ul>}
      {flaky.total > flaky.items.length && <p className="statistics-hint">{`und ${flaky.total - flaky.items.length} weitere`}</p>}
    </>
  );
}

export function StaleWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { stale } = context.statistics;
  return <Facts items={[
    { label: 'Nie ausgeführt', value: String(stale.neverRun) },
    { label: `Seit ${stale.thresholdDays}+ Tagen nicht ausgeführt`, value: String(stale.notExecutedRecently) }
  ]} />;
}

export function SuitesWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const children = context.statistics.childSuites;
  if (children.length === 0) return <EmptyNote>Diese Suite hat keine Unter-Suites.</EmptyNote>;
  return (
    <ul className="statistics-suites">
      {children.map(({ suite, counts }) => (
        <li key={suite.id}>
          <button type="button" className="statistics-row" onClick={() => context.update({ suiteId: suite.id })} title={`${suite.path} auswählen`}>
            <span className="statistics-suite-name">{suite.name}</span>
            <OutcomeBar counts={counts} />
            <span className="statistics-suite-value">{passedShare(counts)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function GroupedOutcomeWidget({ groups, emptyText }: { groups: readonly GroupedOutcomeCounts[]; emptyText: string }): React.ReactElement {
  if (groups.length === 0) return <EmptyNote>{emptyText}</EmptyNote>;
  return (
    <ul className="statistics-rows">
      {groups.map(group => (
        <OutcomeRow key={group.key} label={group.label} counts={group.counts} value={`${passedShare(group.counts)} · ${totalOf(group.counts)}`} />
      ))}
    </ul>
  );
}

export function PriorityWidget({ context }: { context: WidgetContext }): React.ReactElement {
  return <GroupedOutcomeWidget groups={context.statistics.insights.byPriority} emptyText="Keine Test Points in der Auswahl." />;
}

export function ConfigurationsWidget({ context }: { context: WidgetContext }): React.ReactElement {
  return <GroupedOutcomeWidget groups={context.statistics.insights.byConfiguration} emptyText="Keine Test Points in der Auswahl." />;
}

export function DurationsWidget({ context }: { context: WidgetContext }): React.ReactElement {
  const { durations } = context.statistics.insights;
  if (durations.sampleCount === 0) return <EmptyNote>{`Azure meldet für die Results seit ${context.since} keine Ausführungsdauer.`}</EmptyNote>;
  return (
    <>
      <Facts items={[
        { label: 'Median pro Result', value: formatDuration(durations.medianMs ?? 0) },
        { label: `Summe (${durations.sampleCount} Results)`, value: formatDuration(durations.totalMs) }
      ]} />
      <ul className="statistics-list">{durations.slowest.map(item => (
        <li key={item.workItemId}>
          <WorkItemLink id={item.workItemId} title={item.title} href={context.getWorkItemHref?.(item.workItemId) ?? null} />
          <span>{`${formatDuration(item.medianMs)} · ${item.runs}×`}</span>
        </li>))}</ul>
    </>
  );
}
