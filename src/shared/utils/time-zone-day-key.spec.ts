import { describe, expect, it } from 'vitest';
import { createDayKeyResolver, currentTimeZone } from './time-zone-day-key.js';

describe('createDayKeyResolver', () => {
  it('resolves the local calendar day in the given time zone, including DST days', () => {
    const berlin = createDayKeyResolver('Europe/Berlin');
    expect(berlin('2026-12-21T23:30:00Z')).toBe('2026-12-22');
    expect(berlin('2026-03-29T22:30:00Z')).toBe('2026-03-30');
    expect(berlin('2026-10-25T22:30:00Z')).toBe('2026-10-25');
    expect(createDayKeyResolver('UTC')('2026-12-21T23:30:00Z')).toBe('2026-12-21');
  });

  it('returns null for unparseable instants', () => {
    expect(createDayKeyResolver('UTC')('soon')).toBeNull();
  });

  it('reports a time zone', () => {
    expect(currentTimeZone()).toMatch(/\S/);
  });
});
