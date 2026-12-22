/** Column spans on the dashboard's 12-column grid: ¼, ⅓, ½, ⅔ and full width. */
export const WIDGET_WIDTHS = [3, 4, 6, 8, 12] as const;
export type WidgetWidth = (typeof WIDGET_WIDTHS)[number];

export const STATISTICS_WIDGET_IDS = [
  'kpis', 'trend', 'personal', 'testers', 'transitions', 'assignments', 'bugFinder', 'burndown', 'heatmap',
  'failedWithoutBug', 'activity', 'suites', 'flaky', 'stale', 'priority', 'configurations', 'durations'
] as const;
export type StatisticsWidgetId = (typeof STATISTICS_WIDGET_IDS)[number];

export type WidgetPlacement = { id: StatisticsWidgetId; visible: boolean; width: WidgetWidth };

/** Personal dashboard layout, shared by every set. */
export type StatisticsLayout = {
  widgets: WidgetPlacement[];
  /** Person shown in the personal summary; `null` until chosen. */
  personalTester: string | null;
};

const DEFAULT_PLACEMENTS: Record<StatisticsWidgetId, Omit<WidgetPlacement, 'id'>> = {
  kpis: { visible: true, width: 12 },
  trend: { visible: true, width: 8 },
  personal: { visible: true, width: 4 },
  testers: { visible: true, width: 6 },
  transitions: { visible: true, width: 6 },
  assignments: { visible: true, width: 4 },
  bugFinder: { visible: true, width: 4 },
  burndown: { visible: true, width: 4 },
  heatmap: { visible: false, width: 12 },
  failedWithoutBug: { visible: false, width: 6 },
  activity: { visible: false, width: 6 },
  suites: { visible: false, width: 6 },
  flaky: { visible: false, width: 6 },
  stale: { visible: false, width: 4 },
  priority: { visible: false, width: 6 },
  configurations: { visible: false, width: 6 },
  durations: { visible: false, width: 6 }
};

export const DEFAULT_STATISTICS_LAYOUT: StatisticsLayout = {
  widgets: STATISTICS_WIDGET_IDS.map(id => ({ id, ...DEFAULT_PLACEMENTS[id] })),
  personalTester: null
};

export function isStatisticsWidgetId(value: unknown): value is StatisticsWidgetId {
  return typeof value === 'string' && (STATISTICS_WIDGET_IDS as readonly string[]).includes(value);
}

export function isWidgetWidth(value: unknown): value is WidgetWidth {
  return typeof value === 'number' && (WIDGET_WIDTHS as readonly number[]).includes(value);
}

/**
 * Restores a stored layout: unknown or duplicate widgets are dropped, invalid
 * fields fall back to their defaults, and widgets added in later versions are
 * appended with their default placement so the stored order stays intact.
 */
export function sanitizeStatisticsLayout(value: unknown): StatisticsLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const seen = new Set<StatisticsWidgetId>();
  const widgets: WidgetPlacement[] = [];
  for (const raw of Array.isArray(candidate.widgets) ? candidate.widgets : []) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    if (!isStatisticsWidgetId(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const fallback = DEFAULT_PLACEMENTS[entry.id];
    widgets.push({
      id: entry.id,
      visible: typeof entry.visible === 'boolean' ? entry.visible : fallback.visible,
      width: isWidgetWidth(entry.width) ? entry.width : fallback.width
    });
  }
  for (const id of STATISTICS_WIDGET_IDS) if (!seen.has(id)) widgets.push({ id, ...DEFAULT_PLACEMENTS[id] });
  const tester = typeof candidate.personalTester === 'string' && candidate.personalTester.trim() ? candidate.personalTester.trim() : null;
  return { widgets, personalTester: tester };
}

/** Moves a widget to `targetIndex` (clamped), keeping the relative order of all others. */
export function moveWidget(layout: StatisticsLayout, id: StatisticsWidgetId, targetIndex: number): StatisticsLayout {
  const from = layout.widgets.findIndex(widget => widget.id === id);
  if (from < 0) return layout;
  const widgets = [...layout.widgets];
  const [moved] = widgets.splice(from, 1);
  widgets.splice(Math.max(0, Math.min(widgets.length, targetIndex)), 0, moved);
  return { ...layout, widgets };
}

export function updateWidget(layout: StatisticsLayout, id: StatisticsWidgetId, patch: Partial<Omit<WidgetPlacement, 'id'>>): StatisticsLayout {
  return { ...layout, widgets: layout.widgets.map(widget => widget.id === id ? { ...widget, ...patch } : widget) };
}
