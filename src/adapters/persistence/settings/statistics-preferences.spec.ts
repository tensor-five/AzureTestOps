import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_STATISTICS_LAYOUT } from '../../../domain/test-statistics/statistics-layout.js';
import { LowdbUserPreferencesAdapter } from './lowdb-user-preferences.adapter.js';

describe('statistics preference persistence', () => {
  it('stores the selected suite per set and keeps other sets across restart', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'statistics-preferences-'));
    const file = path.join(dir, 'preferences.json');
    try {
      const adapter = new LowdbUserPreferencesAdapter(file, 'user');
      await adapter.mergePreferences({ themeMode: 'dark', setStatistics: {
        first: { suiteId: 20, days: 14, includeChildren: true, configurationId: null },
        second: { suiteId: 30, days: 90, includeChildren: false, configurationId: 2 }
      } });
      await adapter.mergePreferences({ setStatistics: { first: { suiteId: 21, days: 30, includeChildren: true, configurationId: null } } });
      const saved = await new LowdbUserPreferencesAdapter(file, 'user').getPreferences();
      expect(saved.themeMode).toBe('dark');
      expect(saved.setStatistics).toEqual({
        first: { suiteId: 21, days: 30, includeChildren: true, configurationId: null },
        second: { suiteId: 30, days: 90, includeChildren: false, configurationId: 2 }
      });
      await adapter.mergePreferences({ setStatistics: { first: {} } } as never);
      expect((await adapter.getPreferences()).setStatistics?.first).toBeUndefined();
      expect((await adapter.getPreferences()).setStatistics?.second).toBeDefined();
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('stores one widget layout for every set next to the per-set selections', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'statistics-layout-'));
    const file = path.join(dir, 'preferences.json');
    try {
      const adapter = new LowdbUserPreferencesAdapter(file, 'user');
      const layout = { ...DEFAULT_STATISTICS_LAYOUT, personalTester: 'Anna', widgets: [{ id: 'trend' as const, visible: true, width: 6 as const }] };
      await adapter.mergePreferences({ statisticsLayout: layout, setStatistics: { first: { days: 7, includeChildren: true, configurationId: null } } });
      await adapter.mergePreferences({ setStatistics: { second: { days: 30, includeChildren: true, configurationId: null } } });
      const saved = await new LowdbUserPreferencesAdapter(file, 'user').getPreferences();
      expect(saved.statisticsLayout?.personalTester).toBe('Anna');
      expect(saved.statisticsLayout?.widgets[0]).toEqual({ id: 'trend', visible: true, width: 6 });
      expect(saved.statisticsLayout?.widgets).toHaveLength(DEFAULT_STATISTICS_LAYOUT.widgets.length);
      expect(Object.keys(saved.setStatistics ?? {})).toEqual(['first', 'second']);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
