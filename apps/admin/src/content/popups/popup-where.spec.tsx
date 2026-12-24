// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./popup-performance.tsx', () => ({ PopupPerformance: () => null }));

import { answerOf, uuid } from '../../../test/mega-menus-data.ts';
import { callApi } from '../../api/client.ts';
import { buttonKindOf } from './popup-button-path.tsx';
import { PopupEditor } from './popup-editor.tsx';
import { gatesOf, POPUP_EDIT_PERMISSION, type PopupDetail, type PopupPage } from './popup-types.ts';

// The pickers of popup upgrade PR 3.2: the pages a popup shows on, the page its button opens, and
// the sentence that says where buyers see it.

const call = vi.mocked(callApi);
const LAMB = uuid(6);
const STEAKS = uuid(3);
const SHOULDER = uuid(100);
const page = (scope: PopupPage['scope'], scopeId: string | null = null, below = false) => ({
  scope,
  scopeId,
  includeSubcategories: below,
});

function popup(pages: readonly PopupPage[], ctaPath = '/offers'): PopupDetail {
  const base = {
    format: 'modal',
    internalName: 'Eid',
    priority: 50,
    startsAt: '2026-12-20T00:00:00.000Z',
    endsAt: '2026-12-31T00:00:00.000Z',
    endsWithOffer: false,
  } as const;
  return {
    ...base,
    id: uuid(900),
    status: 'draft',
    hasDraft: true,
    updatedAt: '2026-12-19T00:00:00.000Z',
    attention: [],
    draft: {
      ...base,
      id: 'v1',
      versionNo: 1,
      content: {
        eyebrow: null,
        headline: 'Eid specials',
        body: null,
        ctaLabel: 'Shop',
        ctaPath,
        dismissLabel: null,
        image: null,
      },
      targeting: { audience: 'everyone', devices: 'all', areas: [], pages },
      timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
      createdAt: '2026-12-19T00:00:00.000Z',
      approvedAt: null,
    },
    live: null,
    blockedFields: [],
    offers: {},
    pending: false,
    submittedBy: null,
    ownDraft: false,
    versions: [],
  };
}

function edit(detail: PopupDetail, permissions = [POPUP_EDIT_PERMISSION]) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PopupEditor
        popup={detail}
        gates={gatesOf(permissions)}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const summary = () => document.querySelector('[data-where-summary]')?.textContent;
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** A choice of what the button opens. */
const kind = (name: string) =>
  fireEvent.click(
    within(screen.getByRole('radiogroup', { name: 'Button opens' })).getByRole('radio', { name }),
  );
async function choose(field: string | RegExp, option: RegExp) {
  fireEvent.click(await screen.findByRole('combobox', { name: field }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}
const sent = () =>
  call.mock.calls.find(([method]) => method === 'PUT')?.[2] as
    { content: { ctaPath: string }; targeting: { pages: unknown } } | undefined;
async function saved() {
  press('Save to draft');
  await waitFor(() => expect(sent()).toBeDefined());
  return sent()!;
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  call.mockReset();
  call.mockImplementation((method, path) =>
    Promise.resolve(
      (method === 'PUT'
        ? { ok: true, status: 200, body: popup([page('home')]) }
        : answerOf(path) === null
          ? { ok: false, failure: { status: 503, code: 'network' } }
          : { ok: true, status: 200, body: answerOf(path) }) as never,
    ),
  );
});
afterEach(cleanup);

describe('where a popup shows', () => {
  it('picks the delivery areas by name and saves their codes', async () => {
    edit(popup([page('home')]));
    await choose('Add to Delivery areas', /Greater Brisbane/u);
    press('Done');
    await choose('Add to Delivery areas', /Gold Coast.*No delivery now/u);
    expect(summary()).toBe('Shows on the home page, on phones and desktops, in 2 delivery areas.');
    expect((await saved()).targeting).toMatchObject({ areas: ['greater-brisbane', 'gold-coast'] });
  });

  it('does not count an area saved in the old form, and says so when there is no other', async () => {
    const detail = popup([page('home')]);
    const aimed = (...areas: string[]): PopupDetail => ({
      ...detail,
      draft: { ...detail.draft!, targeting: { ...detail.draft!.targeting!, areas } },
    });
    edit(aimed('greater-brisbane', uuid(71)));
    expect(summary()).toMatch(/in 1 delivery area\.$/u);
    expect(await screen.findByRole('button', { name: /^Remove Area …/u })).toBeTruthy();
    cleanup();
    edit(aimed(uuid(71)));
    expect(summary()).toMatch(/^Buyers do not see this popup: its delivery area/u);
  });

  it('names the saved pages in the fields and in one sentence', async () => {
    edit(popup([page('home'), page('category', LAMB, true), page('product', SHOULDER)]));
    await waitFor(() =>
      expect(summary()).toBe(
        'Shows on the home page, Meat and poultry › Lamb (with subcategories) and the page of Lamb shoulder, bone in, on phones and desktops, in every area.',
      ),
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Home page' }).checked).toBe(
      true,
    );
    expect(screen.getByRole('button', { name: 'Remove Lamb shoulder, bone in' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Devices' }), {
      target: { value: 'mobile' },
    });
    expect(summary()).toMatch(/on phones only, in every area\.$/u);
  });

  it('picks categories and products by name, and sends their ids', async () => {
    edit(popup([page('home')]));
    await choose('Add to Categories', /^Lamb/u);
    press('Done');
    await choose('Add to Products', /^Lamb shoulder/u);
    press('Done');
    const lamb = within(screen.getByRole('group', { name: 'Lamb' }));
    fireEvent.click(lamb.getByRole('switch', { name: 'Include subcategories' }));
    expect(summary()).toContain('Meat and poultry › Lamb (without subcategories)');
    expect((await saved()).targeting.pages).toEqual([
      { scope: 'home' },
      { scope: 'category', scopeId: LAMB, includeSubcategories: false },
      { scope: 'product', scopeId: SHOULDER },
    ]);
  });

  it('picks stores and landing pages by name, and sends their ids', async () => {
    edit(popup([page('home')]));
    await choose('Add to Stores', /^Halal Fields/u);
    press('Done');
    fireEvent.click(await screen.findByRole('combobox', { name: 'Add to Landing pages' }));
    // The other pages of the site are not offered here.
    expect(await screen.findByRole('option', { name: /^Weekend barbecue/u })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /^Help/u })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /^Weekend barbecue/u }));
    press('Done');
    expect(summary()).toBe(
      'Shows on the home page, the store Halal Fields and the landing page Weekend barbecue, on phones and desktops, in every area.',
    );
    expect((await saved()).targeting.pages).toEqual([
      { scope: 'home' },
      { scope: 'seller', scopeId: uuid(61) },
      { scope: 'landing', scopeId: uuid(50) },
    ]);
  });

  it('names the saved store and landing page, and takes them out', async () => {
    edit(popup([page('seller', uuid(61)), page('landing', uuid(50))]));
    await waitFor(() =>
      expect(summary()).toMatch(
        /^Shows on the store Halal Fields and the landing page Weekend barbecue,/u,
      ),
    );
    press('Remove Halal Fields');
    press('Remove Weekend barbecue');
    expect(summary()).toBe('No page is chosen yet, so buyers would not see this popup.');
  });

  it('gives the chosen pages back when a wider choice is undone', async () => {
    edit(popup([page('home'), page('category', STEAKS, true)]));
    await waitFor(() => expect(summary()).toContain('Steaks (with subcategories)'));
    const before = summary();
    tick('Every category page');
    expect(summary()).toMatch(/^Shows on the home page and every category page,/u);
    expect(screen.queryByRole('combobox', { name: 'Add to Categories' })).toBeNull();
    tick('Every category page');
    expect(summary()).toBe(before);
    fireEvent.click(screen.getByRole('radio', { name: 'Every page' }));
    expect(summary()).toMatch(
      /^Shows on the home page, every category page, every product page, every store and every landing page,/u,
    );
    expect(screen.queryByRole('checkbox', { name: 'Home page' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Chosen pages' }));
    expect(summary()).toBe(before);
    // Nothing differs from the saved draft.
    expect(screen.queryByRole('button', { name: 'Save to draft' })).toBeNull();
  });

  it('refuses a popup with no page, and puts the focus on the choice', () => {
    edit(popup([page('home')]));
    tick('Home page');
    expect(summary()).toBe('No page is chosen yet, so buyers would not see this popup.');
    press('Save to draft');
    expect(sent()).toBeUndefined();
    expect(screen.getByText('Choose at least one page, and at most 10 in all.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Home page' }));
    tick('Home page');
    expect(screen.queryByText('Choose at least one page, and at most 10 in all.')).toBeNull();
  });

  it('shows the names, with every control off, to an admin who may only read', async () => {
    edit(popup([page('category', LAMB, true)]), []);
    expect(await screen.findByText('Lamb')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Remove/u }).disabled).toBe(true);
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'Every product page' }).disabled,
    ).toBe(true);
  });
});

describe('what the button opens', () => {
  it('reads the kind of page from the saved path', () => {
    const product = `/p/lamb-shoulder-${SHOULDER}`;
    expect(['/', '/offers', '/help/delivery', '/l/eid'].map(buttonKindOf)).toEqual(
      Array(4).fill('page'),
    );
    expect(['/c/lamb', product, `/p/${SHOULDER}`].map(buttonKindOf)).toEqual([
      'category',
      'product',
      'product',
    ]);
    expect(['/s/family-fruit', '/search?q=lamb', '/offers?x=1'].map(buttonKindOf)).toEqual(
      Array(3).fill('address'),
    );
  });

  it('names a saved page, and offers only pages a popup may open', async () => {
    edit(popup([page('home')], '/sellers'));
    const field = await screen.findByRole('combobox', { name: 'Page' });
    await waitFor(() => expect(field.textContent).toContain('Sellers'));
    fireEvent.click(field);
    expect(await screen.findByRole('option', { name: /^Weekend barbecue/u })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /^Gift cards/u })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /^Weekend barbecue/u }));
    expect((await saved()).content.ctaPath).toBe('/l/weekend-barbecue');
  });

  it('writes the path of a category and of a product', async () => {
    edit(popup([page('home')]));
    kind('Category');
    await choose('Category', /^Lamb/u);
    press('Save to draft');
    await waitFor(() => expect(sent()?.content.ctaPath).toBe('/c/lamb'));
    cleanup();
    call.mockClear();
    edit(popup([page('home')]));
    kind('Product');
    await choose('Product', /^Lamb shoulder/u);
    expect((await saved()).content.ctaPath).toBe(`/p/${SHOULDER}`);
  });

  it('asks for a choice once the kind changed, and keeps an address as it is typed', async () => {
    edit(popup([page('home')]));
    kind('Category');
    press('Save to draft');
    expect(sent()).toBeUndefined();
    expect(screen.getByText(/^Choose what the button opens/u)).toBeTruthy();
    kind('Other address');
    const address = screen.getByRole('textbox', { name: 'Address on this site' });
    fireEvent.change(address, { target: { value: '/offers' } });
    expect(screen.getByRole('textbox', { name: 'Address on this site' })).toBe(address);
    fireEvent.change(address, { target: { value: '/s/family-fruit' } });
    expect((await saved()).content.ctaPath).toBe('/s/family-fruit');
  });
});
