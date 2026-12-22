import { createUserPreferenceStore } from '../../shared/user-preferences/create-user-preference-store.js';
import { sanitizeStatisticsPreference, type StatisticsPreference } from '../../application/use-cases/compute-statistics-view.use-case.js';

export const statisticsPreferenceStore = createUserPreferenceStore<StatisticsPreference>({
  storageKey: 'azure-testops.statistics.v1',
  readFromServerCache: (preferences, key) => (key ? preferences.setStatistics?.[key] : null),
  sanitize: sanitizeStatisticsPreference,
  buildPatch: (value, _preferences, key) => (key ? { setStatistics: { [key]: value } } : {})
});
