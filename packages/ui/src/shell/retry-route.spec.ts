import { describe, expect, it, vi } from 'vitest';
import { retryRoute } from './retry-route.ts';

describe('Try again on an error page', () => {
  it('reloads when a build file did not load, and only renders again otherwise', () => {
    const reset = vi.fn();
    const reload = vi.fn();
    retryRoute(new Error('read failed'), reset, reload);
    expect([reset.mock.calls.length, reload.mock.calls.length]).toEqual([1, 0]);
    retryRoute(Object.assign(new Error('gone'), { name: 'ChunkLoadError' }), reset, reload);
    expect([reset.mock.calls.length, reload.mock.calls.length]).toEqual([1, 1]);
  });
});
