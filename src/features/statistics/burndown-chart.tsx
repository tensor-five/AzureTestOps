import * as React from 'react';
import { niceMax, useContainerWidth } from './stacked-chart.js';
import { formatDayKey } from './statistics-format.js';

export type BurndownPoint = { day: string; open: number; ideal: number | null };

const MARGIN = { top: 12, right: 12, bottom: 28, left: 36 };

/** Open not-run points per day as a line, with an optional dashed ideal line to the due day. */
export function BurndownChart({ data, height }: { data: readonly BurndownPoint[]; height: number }): React.ReactElement {
  const [width, containerRef] = useContainerWidth<HTMLDivElement>();
  const [hover, setHover] = React.useState<number | null>(null);
  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 10);
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const yMax = niceMax(Math.max(0, ...data.map(point => Math.max(point.open, point.ideal ?? 0))));
  const xOf = (index: number) => (data.length > 1 ? (plotWidth / (data.length - 1)) * index : plotWidth / 2);
  const yOf = (value: number) => plotHeight - (value / yMax) * plotHeight;
  const line = (values: Array<number | null>) => values
    .map((value, index) => (value === null ? null : `${xOf(index)},${yOf(value)}`)).filter(Boolean).join(' ');
  const labelStep = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotWidth / 64))));
  const last = data[data.length - 1];
  const summary = last
    ? `Burndown: ${last.open} offene Test Points am ${formatDayKey(last.day)}${last.ideal !== null ? `, Plan ${Math.round(last.ideal)}` : ''}.`
    : 'Burndown: keine Daten.';
  const onMove = (event: React.MouseEvent<SVGRectElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const index = Math.round(((event.clientX - bounds.left) / Math.max(bounds.width, 1)) * (data.length - 1));
    setHover(Math.min(data.length - 1, Math.max(0, index)));
  };
  return (
    <div className="statistics-chart" ref={containerRef}>
      <svg width={width} height={height} role="img" aria-label={summary}>
        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
          {[0, 1, 2, 3, 4].map(step => (yMax / 4) * step).map(tick => (
            <g key={tick}>
              <line className="statistics-chart-grid" x1={0} x2={plotWidth} y1={yOf(tick)} y2={yOf(tick)} />
              <text className="statistics-chart-axis" x={-8} y={yOf(tick)} dy="0.32em" textAnchor="end">{Math.round(tick)}</text>
            </g>
          ))}
          <polyline className="statistics-burndown-ideal" points={line(data.map(point => point.ideal))} />
          <polyline className="statistics-burndown-open" points={line(data.map(point => point.open))} />
          <line className="statistics-chart-baseline" x1={0} x2={plotWidth} y1={plotHeight} y2={plotHeight} />
          {data.map((point, index) => index % labelStep === (data.length - 1) % labelStep ? (
            <text key={point.day} className="statistics-chart-axis" x={xOf(index)} y={plotHeight + 18}
              textAnchor={index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle'}>{formatDayKey(point.day)}</text>
          ) : null)}
          {hover !== null && <line className="statistics-chart-crosshair" x1={xOf(hover)} x2={xOf(hover)} y1={0} y2={plotHeight} />}
          {data.length > 0 && <rect className="statistics-chart-hit" x={0} y={0} width={plotWidth} height={plotHeight}
            onMouseMove={onMove} onMouseLeave={() => setHover(null)} />}
        </g>
      </svg>
      {hover !== null && data[hover] && (
        <div className="statistics-chart-tooltip" role="status" style={{ left: Math.min(MARGIN.left + xOf(hover) + 12, Math.max(width - 170, 0)), top: MARGIN.top }}>
          <strong>{formatDayKey(data[hover].day)}</strong>
          <span><i className="statistics-swatch statistics-burndown-swatch-open" aria-hidden="true" />Offen<b>{data[hover].open}</b></span>
          {data[hover].ideal !== null && (
            <span><i className="statistics-swatch statistics-burndown-swatch-ideal" aria-hidden="true" />Plan<b>{Math.round(data[hover].ideal!)}</b></span>
          )}
        </div>
      )}
    </div>
  );
}
