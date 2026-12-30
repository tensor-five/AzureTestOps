import * as React from 'react';
import { pageRefresh } from '../../shared/ui/data-refresh.js';
import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import type { TestStatisticsClientPort } from '../../application/ports/client/test-statistics-client.port.js';
import { snapshotDataTimestamp } from '../../shared/ui/snapshot-data-timestamp.js';

export type TestStatisticsState = {
  source: TestStatisticsSource | null;
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  reload(): void;
};

/**
 * Loads the statistics source of one set and keeps the previous source
 * visible while a refresh runs or after it failed. Abandoned reads are aborted.
 *
 * Loaded data of any age is shown at once. Whatever predates the current refresh
 * (page load or „Refresh“ in any view) is then reread in the background.
 */
export function useTestStatistics(setId: string, port: TestStatisticsClientPort | undefined): TestStatisticsState {
  const [source, setSource] = React.useState<TestStatisticsSource | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [generation, setGeneration] = React.useState(0);

  React.useEffect(() => {
    if (!port) {
      setError('Statistik ist in dieser Laufzeit nicht verfügbar.');
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const refreshId = pageRefresh.current;
    const read = async () => {
      if (generation === 0) {
        // Older data may no longer fit together; a failed preview must not block the current read.
        const preview = await port.load(setId, controller.signal, { refreshId, preview: true }).catch(() => null);
        if (controller.signal.aborted) return;
        if (preview) setSource(preview);
        if (preview && !preview.freshness.outdated) return;
      }
      const current = await port.load(setId, controller.signal, { refreshId });
      if (!controller.signal.aborted) setSource(current);
    };
    read().catch(
      (reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : 'Statistik konnte nicht geladen werden.');
      }
    ).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [port, setId, generation]);

  const reload = React.useCallback(() => { pageRefresh.renew(); setGeneration(value => value + 1); }, []);
  const lastUpdatedAt = source ? snapshotDataTimestamp(source.freshness, Date.parse(source.loadedAt)) : null;
  return { source, loading, error, lastUpdatedAt, reload };
}
