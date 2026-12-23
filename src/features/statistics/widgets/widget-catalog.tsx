import * as React from 'react';
import { STATISTICS_WIDGET_IDS, type StatisticsWidgetId } from '../../../application/use-cases/compute-statistics-view.use-case.js';
import { ActivityWidget, BurndownWidget, KpisWidget, TrendWidget } from './overview-widgets.js';
import { AssignmentsWidget, BugFinderWidget, HeatmapWidget, PersonalWidget, TestersWidget } from './people-widgets.js';
import {
  ConfigurationsWidget,
  DurationsWidget,
  FailedWithoutBugWidget,
  FlakyWidget,
  PriorityWidget,
  StaleWidget,
  SuitesWidget,
  TransitionsWidget
} from './quality-widgets.js';
import type { WidgetContext, WidgetDefinition } from './widget-context.js';

function Badge({ tone, children }: { tone: 'warning' | 'danger'; children: React.ReactNode }): React.ReactElement {
  return <span className={`statistics-badge statistics-badge-${tone}`}>{children}</span>;
}

const DEFINITIONS: Record<StatisticsWidgetId, Omit<WidgetDefinition, 'id'>> = {
  kpis: { title: 'Kennzahlen', group: 'Überblick', description: 'Test Points, Run %, Passed %, Failed % und Prognose', Body: KpisWidget },
  trend: {
    title: 'Outcome-Trend', group: 'Überblick', description: 'Test Points je Tagesende, gestapelt nach Outcome', Body: TrendWidget,
    aside: (context: WidgetContext) => `Test Points je Tagesende, ${context.statistics.suite?.path ?? ''}`
  },
  personal: { title: 'Persönliche Bilanz', group: 'Personen', description: 'Results, Quote und Serie eines gewählten Testers', Body: PersonalWidget },
  testers: { title: 'Tester-Rangliste', group: 'Personen', description: 'Ausgeführte Results je Tester mit Passed und Failed', Body: TestersWidget,
    aside: context => `seit ${context.since}` },
  assignments: { title: 'Zugewiesen vs. erledigt', group: 'Personen', description: 'Offene Test Points je zugewiesenem Tester', Body: AssignmentsWidget,
    aside: () => 'Aktueller Stand' },
  bugFinder: { title: 'Bug-Finder', group: 'Personen', description: 'Wer hat Tests neu fehlschlagen sehen', Body: BugFinderWidget,
    aside: context => `seit ${context.since}` },
  heatmap: { title: 'Aktivitäts-Heatmap', group: 'Personen', description: 'Results je Tester und Tag', Body: HeatmapWidget },
  burndown: { title: 'Burndown Not run', group: 'Verlauf', description: 'Offene Points mit Planlinie zum Stichtag', Body: BurndownWidget },
  activity: { title: 'Testaktivität', group: 'Verlauf', description: 'Ausgeführte Results pro Tag', Body: ActivityWidget, aside: () => 'Ausgeführte Results pro Tag' },
  transitions: { title: 'Regressionen und Fixes', group: 'Qualität', description: 'Wechsel zwischen Passed und Failed im Zeitraum', Body: TransitionsWidget,
    aside: context => `seit ${context.since}` },
  failedWithoutBug: {
    title: 'Failed ohne Bug-Verknüpfung', group: 'Qualität', description: 'Fehlgeschlagene Testfälle ohne Link zur Set-Query', Body: FailedWithoutBugWidget,
    aside: context => context.statistics.failedWithoutBug.available ? <Badge tone="danger">{context.statistics.failedWithoutBug.items.length}</Badge> : null
  },
  flaky: { title: 'Flaky Tests', group: 'Qualität', description: 'Mindestens zwei Wechsel zwischen Passed und Failed', Body: FlakyWidget,
    aside: context => <Badge tone="warning">{context.statistics.flaky.total}</Badge> },
  priority: { title: 'Outcome nach Priorität', group: 'Qualität', description: 'Aktueller Stand je Priorität', Body: PriorityWidget },
  configurations: { title: 'Outcome je Konfiguration', group: 'Qualität', description: 'Aktueller Stand je Test-Konfiguration', Body: ConfigurationsWidget },
  suites: { title: 'Unter-Suites im Vergleich', group: 'Struktur', description: 'Fortschritt je Unter-Suite, Klick wählt sie aus', Body: SuitesWidget,
    aside: () => 'Aktueller Stand' },
  stale: { title: 'Liegengeblieben', group: 'Struktur', description: 'Nie oder länger nicht ausgeführte Points', Body: StaleWidget },
  durations: { title: 'Ausführungsdauer', group: 'Struktur', description: 'Median-Dauer und langsamste Testfälle', Body: DurationsWidget,
    aside: context => `seit ${context.since}` }
};

/** Every dashboard widget, in the canonical order of the layout ids. */
export const WIDGET_CATALOG: Record<StatisticsWidgetId, WidgetDefinition> = Object.fromEntries(
  STATISTICS_WIDGET_IDS.map(id => [id, { id, ...DEFINITIONS[id] }])
) as Record<StatisticsWidgetId, WidgetDefinition>;
