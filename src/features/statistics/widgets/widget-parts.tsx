import * as React from 'react';
import { countOf, percentOf, totalOf, type OutcomeCounts } from '../../../application/use-cases/compute-statistics-view.use-case.js';
import { outcomeFillClass, outcomeSeries } from '../stacked-chart.js';
import { formatPercent } from '../statistics-format.js';

/** Horizontal stacked outcome bar; segments use the shared outcome colors. */
export function OutcomeBar({ counts, includeNotRun = true }: { counts: OutcomeCounts; includeNotRun?: boolean }): React.ReactElement {
  return (
    <span className="statistics-suite-bar" aria-hidden="true">
      {outcomeSeries([counts], { includeNotRun }).map(series => countOf(counts, series.key) > 0
        ? <span key={series.key} className={outcomeFillClass(series.key)} style={{ flexGrow: countOf(counts, series.key) }}
          title={`${series.label}: ${countOf(counts, series.key)}`} /> : null)}
    </span>
  );
}

/** One labelled row with an outcome bar and a short figure, used by every grouped widget. */
export function OutcomeRow({ label, counts, value, includeNotRun, title }: {
  label: string; counts: OutcomeCounts; value: string; includeNotRun?: boolean; title?: string;
}): React.ReactElement {
  return (
    <li className="statistics-row" title={title}>
      <span className="statistics-suite-name">{label}</span>
      <OutcomeBar counts={counts} includeNotRun={includeNotRun} />
      <span className="statistics-suite-value">{value}</span>
    </li>
  );
}

export function WorkItemLink({ id, title, href }: { id: number; title: string; href: string | null }): React.ReactElement {
  const label = <><span className="statistics-id">#{id}</span> {title}</>;
  return href ? <a href={href} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
}

export function personLabel(name: string | null, fallback = 'Ohne Angabe'): string {
  return name ?? fallback;
}

/** Share of passed among passed and failed verdicts; `null` without verdicts. */
export function passRate(counts: OutcomeCounts): number | null {
  const verdicts = counts.passed + counts.failed;
  return verdicts > 0 ? percentOf(counts.passed, verdicts) : null;
}

export function passedShare(counts: OutcomeCounts): string {
  const total = totalOf(counts);
  return total > 0 ? `${formatPercent(percentOf(counts.passed, total))} passed` : 'leer';
}

/** `850 ms`, `12 s`, `3 min 4 s`, `1 h 5 min` */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

export function EmptyNote({ children }: { children: React.ReactNode }): React.ReactElement {
  return <p className="statistics-empty-inline">{children}</p>;
}

export function Facts({ items }: { items: Array<{ label: string; value: string }> }): React.ReactElement {
  return (
    <dl className="statistics-facts">
      {items.map(item => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>
  );
}
