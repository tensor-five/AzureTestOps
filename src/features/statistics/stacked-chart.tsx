import * as React from 'react';
import {
  countOf,
  isKnownOutcomeCategory,
  outcomeCategoriesIn,
  outcomeLabel,
  type DailyOutcomeCounts,
  type OutcomeCategory,
  type OutcomeCounts
} from '../../application/use-cases/compute-statistics-view.use-case.js';
import { formatDayKey } from './statistics-format.js';

export type ChartSeries = { key: OutcomeCategory; label: string };

/** Series for the given counts: the Azure trend's four core outcomes always, every other outcome by its own name when it occurs. */
export function outcomeSeries(countsList: readonly OutcomeCounts[], options: { includeNotRun?: boolean } = {}): ChartSeries[] {
  return outcomeCategoriesIn(countsList, options).map(key => ({ key, label: outcomeLabel(key) }));
}

/** Fill class for an outcome; an outcome Azure adds later shares a neutral color but keeps its own label. */
export function outcomeFillClass(category: OutcomeCategory): string {
  return `statistics-fill-${isKnownOutcomeCategory(category) ? category : 'unrecognized'}`;
}

const MARGIN = { top: 12, right: 12, bottom: 28, left: 40 };
const DEFAULT_WIDTH = 880;

type Props = {
  data: readonly DailyOutcomeCounts[];
  series: readonly ChartSeries[];
  mode: 'area' | 'bar';
  height: number;
  label: string;
  /** Unit for the y axis and tooltip, e.g. "Test Points". */
  unit: string;
};

/** Stacked area or column chart in plain SVG; colors come from the outcome tokens in statistics.css. */
export function StackedChart({ data, series, mode, height, label, unit }: Props): React.ReactElement {
  const [width, containerRef] = useContainerWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 10);
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const totals = data.map(day => series.reduce((sum, entry) => sum + countOf(day.counts, entry.key), 0));
  const yMax = niceMax(Math.max(0, ...totals));
  const ticks = [0, 1, 2, 3, 4].map(step => (yMax / 4) * step);
  const slot = data.length > 0 ? plotWidth / data.length : plotWidth;
  const xOf = (index: number) => (mode === 'bar' ? slot * index + slot / 2 : data.length > 1 ? (plotWidth / (data.length - 1)) * index : plotWidth / 2);
  const yOf = (value: number) => plotHeight - (value / yMax) * plotHeight;
  const labelStep = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotWidth / 64))));

  const stacks = data.map(day => {
    let base = 0;
    return series.map(entry => {
      const from = base;
      base += countOf(day.counts, entry.key);
      return { from, to: base };
    });
  });

  const onMove = (event: React.MouseEvent<SVGRectElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const index = mode === 'bar' ? Math.floor(x / slot) : Math.round((x / Math.max(bounds.width, 1)) * (data.length - 1));
    setHover(Math.min(data.length - 1, Math.max(0, index)));
  };

  const summary = data.length > 0
    ? `${label}: ${series.map(entry => `${entry.label} ${countOf(data[data.length - 1].counts, entry.key)}`).join(', ')} am ${formatDayKey(data[data.length - 1].day)}.`
    : `${label}: keine Daten.`;

  return (
    <div className="statistics-chart" ref={containerRef}>
      <svg width={width} height={height} role="img" aria-label={summary}>
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {ticks.map(tick => (
            <g key={tick}>
              <line className="statistics-chart-grid" x1={0} x2={plotWidth} y1={yOf(tick)} y2={yOf(tick)} />
              <text className="statistics-chart-axis" x={-8} y={yOf(tick)} dy="0.32em" textAnchor="end">{Math.round(tick)}</text>
            </g>
          ))}
          {mode === 'area'
            ? series.map((entry, layer) => (
                <path key={entry.key} className={outcomeFillClass(entry.key)} d={areaPath(stacks.map(stack => stack[layer]), xOf, yOf)} />
              ))
            : stacks.map((stack, index) => stack.map((segment, layer) => segment.to > segment.from ? (
                <rect key={`${index}-${series[layer].key}`} className={outcomeFillClass(series[layer].key)}
                  x={xOf(index) - Math.min(slot * 0.6, 24) / 2} width={Math.min(slot * 0.6, 24)}
                  y={yOf(segment.to)} height={Math.max(yOf(segment.from) - yOf(segment.to) - 1, 1)} rx={2} />
              ) : null))}
          <line className="statistics-chart-baseline" x1={0} x2={plotWidth} y1={plotHeight} y2={plotHeight} />
          {data.map((day, index) => index % labelStep === (data.length - 1) % labelStep ? (
            <text key={day.day} className="statistics-chart-axis" x={xOf(index)} y={plotHeight + 18}
              textAnchor={mode === 'area' && index === 0 ? 'start' : mode === 'area' && index === data.length - 1 ? 'end' : 'middle'}>{formatDayKey(day.day)}</text>
          ) : null)}
          {hover !== null && mode === 'area' && <line className="statistics-chart-crosshair" x1={xOf(hover)} x2={xOf(hover)} y1={0} y2={plotHeight} />}
          {data.length > 0 && <rect className="statistics-chart-hit" x={0} y={0} width={plotWidth} height={plotHeight}
            onMouseMove={onMove} onMouseLeave={() => setHover(null)} />}
        </g>
      </svg>
      {hover !== null && data[hover] && (
        <div className="statistics-chart-tooltip" role="status"
          style={{ left: Math.min(MARGIN.left + xOf(hover) + 12, Math.max(width - 190, 0)), top: MARGIN.top }}>
          <strong>{formatDayKey(data[hover].day)}</strong>
          {[...series].reverse().map(entry => (
            <span key={entry.key}><i className={`statistics-swatch ${outcomeFillClass(entry.key)}`} aria-hidden="true" />{entry.label}<b>{countOf(data[hover].counts, entry.key)}</b></span>
          ))}
          <span className="statistics-chart-tooltip-total">{unit}<b>{totals[hover]}</b></span>
        </div>
      )}
    </div>
  );
}

export function ChartLegend({ series }: { series: readonly ChartSeries[] }): React.ReactElement {
  return (
    <ul className="statistics-legend" aria-label="Legende">
      {series.map(entry => (
        <li key={entry.key}><i className={`statistics-swatch ${outcomeFillClass(entry.key)}`} aria-hidden="true" />{entry.label}</li>
      ))}
    </ul>
  );
}

function areaPath(segments: ReadonlyArray<{ from: number; to: number }>, xOf: (index: number) => number, yOf: (value: number) => number): string {
  if (segments.length === 0) return '';
  const points = segments.length === 1 ? [segments[0], segments[0]] : segments;
  const x = (index: number) => (segments.length === 1 ? (index === 0 ? xOf(0) - 1 : xOf(0) + 1) : xOf(index));
  const top = points.map((segment, index) => `${x(index)},${yOf(segment.to)}`);
  const bottom = points.map((segment, index) => `${x(index)},${yOf(segment.from)}`).reverse();
  return `M${top.join('L')}L${bottom.join('L')}Z`;
}

/** Axis maximum for four whole-number ticks whose step is 1, 2 or 5 times a power of ten. */
export function niceMax(value: number): number {
  if (value <= 4) return 4;
  const rawStep = value / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 5, 10].find(factor => factor * magnitude >= rawStep)! * magnitude;
  return step * 4;
}

export function useContainerWidth<T extends HTMLElement>(): [number, React.RefCallback<T>] {
  const [width, setWidth] = React.useState(DEFAULT_WIDTH);
  const observer = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (!node || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(entries => {
      const next = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.current.observe(node);
  }, []);
  return [width, ref];
}
