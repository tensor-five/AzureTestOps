import type { TestStatisticsSource } from '../../application/dto/test-statistics.dto.js';
import type { SharedRead } from '../../application/ports/shared-read.port.js';
import type { TestStatisticsClientPort } from '../../application/ports/client/test-statistics-client.port.js';
import { jsonFetch } from './json-fetch.js';

export class HttpTestStatisticsAdapter implements TestStatisticsClientPort {
  async load(setId: string, signal?: AbortSignal, sharedRead?: SharedRead): Promise<TestStatisticsSource> {
    const source = await jsonFetch<TestStatisticsSource>(`/phase2/sets/${encodeURIComponent(setId)}/statistics${sharedRead ? `?refreshId=${sharedRead.refreshId}${sharedRead.preview ? '&preview=1' : ''}` : ''}`, { method: 'GET', signal });
    if (!Array.isArray(source.suites) || !Array.isArray(source.points) || !Array.isArray(source.results))
      throw new Error('Statistikdaten sind unvollständig.');
    return source;
  }
}
