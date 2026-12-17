// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { manageBody, manageDraftOf, manageProblems } from './protected-cards.tsx';
import { SeoPanel } from './seo-panel.tsx';
import { EMPTY_MANAGE, type ManageSettings, type SeoAnswer } from './types.ts';

// SEO tab phase 3: the indexing switch, Business details and Verification & analytics, saved with
// `PUT storefront/admin/seo/protected` (manage permission, two-step code asked by the API).

const call = vi.mocked(callApi);
const NONE = { title: null, description: null };

const answer = (
  manage: Partial<ManageSettings> = {},
  patch: Partial<SeoAnswer> = {},
): SeoAnswer => ({
  version: 3,
  settings: {
    indexing: manage.indexing ?? 'off',
    siteName: 'Mondapac',
    titleTemplate: '{title} | {site}',
    defaultDescription:
      'Mondapac is an online marketplace where local sellers list their products for delivery.',
    defaultShareImage: null,
    sellerPages: 'with-products',
    sameAs: [],
    pageTemplates: {
      home: NONE,
      category: NONE,
      product: NONE,
      seller: NONE,
      sellers: NONE,
      landing: NONE,
    },
    manage: { ...EMPTY_MANAGE, ...manage },
  },
  sampleDataLock: false,
  envCeiling: 'on',
  lastChanged: null,
  ...patch,
});

/** The API's flat answer of an `answer()`. */
const body = (seo: SeoAnswer) => {
  const { manage, ...rest } = seo.settings;
  return { ...seo, settings: { ...rest, ...manage } };
};

function route(queue: unknown[] = []) {
  call.mockImplementation(((method: string, path: string) => {
    if (method === 'GET' && path.startsWith('storefront/admin/seo/history')) {
      return Promise.resolve({ ok: true, status: 200, body: { items: [], next: null } });
    }
    return Promise.resolve(queue.shift());
  }) as unknown as typeof callApi);
}

const mount = (seo = answer(), canManage = true, canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SeoPanel
        initial={{ seo, iconId: null }}
        canEdit={canEdit}
        canManage={canManage}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = async () => {
  await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.clearAllMocks();
  route();
});
afterEach(cleanup);

describe('protected helpers', () => {
  it('sends every protected field, logo and ABN as saved, the address whole or not at all', () => {
    const saved: ManageSettings = {
      ...EMPTY_MANAGE,
      logo: { ref: 'x', alt: 'y' },
      abn: '53004085616',
    };
    const draft = {
      ...manageDraftOf(saved),
      legalName: ' MONDA PAC PTY LTD ',
      street: 'U 10 80 Hornibrook Esp',
      city: 'Clontarf',
      state: 'QLD',
      postcode: '4019',
      country: 'au',
      analyticsId: 'G-ABC123XYZ9',
    };
    expect(manageBody(draft, saved)).toEqual({
      ...EMPTY_MANAGE,
      logo: { ref: 'x', alt: 'y' },
      abn: '53004085616',
      legalName: 'MONDA PAC PTY LTD',
      postalAddress: {
        street: 'U 10 80 Hornibrook Esp',
        city: 'Clontarf',
        state: 'QLD',
        postcode: '4019',
        country: 'AU',
      },
      analyticsId: 'G-ABC123XYZ9',
    });
    expect(manageBody(manageDraftOf(EMPTY_MANAGE), EMPTY_MANAGE)).toEqual(EMPTY_MANAGE);
  });

  it('finds the fields the API would refuse', () => {
    const base = manageDraftOf(EMPTY_MANAGE);
    expect(manageProblems(base)).toEqual([]);
    expect(manageProblems({ ...base, city: 'Clontarf' })).toEqual([
      'street',
      'state',
      'postcode',
      'country',
    ]);
    expect(
      manageProblems({
        ...base,
        contactEmail: 'nope',
        contactPhone: '0712345678',
        googleVerification: '<meta>',
        bingVerification: 'short',
        analyticsId: 'UA-1-1',
        legalName: 'A <b>',
      }),
    ).toEqual([
      'legalName',
      'contactEmail',
      'contactPhone',
      'googleVerification',
      'bingVerification',
      'analyticsId',
    ]);
  });
});

describe('protected cards', () => {
  it('shows the cards; without the manage key there is no switch and the fields are read only', () => {
    mount(answer(), false);
    expect(screen.getByText('Business details')).toBeTruthy();
    expect(screen.getByText('Verification & analytics')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Let search engines list the site' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Legal name').disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Google Analytics 4 ID').disabled).toBe(true);
  });

  it('asks for the launch check before turning indexing on, then saves it with the protected call', async () => {
    const saved = answer({ indexing: 'on' }, { version: 4 });
    route([{ ok: true, status: 200, body: body(saved) }]);
    mount();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Let search engines list the site' }));
    const dialog = screen.getByRole('dialog', { name: 'Let search engines list the buyer site?' });
    const turnOn = within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Turn on' });
    expect(turnOn.disabled).toBe(true);
    for (const box of within(dialog).getAllByRole('checkbox')) fireEvent.click(box);
    expect(turnOn.disabled).toBe(false);
    fireEvent.click(turnOn);
    await save();
    await waitFor(() => expect(writes().length).toBe(1));
    const [method, path, sent, csrf] = writes()[0]!;
    expect([method, path, csrf]).toEqual(['PUT', 'storefront/admin/seo/protected', 'csrf']);
    expect(sent).toEqual({ expectedVersion: 3, settings: { ...EMPTY_MANAGE, indexing: 'on' } });
  });

  it('cannot turn indexing on while the shop runs on sample data', () => {
    mount(answer({}, { sampleDataLock: true }));
    const toggle = screen.getByRole('checkbox', { name: 'Let search engines list the site' });
    expect((toggle as HTMLInputElement).disabled).toBe(true);
  });

  it('turns indexing off with no checklist', async () => {
    route([{ ok: true, status: 200, body: body(answer({}, { version: 4 })) }]);
    mount(answer({ indexing: 'on' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Let search engines list the site' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await save();
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]![2]).toMatchObject({ settings: { indexing: 'off' } });
  });

  it('saves the texts first, then the protected part on the new version', async () => {
    const afterTexts = answer({}, { version: 4 });
    const afterManage = answer({ analyticsId: 'G-ABC123XYZ9' }, { version: 5 });
    route([
      { ok: true, status: 200, body: body(afterTexts) },
      { ok: true, status: 200, body: body(afterManage) },
    ]);
    mount();
    type('Site name', 'Mondapac AU');
    type('Google Analytics 4 ID', 'G-ABC123XYZ9');
    await save();
    await waitFor(() => expect(writes().length).toBe(2));
    expect(writes()[0]![1]).toBe('storefront/admin/seo');
    expect(writes()[1]![1]).toBe('storefront/admin/seo/protected');
    expect(writes()[1]![2]).toMatchObject({ expectedVersion: 4 });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('keeps the protected part in the draft when only the texts were saved', async () => {
    route([
      { ok: true, status: 200, body: body(answer({}, { version: 4 })) },
      { ok: false, failure: { status: 400, code: 'validation.failed' } },
    ]);
    mount();
    type('Site name', 'Mondapac AU');
    type('Legal name', 'MONDA PAC PTY LTD');
    await save();
    await screen.findByText(
      'The other changes are saved, but the protected settings are not. Save again to enter your code.',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Legal name').value).toBe('MONDA PAC PTY LTD');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
  });

  it('does not save a field the API would refuse', async () => {
    mount();
    type('Google Analytics 4 ID', 'UA-12345-1');
    await save();
    await screen.findAllByText('Use the measurement ID of a GA4 web stream, such as G-ABC123XYZ9.');
    expect(writes()).toEqual([]);
  });

  it('does not loop on a value the API stores normalised (email lower case, country upper)', async () => {
    const saved = answer({ contactEmail: 'info@shop.example' }, { version: 4 });
    route([{ ok: true, status: 200, body: body(saved) }]);
    mount();
    type('Contact email', 'Info@Shop.example');
    await save();
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]![2]).toMatchObject({ settings: { contactEmail: 'info@shop.example' } });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('makes no protected call when only edit fields changed', async () => {
    route([{ ok: true, status: 200, body: body(answer({}, { version: 4 })) }]);
    mount();
    type('Site name', 'Mondapac AU');
    await save();
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]![1]).toBe('storefront/admin/seo');
  });

  it('lets a manage-only admin save the protected part alone, and says what is read only', async () => {
    route([
      { ok: true, status: 200, body: body(answer({ legalName: 'X PTY LTD' }, { version: 4 })) },
    ]);
    mount(answer(), true, false);
    expect(
      screen.getByText(
        'You can change the indexing switch, business details and codes, but not the other settings.',
      ),
    ).toBeTruthy();
    type('Legal name', 'X PTY LTD');
    await save();
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]![1]).toBe('storefront/admin/seo/protected');
  });

  it('tells the admin when the protected part met a conflict after the texts were saved', async () => {
    route([
      { ok: true, status: 200, body: body(answer({}, { version: 4 })) },
      { ok: false, failure: { status: 409, code: 'storefront.conflict' } },
    ]);
    mount();
    type('Site name', 'Mondapac AU');
    type('Legal name', 'MONDA PAC PTY LTD');
    await save();
    await screen.findByText(
      'The other changes are saved, but someone changed the protected settings meanwhile. Reload the page and try again.',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Legal name').value).toBe('MONDA PAC PTY LTD');
  });
});
