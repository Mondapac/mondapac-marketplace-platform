import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addressSearchOn } from './address-search.ts';
import type { ServerGet } from './server-fetch.ts';

const get = vi.hoisted(() =>
  vi.fn<(path: string, options: object) => Promise<ServerGet<unknown>>>(),
);
vi.mock('server-only', () => ({}));
vi.mock('./server-fetch.ts', () => ({ serverGet: get }));

describe("the setup's address search", () => {
  beforeEach(() => get.mockReset());

  it('is on only when the API says so; without an answer the page is a form to type in', async () => {
    const on = async (answer: unknown) => {
      get.mockResolvedValue(answer as ServerGet<unknown>);
      return addressSearchOn();
    };
    expect(await on({ kind: 'ok', body: { on: true } })).toBe(true);
    expect(await on({ kind: 'ok', body: { on: false } })).toBe(false);
    expect(await on({ kind: 'ok', body: null })).toBe(false);
    expect(await on({ kind: 'signed-out' })).toBe(false);
    expect(await on({ kind: 'unavailable' })).toBe(false);
    expect(get).toHaveBeenCalledWith('shipping/seller-address-search', {
      timeoutMs: expect.any(Number) as number,
    });
  });
});
