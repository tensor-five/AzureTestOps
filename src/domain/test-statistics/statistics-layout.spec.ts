import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STATISTICS_LAYOUT,
  moveWidget,
  sanitizeStatisticsLayout,
  STATISTICS_WIDGET_IDS,
  updateWidget
} from './statistics-layout.js';

const ids = (layout: { widgets: Array<{ id: string }> }) => layout.widgets.map(widget => widget.id);

describe('statistics layout', () => {
  it('keeps the stored order, repairs invalid entries and appends widgets that did not exist yet', () => {
    const layout = sanitizeStatisticsLayout({
      widgets: [
        { id: 'trend', visible: false, width: 6 },
        { id: 'unknown', visible: true, width: 6 },
        { id: 'trend', visible: true, width: 12 },
        { id: 'kpis', visible: 'ja', width: 5 },
        'kaputt'
      ],
      personalTester: '  Anna  '
    })!;
    expect(layout.widgets.slice(0, 2)).toEqual([{ id: 'trend', visible: false, width: 6 }, { id: 'kpis', visible: true, width: 12 }]);
    expect(ids(layout)).toHaveLength(STATISTICS_WIDGET_IDS.length);
    expect(new Set(ids(layout)).size).toBe(STATISTICS_WIDGET_IDS.length);
    expect(layout.personalTester).toBe('Anna');
    expect(sanitizeStatisticsLayout({})).toEqual({ ...DEFAULT_STATISTICS_LAYOUT });
    expect(sanitizeStatisticsLayout(null)).toBeNull();
    expect(sanitizeStatisticsLayout([])).toBeNull();
  });

  it('moves widgets before an upper target and after a lower one', () => {
    const start = DEFAULT_STATISTICS_LAYOUT;
    expect(ids(moveWidget(start, 'personal', 0)).slice(0, 3)).toEqual(['personal', 'kpis', 'trend']);
    expect(ids(moveWidget(start, 'kpis', 2)).slice(0, 3)).toEqual(['trend', 'personal', 'kpis']);
    expect(ids(moveWidget(start, 'kpis', 99)).at(-1)).toBe('kpis');
    expect(moveWidget(start, 'missing' as never, 0)).toBe(start);
  });

  it('updates one widget without touching the others', () => {
    const next = updateWidget(DEFAULT_STATISTICS_LAYOUT, 'trend', { width: 6 });
    expect(next.widgets.find(widget => widget.id === 'trend')).toEqual({ id: 'trend', visible: true, width: 6 });
    expect(next.widgets.filter(widget => widget.id !== 'trend')).toEqual(DEFAULT_STATISTICS_LAYOUT.widgets.filter(widget => widget.id !== 'trend'));
  });
});
