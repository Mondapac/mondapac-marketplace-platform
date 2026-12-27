import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  requestPasswordReset,
  resendVerification,
  signUp,
  startEmailCode,
} from '../src/account/customer-api.ts';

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

describe('the language of the page with a request that sends a mail', () => {
  const bodiesOn = async (lang: string) => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('document', { documentElement: { lang } });
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return Promise.resolve(new Response('{}', { status: 202 }));
    });
    await startEmailCode('jo@example.com');
    await signUp('jo@example.com', 'a long enough password');
    await resendVerification('jo@example.com');
    await requestPasswordReset('jo@example.com');
    return bodies;
  };

  it.each([
    ['fa', 'fa'],
    ['zh-Hans', 'zh'],
    ['fil', 'fil'],
  ])('goes with all four from a page in %s', async (lang, language) => {
    const bodies = await bodiesOn(lang);
    expect(bodies.map((body) => body.language)).toEqual([language, language, language, language]);
  });

  it.each(['en', 'en-AU', '', 'fr', 'auto'])(
    'stays away on an English page and for a language we do not have: "%s"',
    async (lang) => {
      const bodies = await bodiesOn(lang);
      expect(bodies).toHaveLength(4);
      for (const body of bodies) expect(body).not.toHaveProperty('language');
    },
  );
});
