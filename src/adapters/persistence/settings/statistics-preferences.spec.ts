import { describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
});
