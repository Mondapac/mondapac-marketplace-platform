import { describe, expect, it, vi } from 'vitest';
import {
  LANGUAGE_FAILURE_TTL_MS,
  LANGUAGE_STALE_MS,
  LANGUAGE_TTL_MS,
  offeredLanguagesOf,
  panelLanguageCode,
  panelLocaleOf,
  PanelLanguageSource,
  type LanguageRead,
} from './languages.ts';

const ENGLISH = { nav: { home: 'Home', orders: 'Orders' }, steps: ['One', 'Two'] };
const FA = { 'seller-panel.nav.home': 'خانه' };

/** An API double: answers by path, and what it was asked. */
function api(answers: Record<string, unknown>) {
  const asked: { path: string; headers: Readonly<Record<string, string>> }[] = [];
  const read: LanguageRead = (path, headers = {}) => {
    asked.push({ path, headers });
    const body = answers[path];
    if (body === undefined) return Promise.resolve({ status: 404, etag: null, body: null });
    const etag = `"${JSON.stringify(body)}"`;
    return Promise.resolve(
      headers['if-none-match'] === etag
        ? { status: 304, etag: null, body: null }
        : { status: 200, etag, body },
    );
  };
  return { asked, read, answers };
}
function source() {
  const clock = { now: 1_000_000 };
  const log = vi.fn();
  return { clock, log, texts: new PanelLanguageSource('seller', ENGLISH, () => clock.now, log) };
}

describe('codes and locales', () => {
  it('takes a bare code other than English', () => {
    expect(['fa', 'fil', 'en', 'FA', 'fa-IR', '../fa', '', null, 7].map(panelLanguageCode)).toEqual(
      ['fa', 'fil', ...Array<null>(7).fill(null)],
    );
  });

  it("gives the language the region of the Market's locale", () => {
    expect(panelLocaleOf('fa', 'en-AU')).toBe('fa-AU');
    expect(panelLocaleOf('zh-Hans', 'ms-MY')).toBe('zh-Hans-MY');
    expect(panelLocaleOf('de', 'en')).toBe('de');
  });

  it('puts English first and drops what is no code', () => {
    expect(offeredLanguagesOf({ languages: ['fa', 'en', 'fa', 'x y', 3] })).toEqual(['en', 'fa']);
    expect(offeredLanguagesOf('no list')).toEqual(['en']);
  });
});

describe('PanelLanguageSource', () => {
  it('keeps the offered languages for five seconds, per Market', async () => {
    const { texts, clock } = source();
    const { read, asked } = api({ 'languages/seller/sign-in-texts': { languages: ['fa'] } });
    await Promise.all([texts.offered('AU', read), texts.offered('AU', read)]);
    expect(await texts.offered('AU', read)).toEqual(['en', 'fa']);
    expect(asked).toHaveLength(1);
    await texts.offered('ZZ', read);
    expect(asked).toHaveLength(2);
    clock.now += LANGUAGE_TTL_MS;
    await texts.offered('AU', read);
    expect(asked).toHaveLength(3);
  });

  it('offers English alone when the API is down, logs the path and soon asks again', async () => {
    const { texts, clock, log } = source();
    const down = vi.fn<LanguageRead>(() => Promise.resolve(null));
    expect(await texts.offered('AU', down)).toEqual(['en']);
    await texts.offered('AU', down);
    expect(down).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledExactlyOnceWith({
      msg: 'panel.languages.read-failed',
      path: 'languages/seller/sign-in-texts',
      status: null,
    });
    clock.now += LANGUAGE_FAILURE_TTL_MS;
    await texts.offered('AU', down);
    expect(down).toHaveBeenCalledTimes(2);
  });

  describe('a read that fails after a good one', () => {
    const PATH = 'languages/seller/sign-in-texts/fa';
    const TEXTS = { nav: { home: 'خانه' } };
    const answering = (status: number) =>
      vi.fn<LanguageRead>(() => Promise.resolve({ status, etag: null, body: null }));
    async function filled() {
      const made = source();
      const { read } = api({ [PATH]: { language: 'fa', messages: FA } });
      expect(await made.texts.signIn('AU', 'fa', read)).toMatchObject(TEXTS);
      made.clock.now += LANGUAGE_TTL_MS;
      return { ...made, read };
    }

    it('still shows the last good texts for five minutes, then English', async () => {
      const { texts, clock } = await filled();
      const down = answering(503);
      expect(await texts.signIn('AU', 'fa', down)).toMatchObject(TEXTS);
      await texts.signIn('AU', 'fa', down);
      expect(down).toHaveBeenCalledTimes(1);
      clock.now += LANGUAGE_FAILURE_TTL_MS;
      expect(await texts.signIn('AU', 'fa', down)).toMatchObject(TEXTS);
      expect(down).toHaveBeenCalledTimes(2);
      clock.now += LANGUAGE_STALE_MS;
      expect(await texts.signIn('AU', 'fa', down)).toBeNull();
    });

    it('shows English at once when the API says the language is not published', async () => {
      const { texts } = await filled();
      expect(await texts.signIn('AU', 'fa', answering(404))).toBeNull();
      expect(await texts.signIn('AU', 'fa', answering(503))).toBeNull();
    });

    it('shows a visitor over their limit the last good texts, and keeps nothing of it', async () => {
      const { texts, read } = await filled();
      expect(await texts.signIn('AU', 'fa', answering(429))).toMatchObject(TEXTS);
      const next = vi.fn(read);
      expect(await texts.signIn('AU', 'fa', next)).toMatchObject(TEXTS);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  it('does not give another visitor the answer of one who is over their limit', async () => {
    const { texts } = source();
    const limited: LanguageRead = () => Promise.resolve({ status: 429, etag: null, body: null });
    const { read } = api({ 'languages/seller/sign-in-texts': { languages: ['fa'] } });
    expect(await Promise.all([texts.offered('AU', limited), texts.offered('AU', read)])).toEqual([
      ['en'],
      ['en', 'fa'],
    ]);
    expect(await texts.offered('AU', limited)).toEqual(['en', 'fa']);
  });

  it('puts the texts over the English; one without a translation stays English', async () => {
    const { texts } = source();
    const { read } = api({
      'languages/seller/panel-texts/fa': { language: 'fa', messages: { ...FA, 'nav.home': 'x' } },
    });
    expect(await texts.own('AU', 'fa', read)).toEqual({
      nav: { home: 'خانه', orders: 'Orders' },
      steps: ['One', 'Two'],
    });
  });

  it('asks the API for every request, and shows a kept copy only when it says "not changed"', async () => {
    const { texts } = source();
    const { read, asked } = api({
      'languages/seller/panel-texts/fa': { language: 'fa', messages: FA },
    });
    const first = await texts.own('AU', 'fa', read);
    expect(await texts.own('AU', 'fa', read)).toBe(first);
    expect(asked).toHaveLength(2);
    expect(asked[1]!.headers['if-none-match']).toBeDefined();
    // Another user whose session the API refuses gets nothing of what is kept.
    const refused: LanguageRead = () => Promise.resolve({ status: 401, etag: null, body: null });
    expect(await texts.own('AU', 'fa', refused)).toBeNull();
  });

  it('shows the new texts as soon as the API has them, and English once it is not published', async () => {
    const { texts, log } = source();
    const { read, answers } = api({
      'languages/seller/panel-texts/fa': { language: 'fa', messages: FA },
    });
    await texts.own('AU', 'fa', read);
    answers['languages/seller/panel-texts/fa'] = {
      language: 'fa',
      messages: { 'seller-panel.nav.home': 'نو' },
    };
    expect(await texts.own('AU', 'fa', read)).toMatchObject({ nav: { home: 'نو' } });
    delete answers['languages/seller/panel-texts/fa'];
    expect(await texts.own('AU', 'fa', read)).toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses an answer of another shape or another language', async () => {
    const { texts, log } = source();
    const { read } = api({
      'languages/seller/panel-texts/fa': { language: 'ar', messages: FA },
      'languages/seller/sign-in-texts/fa': { language: 'fa', messages: 'none' },
    });
    expect(await texts.own('AU', 'fa', read)).toBeNull();
    expect(await texts.signIn('AU', 'fa', read)).toBeNull();
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('reads a preview by its cookie, keeps it five seconds and forgets it when it ended', async () => {
    const { texts, clock } = source();
    const { read, asked, answers } = api({
      'languages/seller/preview': { language: 'de', messages: FA },
    });
    const preview = await texts.preview('AU', 'mlc1_a', read);
    expect(preview).toMatchObject({
      language: 'de',
      messages: { nav: { home: 'خانه' } },
      startedBy: null,
    });
    expect(asked[0]!.headers).toEqual({ 'x-language-preview': 'mlc1_a' });
    await texts.preview('AU', 'mlc1_a', read);
    expect(asked).toHaveLength(1);
    await texts.preview('AU', 'mlc1_b', read);
    expect(asked).toHaveLength(2);
    answers['languages/seller/preview'] = { language: 'de', messages: FA, startedBy: 'admin-1' };
    expect(await texts.preview('AU', 'mlc1_c', read)).toMatchObject({ startedBy: 'admin-1' });
    delete answers['languages/seller/preview'];
    clock.now += LANGUAGE_TTL_MS;
    expect(await texts.preview('AU', 'mlc1_a', read)).toBeNull();
  });
});
