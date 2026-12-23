import type * as React from 'react';
import type { TestStatisticsSource } from '../../../application/dto/test-statistics.dto.js';
import type {
  StatisticsLayout,
  StatisticsPreference,
  StatisticsWidgetId,
  TestStatistics
} from '../../../application/use-cases/compute-statistics-view.use-case.js';

/** Everything a dashboard widget may read or change. */
export type WidgetContext = {
  source: TestStatisticsSource;
  statistics: TestStatistics;
  preference: StatisticsPreference;
  update(patch: Partial<StatisticsPreference>): void;
  layout: StatisticsLayout;
  setPersonalTester(name: string | null): void;
  getWorkItemHref?: (workItemId: number) => string | null;
  /** First day of the window, formatted for labels. */
  since: string;
};

export type WidgetGroup = 'Überblick' | 'Personen' | 'Verlauf' | 'Qualität' | 'Struktur';

export type WidgetDefinition = {
  id: StatisticsWidgetId;
  title: string;
  group: WidgetGroup;
  description: string;
  /** Short context or badge shown on the right of the widget header. */
  aside?(context: WidgetContext): React.ReactNode;
  Body(props: { context: WidgetContext }): React.ReactElement;
};
