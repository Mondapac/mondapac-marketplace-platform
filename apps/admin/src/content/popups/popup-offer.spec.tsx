// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { answerOf } from '../../../test/mega-menus-data.ts';
import { PopupEditor } from './popup-editor.tsx';
import {
  gatesOf,
  popupOfferKey,
  POPUP_APPROVE_PERMISSION,
  POPUP_EDIT_PERMISSION,
  POPUP_READ_PERMISSION,
  type PopupDetail,
  type PopupOfferChoices,
  type PopupOfferRef,
  type PopupOfferView,
} from './popup-types.ts';

// The Offer section of the popup editor (popup upgrade PR 2.2): what may be linked, how the linked
// offer stands and why buyers would not see the popup, and what is said when it cannot be read.

const call = vi.mocked(callApi);
const EID: PopupOfferRef = { kind: 'promotion', id: '0190a000-0000-7000-8000-0000000000c1' };
const GONE: PopupOfferRef = { kind: 'promotion', id: '0190a000-0000-7000-8000-0000000000c9' };
const LAMB: PopupOfferRef = {
  kind: 'product-special',
  productId: '0190a000-0000-7000-8000-0000000000d1',
};

const view = (ref: PopupOfferRef, patch: Partial<PopupOfferView> = {}): PopupOfferView => ({
  ref,
  status: 'found',
  state: 'live',
  heldBy: null,
  label: 'Eid sale',
  startsAt: null,
  endsAt: null,
  timeZone: 'Australia/Brisbane',
  offerText: '20% off',
  terms: 'Min. spend $50.',
  ...patch,
});
const missing = (ref: PopupOfferRef) =>
  view(ref, { status: 'missing', state: 'ended', label: null, offerText: null, terms: null });

const FIRST = view({ kind: 'first-order' }, { label: null, offerText: '$10 off' });
const choices = (patch: Partial<PopupOfferChoices> = {}): PopupOfferChoices => ({
  promotions: 'on',
  firstOrder: FIRST,
  platform: [view(EID)],
  more: false,
  chosen: null,
  ...patch,
});

const popup = (
  offer: PopupOfferRef | null,
  offers: readonly PopupOfferView[] = [],
  patch: Partial<PopupDetail> = {},
): PopupDetail => ({
  id: '0190a000-0000-7000-8000-0000000000a1',
  format: 'modal',
  internalName: 'Eid',
  status: 'draft',
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-31T00:00:00.000Z',
  priority: 50,
  hasDraft: true,
  updatedAt: '2026-12-19T01:00:00.000Z',
  attention: [],
  draft: {
    id: '0190a000-0000-7000-8000-0000000000b1',
    versionNo: 1,
    internalName: 'Eid',
    format: 'modal',
    content: {
      eyebrow: null,
      headline: 'Eid specials',
      body: null,
      ctaLabel: 'Shop',
      ctaPath: '/offers',
      dismissLabel: null,
      image: null,
      offer,
    },
    targeting: {
      audience: 'everyone',
      devices: 'all',
      areas: [],
      pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
    },
    timing: { trigger: 'delay', delaySeconds: 5, restDays: 7, maxViews: 3 },
    priority: 50,
    startsAt: '2026-12-20T00:00:00.000Z',
    endsAt: '2026-12-31T00:00:00.000Z',
    endsWithOffer: false,
    createdAt: '2026-12-19T00:00:00.000Z',
    approvedAt: null,
  },
  live: null,
  blockedFields: [],
  offers: Object.fromEntries(offers.map((each) => [popupOfferKey(each.ref), each])),
  pending: false,
  submittedBy: null,
  ownDraft: false,
  versions: [],
  ...patch,
});

/** What `popups/offers` answers; every other read of the panel answers an empty page. */
let answer: (query: URLSearchParams) => PopupOfferChoices | null;
const asked = () =>
  call.mock.calls.map(([, path]) => String(path)).filter((path) => path.includes('/offers'));

beforeEach(() => {
  // jsdom has neither media queries nor modal dialogs.
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
  answer = () => choices();
  call.mockReset();
  call.mockImplementation((method, path) => {
    const [route, query] = String(path).split('?');
    if (method === 'PUT') {
      return Promise.resolve({ ok: true, status: 200, body: popup(null) }) as never;
    }
    if (route !== 'storefront/admin/popups/offers') {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: answerOf(String(path)) ?? { items: [], total: 0 },
      }) as never;
    }
    const body = answer(new URLSearchParams(query));
    return Promise.resolve(
      body === null
        ? { ok: false, failure: { status: 503, code: 'unavailable' } }
        : { ok: true, status: 200, body },
    ) as never;
  });
});
afterEach(cleanup);

function mount(detail: PopupDetail, keys: string[] = [POPUP_EDIT_PERMISSION], review = false) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PopupEditor
        popup={detail}
        gates={gatesOf(keys)}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        startReview={review}
      />
    </NextIntlClientProvider>,
  );
}
const section = () => within(screen.getByRole('region', { name: 'Offer' }));
const kind = (name: string) => section().getByRole('radio', { name });
const save = () => fireEvent.submit(screen.getByRole('form', { name: 'Popup' }));
const saved = () =>
  call.mock.calls.find(([method]) => method === 'PUT')?.[2] as
    { content: { offer: unknown } } | undefined;

describe('popup editor: the offer', () => {
  it('links the first-order discount and shows its amount and terms as the server wrote them', async () => {
    mount(popup(null));
    await waitFor(() => expect(asked()).toHaveLength(1));
    fireEvent.click(kind('First-order discount'));
    expect(await section().findByText('$10 off')).toBeTruthy();
    expect(section().getByText(/Min\. spend \$50\./u)).toBeTruthy();
    expect(section().getByText('The offer is running and has no end date.')).toBeTruthy();
    // The preview of the unsaved form carries the offer too.
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => {
      const asked = call.mock.calls.find(([, path]) => path.endsWith('/popups/preview'));
      expect(asked?.[2]).toMatchObject({ draft: { content: { offer: { kind: 'first-order' } } } });
    });
    save();
    await waitFor(() => expect(saved()?.content.offer).toEqual({ kind: 'first-order' }));
  });

  it('picks a platform offer by searching its name', async () => {
    answer = (query) =>
      query.get('q') === 'ramadan'
        ? choices({
            platform: [view(GONE, { label: 'Ramadan boxes', state: 'held', heldBy: 'test-mode' })],
          })
        : choices();
    mount(popup(null));
    await waitFor(() => expect(asked()).toHaveLength(1));
    fireEvent.click(kind('Platform offer'));
    fireEvent.click(section().getByRole('combobox', { name: /Platform offer/u }));
    expect(await screen.findByRole('option', { name: /Eid sale/u })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Search offers by name'), {
      target: { value: 'ramadan' },
    });
    const found = await screen.findByRole('option', { name: /Ramadan boxes/u }, { timeout: 3000 });
    expect(found.textContent).toContain('Test mode');
    fireEvent.click(found);
    expect(await section().findByText(/the offer is in test mode/u)).toBeTruthy();
    save();
    await waitFor(() => expect(saved()?.content.offer).toEqual(GONE));
  });

  it('does not save a kind whose offer is not chosen yet', async () => {
    mount(popup(null));
    fireEvent.click(kind('Platform offer'));
    save();
    expect(await screen.findByText('Choose the offer, or choose None.')).toBeTruthy();
    fireEvent.click(kind('Product special'));
    save();
    expect(await screen.findByText('Choose the product, or choose None.')).toBeTruthy();
    expect(saved()).toBeUndefined();
  });

  it('says why a held, scheduled, waiting or ended offer is hidden', async () => {
    const cases: readonly [PopupOfferView, RegExp][] = [
      [view(EID, { state: 'held', heldBy: 'tax-ruling' }), /wait for the GST ruling/u],
      [view(EID, { state: 'held', heldBy: 'paused' }), /the offer is paused/u],
      [view(EID, { state: 'held', heldBy: 'new-reason' }), /the offer is not running now/u],
      [
        view(EID, { state: 'scheduled', startsAt: '2027-01-02T00:00:00.000Z' }),
        /until the offer starts on 2 Jan/u,
      ],
      [view(LAMB, { state: 'waiting', label: 'Lamb' }), /has no special price now/u],
      [view(LAMB, { state: 'waiting', label: null }), /buyers cannot see this product now/u],
      [view(EID, { state: 'ended' }), /the offer has ended/u],
      [view(EID, { status: 'unavailable', state: 'unknown' }), /could not be checked now/u],
    ];
    for (const [offer, words] of cases) {
      answer = () => choices({ platform: [], chosen: offer });
      mount(popup(offer.ref, [offer]));
      expect(section().getByText(words)).toBeTruthy();
      await waitFor(() => expect(asked().length).toBeGreaterThan(0));
      cleanup();
    }
  });

  it('keeps the linked offer when the offers cannot be loaded, and tries again', async () => {
    answer = () => null;
    mount(popup(EID, [view(EID)]));
    expect(
      await section().findByText('Offers could not be loaded. The attached offer is kept.'),
    ).toBeTruthy();
    expect(section().getByText('20% off')).toBeTruthy();
    save();
    await waitFor(() => expect(saved()?.content.offer).toEqual(EID));
    cleanup();
    mount(popup(EID, [view(EID)]));
    const again = await section().findByRole('button', { name: 'Try again' });
    answer = () => choices();
    fireEvent.click(again);
    await waitFor(() => expect(section().queryByText(/could not be loaded/u)).toBeNull());
  });

  it('with promotions off offers only a product special or None', async () => {
    answer = () => choices({ promotions: 'off', platform: [] });
    mount(popup(null));
    expect(await section().findByText(/Promotions are off in this Market/u)).toBeTruthy();
    expect(kind('First-order discount').getAttribute('aria-disabled')).toBe('true');
    expect(kind('Platform offer').getAttribute('aria-disabled')).toBe('true');
    expect(kind('Product special').getAttribute('aria-disabled')).toBeNull();
  });

  it('says when no platform offer can be advertised', async () => {
    answer = () => choices({ platform: [] });
    mount(popup(null));
    await waitFor(() => expect(asked()).toHaveLength(1));
    fireEvent.click(kind('Platform offer'));
    expect(
      await section().findByText('No platform offers can be advertised right now.'),
    ).toBeTruthy();
  });

  it('says that the linked offer is gone, and clears it with None', async () => {
    answer = () => choices({ chosen: missing(GONE) });
    mount(popup(GONE, [missing(GONE)], { attention: ['offer-missing'] }));
    expect(
      screen.getByText('Buyers do not see this popup: its offer no longer exists'),
    ).toBeTruthy();
    expect(section().getByText(/The attached offer no longer exists/u)).toBeTruthy();
    expect(section().getByText('Removed offer')).toBeTruthy();
    fireEvent.click(kind('None'));
    save();
    await waitFor(() => expect(saved()).toBeDefined());
    expect(saved()?.content.offer).toBeNull();
  });

  it('shows the linked offer to an admin who may only read, without asking for the list', () => {
    mount(popup(EID, [view(EID)]), [POPUP_READ_PERMISSION]);
    expect(section().getByText('20% off')).toBeTruthy();
    expect((kind('None') as HTMLButtonElement).disabled).toBe(true);
    expect(asked()).toHaveLength(0);
  });

  it('shows the offer to the approver and says when the approval refuses it', async () => {
    const held = view(EID, { state: 'held', heldBy: 'tax-ruling' });
    mount(
      popup(EID, [held], { status: 'pending', pending: true }),
      [POPUP_APPROVE_PERMISSION],
      true,
    );
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('20% off')).toBeTruthy();
    expect(dialog.getByText(/wait for the GST ruling/u)).toBeTruthy();
    for (const [code, words] of [
      ['ended', /The offer this popup advertises has ended/u],
      ['not-found', /The offer this popup advertises no longer exists/u],
      ['unverifiable', /could not be checked now, so nothing was approved/u],
    ] as const) {
      call.mockResolvedValueOnce({
        ok: false,
        failure: {
          status: 409,
          code: 'storefront.popup-target-invalid',
          details: { fields: [{ path: 'content.offer', code }] },
        },
      });
      const sure = dialog.getByRole<HTMLInputElement>('checkbox');
      if (!sure.checked) fireEvent.click(sure);
      fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
      expect(await dialog.findByText(words)).toBeTruthy();
    }
  });
});
