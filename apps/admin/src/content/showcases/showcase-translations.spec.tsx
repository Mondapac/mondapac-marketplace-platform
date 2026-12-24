// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseTranslationsLine, type ShowcaseTranslationRow } from './showcase-translations.tsx';
import { languageStatus } from '../../translations/own-texts.tsx';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const P = `showcase.${ID}.`;

const LANGUAGES = {
  languages: [
    {
      code: 'fa',
      englishName: 'Persian',
      nativeName: 'فارسی',
      direction: 'rtl',
      state: 'published',
      percent: 40,
    },
    {
      code: 'ar',
      englishName: 'Arabic',
      nativeName: 'العربية',
      direction: 'rtl',
      state: 'draft',
      percent: 0,
    },
  ],
};
const row = (
  key: string,
  english: string,
  status: ShowcaseTranslationRow['status'],
  text: string | null,
  version = 0,
) => ({
  key: `${P}${key}`,
  english,
  status,
  text,
  version,
  sensitive: false,
});

/** Answers the reads by path: the languages, then each language's rows. */
function answer(rows: Readonly<Record<string, readonly ReturnType<typeof row>[]>>) {
  call.mockImplementation((method, path) => {
    if (method === 'GET' && path === 'languages/admin/translation-list/languages') {
      return Promise.resolve({ ok: true, status: 200, body: LANGUAGES } as never);
    }
    if (method === 'GET' && path.startsWith('languages/admin/translations?')) {
      const language = new URLSearchParams(path.split('?')[1]).get('language')!;
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { rows: rows[language] ?? [] },
      } as never);
    }
    if (method === 'POST' && path === 'languages/admin/translations/save') {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { row: { status: 'reviewed', version: 1 } },
      } as never);
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
}

const wrap = (props: Partial<Parameters<typeof ShowcaseTranslationsLine>[0]> = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcaseTranslationsLine
        showcaseId={ID}
        canTranslate
        hasOwnTexts
        published={false}
        unsavedTexts={false}
        csrfToken="t"
        {...props}
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('showcase Translations', () => {
  it("reads each language's own texts of the showcase and sums them up", async () => {
    answer({
      fa: [
        row('subtitle', 'Fresh every Saturday', 'missing', null),
        row('title', 'Weekend deals', 'reviewed', 'تخفیف‌های آخر هفته', 1),
      ],
      ar: [row('title', 'Weekend deals', 'missing', null)],
    });
    wrap();
    expect(await screen.findByText(/Persian missing · Arabic missing/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'GET',
      `languages/admin/translations?language=fa&area=showcase&search=${encodeURIComponent(P)}&pageSize=10`,
    );
  });

  it('saves only the changed texts with the version it read, then reads again', async () => {
    answer({
      fa: [
        row('title', 'Weekend deals', 'reviewed', 'تخفیف‌های آخر هفته', 3),
        row('fallback-title', 'New arrivals', 'missing', null),
      ],
      ar: [],
    });
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Translations' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Title and subtitle in other languages',
    });
    // The title comes before the fallback title, and the English is read-only.
    const sections = within(dialog).getAllByRole('region');
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual([
      'Title',
      'Title when too few products',
    ]);
    expect(within(dialog).getByText('Weekend deals')).toBeTruthy();
    const save = within(dialog).getByRole('button', { name: 'Save translations' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    const fields = within(dialog).getAllByLabelText('Persian');
    expect(fields[0]!.getAttribute('dir')).toBe('rtl');
    fireEvent.change(fields[1]!, { target: { value: 'تازه‌ها' } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'languages/admin/translations/save',
        { language: 'fa', key: `${P}fallback-title`, text: 'تازه‌ها', expectedVersion: 0 },
        't',
      ),
    );
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows a refusal at its field and keeps the window open', async () => {
    answer({ fa: [row('title', 'Weekend deals', 'missing', null)], ar: [] });
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Translations' }));
    const dialog = await screen.findByRole('dialog');
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'translations.conflict' },
    });
    fireEvent.change(within(dialog).getByLabelText('Persian'), { target: { value: 'آخر هفته' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save translations' }));
    expect(await within(dialog).findByText(/Someone saved this text first/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says when there is nothing to translate yet, and without the key reads nothing', async () => {
    answer({ fa: [], ar: [] });
    wrap({ hasOwnTexts: false });
    expect(
      await screen.findByText(/automatic titles use the site's own translations/),
    ).toBeTruthy();
    cleanup();
    wrap({ published: true });
    expect(await screen.findByText(/translated once it is published/)).toBeTruthy();
    cleanup();
    call.mockClear();
    wrap({ canTranslate: false });
    expect(screen.getByText(/your role cannot translate texts/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('names the weakest status of a language', () => {
    expect(
      languageStatus([
        row('title', 'A', 'reviewed', 'x', 1),
        row('subtitle', 'B', 'changed', 'y', 2),
      ]),
    ).toBe('changed');
    expect(languageStatus([row('title', 'A', 'reviewed', 'x', 1)])).toBe('reviewed');
  });
});
