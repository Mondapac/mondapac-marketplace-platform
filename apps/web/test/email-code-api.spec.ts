import { afterEach, describe, expect, it, vi } from 'vitest';
import { startEmailCode } from '../src/account/customer-api.ts';

afterEach(() => vi.unstubAllGlobals());

describe('startEmailCode', () => {
  it('says where the code is asked for only when the form was told', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init?.body as string));
      return Promise.resolve(new Response('{"code":"email-code.sent"}', { status: 202 }));
    });
    await startEmailCode('jo@example.com');
    await startEmailCode('jo@example.com', 'popup');
    expect(bodies).toEqual([
      { email: 'jo@example.com' },
      { email: 'jo@example.com', source: 'popup' },
    ]);
  });
});
