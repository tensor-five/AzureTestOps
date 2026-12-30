import { parseRetryAfterMilliseconds } from '../utils/retry.js';
import type { AzureHttpResponse, AzureRestHttpClient } from './azure-rest-client.js';

type Options = { maxConcurrentReads?: number; now?: () => number };
export const DEFAULT_MAX_CONCURRENT_READS = 32;

/**
 * One process-wide limit for Azure reads, whichever views are loading.
 * Azure may ask clients to slow down with `Retry-After` even on successful responses;
 * all further reads then wait together instead of running into HTTP 429 one by one.
 * Writes are never delayed or repeated.
 */
export function createThrottledAzureClient(client: AzureRestHttpClient, options: Options = {}): AzureRestHttpClient {
  const limit = Math.max(1, options.maxConcurrentReads ?? DEFAULT_MAX_CONCURRENT_READS);
  const now = options.now ?? Date.now;
  const queue: Array<() => void> = [];
  let active = 0, pausedUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drain = (): void => {
    const wait = pausedUntil - now();
    if (wait > 0) {
      if (queue.length > 0) timer ??= setTimeout(() => { timer = undefined; drain(); }, wait);
      return;
    }
    while (active < limit && queue.length > 0) { active++; queue.shift()!(); }
  };
  const acquire = (signal?: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
    const abort = () => {
      queue.splice(queue.indexOf(start), 1);
      if (queue.length === 0 && timer) { clearTimeout(timer); timer = undefined; }
      reject(signal!.reason);
    };
    const start = () => { signal?.removeEventListener('abort', abort); resolve(); };
    signal?.addEventListener('abort', abort, { once: true });
    queue.push(start);
    drain();
  });

  const observe = (response: AzureHttpResponse): AzureHttpResponse => {
    const retryAfter = parseRetryAfterMilliseconds(response.headers?.['retry-after']);
    if (retryAfter) pausedUntil = Math.max(pausedUntil, now() + retryAfter);
    return response;
  };

  return {
    ...(client.signal ? { signal: client.signal } : {}),
    async get(url, callOptions): Promise<AzureHttpResponse> {
      callOptions?.signal?.throwIfAborted();
      await acquire(callOptions?.signal);
      try {
        return observe(await client.get(url, callOptions));
      } finally { active--; drain(); }
    },
    ...(client.post ? { post: (url: string, body: unknown) => client.post!(url, body).then(observe) } : {}),
    ...(client.patch ? { patch: (url: string, body: unknown, headers?: Record<string, string>) => client.patch!(url, body, headers).then(observe) } : {})
  };
}

/** `ADO_READ_CONCURRENCY` can lower the limit, e.g. when Azure throttles; invalid values keep the default. */
export function readConcurrencyFromEnv(value: string | undefined): number {
  const parsed = Number(value?.trim() || NaN);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= DEFAULT_MAX_CONCURRENT_READS ? parsed : DEFAULT_MAX_CONCURRENT_READS;
}
