export const STATISTICS_PERIODS = [7, 14, 30, 90] as const;
export type StatisticsPeriod = (typeof STATISTICS_PERIODS)[number];

/** Per-set dashboard selection persisted in lowdb. */
export type StatisticsPreference = {
  /** Selected suite; absent means the set's root suite. */
  suiteId?: number;
  days: StatisticsPeriod;
  includeChildren: boolean;
  /** `null` means every configuration. */
  configurationId: number | null;
  /** Due day (YYYY-MM-DD) for the burndown's ideal line. */
  burndownTarget?: string;
};

export const DEFAULT_STATISTICS_PREFERENCE: StatisticsPreference = { days: 14, includeChildren: true, configurationId: null };

export function sanitizeStatisticsPreference(value: unknown): StatisticsPreference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  // `{}` is the keyed-preference deletion marker and must not turn into defaults.
  if (Object.keys(raw).length === 0) return null;
  const next: StatisticsPreference = { ...DEFAULT_STATISTICS_PREFERENCE };
  if (isPositiveInt(raw.suiteId)) next.suiteId = raw.suiteId;
  if (STATISTICS_PERIODS.includes(raw.days as StatisticsPeriod)) next.days = raw.days as StatisticsPeriod;
  if (typeof raw.includeChildren === 'boolean') next.includeChildren = raw.includeChildren;
  if (isPositiveInt(raw.configurationId)) next.configurationId = raw.configurationId;
  if (typeof raw.burndownTarget === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.burndownTarget)) next.burndownTarget = raw.burndownTarget;
  return next;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
