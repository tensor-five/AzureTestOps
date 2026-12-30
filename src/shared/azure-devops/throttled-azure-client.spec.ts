import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AzureHttpResponse } from './azure-rest-client.js';
import { createThrottledAzureClient, readConcurrencyFromEnv } from './throttled-azure-client.js';

const ok = (headers?: Record<string, string>): AzureHttpResponse => ({ status: 200, json: {}, ...(headers ? { headers } : {}) });
afterEach(() => { vi.useRealTimers(); });

function gated() {
  const release: Array<(response: AzureHttpResponse) => void> = [];
  const get = vi.fn(() => new Promise<AzureHttpResponse>(resolve => { release.push(resolve); }));
  return { get, release };
}

describe('throttled Azure reads', () => {
  it('caps parallel reads and continues in order', async () => {
    const source = gated();
    const client = createThrottledAzureClient({ get: source.get }, { maxConcurrentReads: 2 });
    const reads = ['a', 'b', 'c'].map(url => client.get(url));
    await vi.waitFor(() => expect(source.get).toHaveBeenCalledTimes(2));
    source.release[0](ok());
    await vi.waitFor(() => expect(source.get).toHaveBeenLastCalledWith('c', undefined));
    source.release[1](ok());
    await vi.waitFor(() => expect(source.release).toHaveLength(3));
    source.release[2](ok());
    expect(await Promise.all(reads)).toHaveLength(3);
  });

  it('pauses all further reads when a successful response asks to slow down', async () => {
    vi.useFakeTimers();
    const get = vi.fn(async (url: string) => ok(url === 'first' ? { 'retry-after': '3' } : undefined));
    const client = createThrottledAzureClient({ get });
    await client.get('first');
    const next = client.get('second');
    await vi.advanceTimersByTimeAsync(2_900);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    await next;
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('drops an aborted read from the queue without blocking later ones', async () => {
    const source = gated();
    const client = createThrottledAzureClient({ get: source.get }, { maxConcurrentReads: 1 });
    const first = client.get('first');
    const controller = new AbortController();
    const aborted = client.get('aborted', { signal: controller.signal });
    const last = client.get('last');
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    source.release[0](ok());
    await first;
    await vi.waitFor(() => expect(source.release).toHaveLength(2));
    source.release[1](ok());
    await last;
    expect(source.get.mock.calls.map(call => (call as unknown[])[0])).toEqual(['first', 'last']);
  });

  it('releases its slot after transport errors and passes writes through immediately', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(ok());
    const post = vi.fn(async () => ok()), patch = vi.fn(async () => ok());
    const client = createThrottledAzureClient({ get, post, patch }, { maxConcurrentReads: 1 });
    await expect(client.get('a')).rejects.toThrow('offline');
    await client.get('b');
    await client.post!('p', { a: 1 });
    await client.patch!('q', [], { h: '1' });
    expect(post).toHaveBeenCalledWith('p', { a: 1 });
    expect(patch).toHaveBeenCalledWith('q', [], { h: '1' });
  });

  it('pauses reads when a write response asks for it', async () => {
    vi.useFakeTimers();
    try {
      const get = vi.fn(async () => ok());
      const patch = vi.fn(async () => ({ ...ok(), headers: { 'retry-after': '2' } }));
      const client = createThrottledAzureClient({ get, patch });
      await client.patch!('q', []);
      const read = client.get('a');
      await vi.advanceTimersByTimeAsync(1_900);
      expect(get).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      await read;
      expect(get).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it.each([[undefined, 32], ['', 32], ['12', 12], ['0', 32], ['33', 32], ['x', 32]])('reads the limit %s as %s', (value, expected) => {
    expect(readConcurrencyFromEnv(value)).toBe(expected);
  });
});
