import { createUserPreferenceStore } from '../../shared/user-preferences/create-user-preference-store.js';
import { sanitizeStatisticsLayout, type StatisticsLayout } from '../../application/use-cases/compute-statistics-view.use-case.js';

/** Dashboard widget layout, shared by every set. */
export const statisticsLayoutStore = createUserPreferenceStore<StatisticsLayout>({
  storageKey: 'azure-testops.statistics-layout.v1',
  readFromServerCache: preferences => preferences.statisticsLayout ?? null,
  sanitize: sanitizeStatisticsLayout,
  buildPatch: value => ({ statisticsLayout: value })
});
