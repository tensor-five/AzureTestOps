import type { SharedRead } from '../shared-read.port.js';
import type { TestStatisticsSource } from '../../dto/test-statistics.dto.js';

/** Browser-side read port for the statistics dashboard source of one set. */
export interface TestStatisticsClientPort {
  load(setId: string, signal?: AbortSignal, sharedRead?: SharedRead): Promise<TestStatisticsSource>;
}
