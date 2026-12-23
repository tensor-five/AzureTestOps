import { describe, expect, it } from 'vitest';
import { sanitizeUserPreferences } from '../../shared/user-preferences/user-preferences.schema.js';
import { DEFAULT_STATISTICS_PREFERENCE, sanitizeStatisticsPreference } from './statistics-preference.js';

describe('sanitizeStatisticsPreference', () => {
  it('keeps valid selections', () => {
    expect(sanitizeStatisticsPreference({ suiteId: 12, days: 30, includeChildren: false, configurationId: 4 }))
      .toEqual({ suiteId: 12, days: 30, includeChildren: false, configurationId: 4 });
  });

  it('keeps a valid burndown due day and drops malformed ones', () => {
    expect(sanitizeStatisticsPreference({ days: 14, burndownTarget: '2027-01-15' })).toMatchObject({ burndownTarget: '2027-01-15' });
    expect(sanitizeStatisticsPreference({ days: 14, burndownTarget: '15.01.2027' })).not.toHaveProperty('burndownTarget');
  });

  it('falls back to defaults for invalid fields and rejects non-objects', () => {
    expect(sanitizeStatisticsPreference({ suiteId: -1, days: 5, includeChildren: 'yes', configurationId: 1.5 })).toEqual(DEFAULT_STATISTICS_PREFERENCE);
    expect(sanitizeStatisticsPreference(null)).toBeNull();
    expect(sanitizeStatisticsPreference([1])).toBeNull();
  });

  it('is persisted per set in the user preferences schema', () => {
    expect(sanitizeUserPreferences({ setStatistics: { ' a ': { suiteId: 3, days: 7 }, b: 'broken', ' ': { days: 7 } } }).setStatistics)
      .toEqual({ a: { suiteId: 3, days: 7, includeChildren: true, configurationId: null } });
  });
});
