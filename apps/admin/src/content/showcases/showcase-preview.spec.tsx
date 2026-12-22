// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcasePreview, previewTextsIn } from './showcase-preview.tsx';
import type { ShowcaseLanguageTexts } from './showcase-translations.tsx';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const P = `showcase.${ID}.`;
const persian = (
  rows: readonly { key: string; english: string; status: string; text: string | null }[],
): ShowcaseLanguageTexts =>
  ({
    language: { code: 'fa', englishName: 'Persian', direction: 'rtl' },
    rows: rows.map((row) => ({ ...row, version: 1, sensitive: false })),
  }) as never;

describe('previewTextsIn: what a language’s buyers see (design v5 section 5)', () => {
  const shown = { title: 'Weekend deals', subtitle: 'Fresh every Friday' };

  it('shows a Reviewed translation of exactly this English, else English', () => {
    const fa = persian([
      { key: `${P}title`, english: 'Weekend deals', status: 'reviewed', text: 'پیشنهاد آخر هفته' },
      { key: `${P}subtitle`, english: 'Fresh every Friday', status: 'draft', text: 'تازه' },
    ]);
    expect(previewTextsIn(ID, 'source', shown, fa)).toEqual({
      title: 'پیشنهاد آخر هفته',
      subtitle: 'Fresh every Friday',
    });
  });

  it('keeps English when the reviewed translation is of an older English (unsaved or unpublished change)', () => {
    const fa = persian([
      { key: `${P}title`, english: 'Old deals', status: 'reviewed', text: 'قدیمی' },
    ]);
    expect(previewTextsIn(ID, 'source', shown, fa).title).toBe('Weekend deals');
  });

  it('uses the fallback’s own title on the fallback, and leaves an automatic title automatic', () => {
    const fa = persian([
      { key: `${P}title`, english: 'Weekend deals', status: 'reviewed', text: 'عنوان' },
      { key: `${P}fallback-title`, english: 'New in', status: 'reviewed', text: 'تازه‌ها' },
    ]);
    expect(previewTextsIn(ID, 'fallback', { title: 'New in', subtitle: null }, fa)).toEqual({
      title: 'تازه‌ها',
      subtitle: null,
    });
    expect(previewTextsIn(ID, 'source', { title: null, subtitle: null }, fa).title).toBeNull();
    expect(previewTextsIn(ID, 'source', shown, undefined)).toBe(shown);
  });
});

describe('Preview language picker', () => {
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

  function answer() {
    call.mockImplementation((method, path) => {
      if (method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            from: 'source',
            showcase: {
              title: 'Weekend deals',
              subtitle: null,
              layout: 'carousel',
              rows: null,
              ranked: false,
              items: [],
            },
          },
        } as never);
      }
      if (path === 'languages/admin/translation-list/languages') {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            languages: [
              {
                code: 'fa',
                englishName: 'Persian',
                nativeName: 'فارسی',
                direction: 'rtl',
                state: 'published',
                percent: 1,
              },
            ],
          },
        } as never);
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: {
          rows: [
            {
              key: `${P}title`,
              english: 'Weekend deals',
              status: 'reviewed',
              text: 'پیشنهاد آخر هفته',
              version: 1,
              sensitive: false,
            },
          ],
        },
      } as never);
    });
  }
  const open = (canTranslate: boolean) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ShowcasePreview
          open
          onClose={vi.fn()}
          body={{ content: 'product' }}
          csrfToken="tok"
          unsaved={false}
          showcaseId={ID}
          canTranslate={canTranslate}
        />
      </NextIntlClientProvider>,
    );

  it('shows the title as Persian buyers see it once Persian is chosen', async () => {
    answer();
    open(true);
    const picker = (await screen.findAllByLabelText('Title language'))[0]!;
    expect(screen.getAllByRole('heading', { name: 'Weekend deals' }).length).toBeGreaterThan(0);
    fireEvent.change(picker, { target: { value: 'fa' } });
    const heading = (await screen.findAllByRole('heading', { name: 'پیشنهاد آخر هفته' }))[0]!;
    expect(heading.closest('[lang]')?.getAttribute('lang')).toBe('fa');
  });

  it('has no picker and reads no translations without the translation key', async () => {
    answer();
    open(false);
    await screen.findAllByRole('heading', { name: 'Weekend deals' });
    expect(screen.queryByLabelText('Title language')).toBeNull();
    expect(call.mock.calls.some(([, path]) => path.startsWith('languages/'))).toBe(false);
  });
});

describe('Preview of a row related to the open product', () => {
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  const PRODUCT = '0190a000-0000-7000-8000-0000000000b1';
  const open = () =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ShowcasePreview
          open
          onClose={vi.fn()}
          body={{ content: 'product', config: { source: { kind: 'similar' } } }}
          csrfToken="tok"
          unsaved={false}
          related
        />
      </NextIntlClientProvider>,
    );
  const posted = () => call.mock.calls.filter(([method]) => method === 'POST');

  it('asks for a product first and reads nothing until one is chosen', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { items: [] } } as never);
    open();
    expect(await screen.findByText('Choose a product above to see this row.')).toBeTruthy();
    expect(posted()).toHaveLength(0);
  });

  it('sends the chosen product with the draft, and asks again for another product', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'POST'
          ? ({
              ok: true,
              status: 200,
              body: {
                from: 'source',
                showcase: {
                  title: 'Similar',
                  subtitle: null,
                  layout: 'carousel',
                  rows: null,
                  ranked: false,
                  items: [],
                },
              },
            } as never)
          : ({
              ok: true,
              status: 200,
              body: {
                items: [
                  {
                    productId: PRODUCT,
                    name: 'Red lentils',
                    productCode: 'P1',
                    primaryImageId: null,
                    status: 'published',
                    offerCount: 1,
                  },
                ],
                total: 1,
              },
            } as never),
      ),
    );
    open();
    fireEvent.click(
      (await screen.findAllByRole('combobox', { name: 'Product open on the page' }))[0]!,
    );
    fireEvent.click(await screen.findByRole('option', { name: /Red lentils/ }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]![2]).toMatchObject({ content: 'product', product: PRODUCT });
    expect((await screen.findAllByText('Red lentils')).length).toBeGreaterThan(0);
  });
});
