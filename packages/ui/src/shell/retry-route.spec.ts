import { describe, expect, it, vi } from 'vitest';
import { retryRoute } from './retry-route.ts';

describe('Try again on an error page', () => {
  it.each(['ChunkLoadError', 'UnrecognizedActionError'])('reloads on %s, and only then', (name) => {
    const retry = vi.fn();
    const reload = vi.fn();
    retryRoute(new Error('read failed'), retry, reload);
    expect([retry.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0]);
    retryRoute(Object.assign(new Error('gone'), { name }), retry, reload);
    expect([retry.mock.calls.length, reload.mock.calls.length]).toEqual([1, 1]);
  });
});
