import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Which language a request is shown in, and with whose name the API is asked. The API is a double.

const state = vi.hoisted(() => ({
  cookie: '',
  locale: null as string | null,
  signedIn: true,
  fetch: vi.fn(),
}));
const SECRET = vi.hoisted(() => new Uint8Array(32).fill(7));

vi.mock('react', async (original) => ({
  ...(await original<object>()),
  cache: (run: unknown) => run,
}));
vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(
      new Headers({
        host: 'admin.localhost:3002',
        cookie: state.cookie,
        'x-mp-client-address': '203.0.113.9',
      }),
    ),
  cookies: () => {
    const all = state.cookie
      .split('; ')
      .filter(Boolean)
      .map((entry) => ({
        name: entry.slice(0, entry.indexOf('=')),
        value: entry.slice(entry.indexOf('=') + 1),
      }));
    return Promise.resolve({
      getAll: () => all,
      get: (name: string) => all.find((entry) => entry.name === name),
    });
  },
}));
vi.mock('../server/config.ts', () => ({
  panelConfig: () => ({
    apiBaseUrl: 'http://api.test',
    locale: 'en-AU',
    hosts: [
      { origin: 'http://admin.localhost:3002', host: 'admin.localhost:3002', marketId: 'AU' },
    ],
    clientAddressKey: { id: 'k1', secret: SECRET },
  }),
}));
vi.mock('../server/session.ts', () => ({
  readSession: () =>
    Promise.resolve(
      state.signedIn
        ? { kind: 'signed-in', session: { accountId: 'admin-1', locale: state.locale } }
        : { kind: 'signed-out' },
    ),
}));

import { languageChoice, readPanelLanguage } from './panel-language.ts';

const SESSION = '__Host-session-admin-AU=secret';
const PREVIEW = `__Host-language-preview-AU=mlc1_${'c'.repeat(43)}`;
const TEXTS = { 'admin-panel.panel.name': 'مدیر' };
const answers: Record<string, unknown> = {};
const askedPaths = () =>
  state.fetch.mock.calls.map(([url]) => (url as string).replace('http://api.test/', ''));
const headersOf = (path: string) =>
  new Headers(
    (state.fetch.mock.calls.find(([url]) => url === `http://api.test/${path}`)![1] as RequestInit)
      .headers,
  );

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for('mondapac.admin.panel-languages')];
  Object.assign(state, { cookie: '', locale: null, signedIn: true });
  for (const key of Object.keys(answers)) delete answers[key];
  answers['languages/admin/sign-in-texts'] = { languages: ['fa', 'zh'] };
  answers['languages/admin/sign-in-texts/fa'] = { language: 'fa', messages: TEXTS };
  answers['languages/admin/panel-texts/fa'] = { language: 'fa', messages: TEXTS };
  answers['languages/admin/panel-texts/zh'] = { language: 'zh', messages: {} };
  state.fetch.mockReset().mockImplementation((url: string) => {
    const body = answers[url.replace('http://api.test/', '')];
    return Promise.resolve(
      body === undefined
        ? new Response('{}', { status: 404 })
        : new Response(JSON.stringify(body), { status: 200, headers: { etag: '"1"' } }),
    );
  });
  vi.stubGlobal('fetch', state.fetch);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const english = { language: 'en', locale: 'en-AU', preview: false };

describe('readPanelLanguage', () => {
  it("is English in the Market's locale without a choice, and asks the API nothing", async () => {
    expect(await readPanelLanguage()).toMatchObject(english);
    state.cookie = SESSION;
    expect(await readPanelLanguage()).toMatchObject(english);
    state.locale = 'en';
    state.cookie = `${SESSION}; mp-language=fa`;
    expect(await readPanelLanguage()).toMatchObject(english);
    expect(state.fetch).not.toHaveBeenCalled();
  });

  it('shows a signed-in user their own language, asked with their own session', async () => {
    Object.assign(state, { cookie: SESSION, locale: 'fa' });
    const shown = await readPanelLanguage();
    expect(shown).toMatchObject({ language: 'fa', locale: 'fa-AU', preview: false });
    expect(shown.messages).toMatchObject({ panel: { name: 'مدیر', language: 'Language' } });
    expect(askedPaths()).toEqual(['languages/admin/panel-texts/fa']);
    expect(headersOf('languages/admin/panel-texts/fa').get('cookie')).toBe(SESSION);
    state.locale = 'zh';
    expect((await readPanelLanguage()).locale).toBe('zh-Hans-AU');
  });

  it("uses this browser's language for a user who has none", async () => {
    state.cookie = `${SESSION}; mp-language=fa`;
    expect((await readPanelLanguage()).language).toBe('fa');
  });

  it('before sign-in: sends no session, and the proved address of the visitor', async () => {
    // A cookie the API no longer accepts must not leave with a public read either.
    Object.assign(state, { cookie: `${SESSION}; mp-language=fa`, signedIn: false });
    expect(await readPanelLanguage()).toMatchObject({ language: 'fa', locale: 'fa-AU' });
    for (const path of ['languages/admin/sign-in-texts', 'languages/admin/sign-in-texts/fa']) {
      const sent = headersOf(path);
      expect(sent.get('cookie') ?? '').toBe('');
      expect(sent.get('x-client-address')).toContain(';a=203.0.113.9;');
      expect(sent.get('x-market-id')).toBe('AU');
    }
  });

  it.each(['de', '../fa', 'FA', 'fa-IR'])('ignores the cookie value %s', async (value) => {
    state.cookie = `mp-language=${value}`;
    expect(await readPanelLanguage()).toMatchObject(english);
    expect(askedPaths().filter((path) => path !== 'languages/admin/sign-in-texts')).toEqual([]);
  });

  it('is English when the API is down or the language is not published any more', async () => {
    Object.assign(state, { cookie: SESSION, locale: 'ko' });
    expect(await readPanelLanguage()).toMatchObject(english);
    state.fetch.mockRejectedValue(new TypeError('refused'));
    state.locale = 'fa';
    expect(await readPanelLanguage()).toMatchObject(english);
  });

  it('shows a preview to the admin who started it, over their own language, and sends no session', async () => {
    answers['languages/admin/preview'] = {
      language: 'ar',
      messages: TEXTS,
      startedBy: 'admin-1',
    };
    Object.assign(state, { cookie: `${SESSION}; ${PREVIEW}`, locale: 'fa' });
    expect(await readPanelLanguage()).toMatchObject({
      language: 'ar',
      locale: 'ar-AU',
      preview: true,
    });
    const sent = headersOf('languages/admin/preview');
    expect(sent.get('x-language-preview')).toBe(`mlc1_${'c'.repeat(43)}`);
    expect(sent.get('cookie') ?? '').toBe('');
  });

  it.each([['admin-2'], [undefined]])(
    'does not show a signed-in admin the preview somebody else started (%s)',
    async (startedBy) => {
      answers['languages/admin/preview'] = { language: 'ar', messages: TEXTS, startedBy };
      Object.assign(state, { cookie: `${SESSION}; ${PREVIEW}`, locale: 'fa' });
      expect(await readPanelLanguage()).toMatchObject({ language: 'fa', preview: false });
      // Before sign-in nobody decides anything: the pages can be looked at.
      state.cookie = PREVIEW;
      expect(await readPanelLanguage()).toMatchObject({ language: 'ar', preview: true });
      Object.assign(state, { cookie: `${SESSION}; ${PREVIEW}`, signedIn: false });
      expect(await readPanelLanguage()).toMatchObject({ language: 'ar', preview: true });
    },
  );

  it('goes back to the own language when the API no longer confirms the preview', async () => {
    Object.assign(state, { cookie: `${SESSION}; ${PREVIEW}`, locale: 'fa' });
    expect(await readPanelLanguage()).toMatchObject({ language: 'fa', preview: false });
  });
});

describe('languageChoice', () => {
  it('is nothing to show while English is the only language', async () => {
    answers['languages/admin/sign-in-texts'] = { languages: [] };
    expect(await languageChoice(null)).toBeNull();
  });

  it("has the user's own language chosen, else the browser's, else English", async () => {
    const languages = ['en', 'fa', 'zh'];
    expect(await languageChoice(null)).toEqual({ languages, value: 'en' });
    state.cookie = 'mp-language=fa';
    expect(await languageChoice(null)).toEqual({ languages, value: 'fa' });
    expect(await languageChoice('zh')).toEqual({ languages, value: 'zh' });
    expect(await languageChoice('ko')).toEqual({ languages, value: 'en' });
  });
});
