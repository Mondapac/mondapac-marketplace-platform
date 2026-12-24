// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PopupEditor } from './popup-editor.tsx';
import {
  gatesOf,
  popupOfferKey,
  POPUP_EDIT_PERMISSION,
  POPUP_READ_PERMISSION,
  type PopupDetail,
  type PopupOfferRef,
  type PopupOfferView,
  type PopupOverlapItem,
  type PopupOverlaps,
  type PopupVersion,
} from './popup-types.ts';

// The Order card and "End with the offer" of the popup editor (popup upgrade PR 3.4): the popups
// that share a page with this one, moving this one's draft past them and no other popup, and an end
// that follows the offer.

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const EID: PopupOfferRef = { kind: 'promotion', id: '0190a000-0000-7000-8000-0000000000c1' };

const item = (n: number, patch: Partial<PopupOverlapItem> = {}): PopupOverlapItem => ({
  id: `0190a000-0000-7000-8000-0000000000f${n}`,
  internalName: `Other ${n}`,
  status: 'live',
  priority: 50,
  devices: 'all',
  pages: [{ scope: 'home', scopeId: null, includeSubcategories: false, name: null }],
  startsAt: '2026-12-30T14:00:00.000Z',
  endsAt: '2027-01-02T14:00:00.000Z',
  before: 51,
  after: 50,
  ...patch,
});
const offerView = (ref: PopupOfferRef, endsAt: string | null): PopupOfferView => ({
  ref,
  status: 'found',
  state: 'live',
  heldBy: null,
  label: 'Eid sale',
  startsAt: null,
  endsAt,
  timeZone: 'Australia/Brisbane',
  offerText: '20% off',
  terms: 'Min. spend $50.',
});
const popup = (
  patch: Partial<PopupDetail> = {},
  version: Partial<PopupVersion> = {},
  offer: PopupOfferView | null = null,
): PopupDetail => ({
  id: ID,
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
      offer: offer?.ref ?? null,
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
    ...version,
  },
  live: null,
  blockedFields: [],
  offers: offer === null ? {} : { [popupOfferKey(offer.ref)]: offer },
  pending: false,
  submittedBy: null,
  ownDraft: false,
  versions: [],
  ...patch,
});

let overlaps: PopupOverlaps | null;
const read = (items: PopupOverlapItem[], complete = true): PopupOverlaps => ({
  versionNo: 1,
  priority: 50,
  items,
  complete,
});
const overlapReads = () => call.mock.calls.filter(([, path]) => String(path).endsWith('/overlaps'));
beforeEach(() => {
  overlaps = read([]);
  call.mockReset();
  call.mockImplementation((method, path) => {
    if (method === 'PUT') {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: popup({ updatedAt: '2026-12-19T02:00:00.000Z' }),
      }) as never;
    }
    const found = path === `storefront/admin/popups/${ID}/overlaps` ? overlaps : null;
    return Promise.resolve(
      found === null
        ? { ok: false, failure: { status: 503, code: 'unavailable' } }
        : { ok: true, status: 200, body: found },
    ) as never;
  });
});
afterEach(cleanup);

const mount = (detail: PopupDetail | null, keys: string[] = [POPUP_EDIT_PERMISSION]) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PopupEditor
        popup={detail}
        gates={gatesOf(keys)}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
const card = (name: string) => within(screen.getByRole('region', { name }));
const order = () => card('Order');
const rows = () => order().getAllByRole('listitem');
/** The words of a row; a date range holds thin spaces. */
const wordsOf = (row: number) => rows()[row]!.textContent.replace(/\s/gu, ' ');
const names = () => rows().map((row) => /This popup|Other \d/u.exec(row.textContent ?? '')?.[0]);
const button = (name: string) => order().getByRole<HTMLButtonElement>('button', { name });
const save = () => fireEvent.submit(screen.getByRole('form', { name: 'Popup' }));
const sent = () =>
  call.mock.calls.filter(([method]) => method === 'PUT').map(([, , body]) => body as never);

describe('popup editor: the order', () => {
  it('lists the popups on the same pages in order, and moves only this one past them', async () => {
    overlaps = read([
      item(1, { priority: 80, before: 81, after: 80 }),
      item(2, {
        status: 'scheduled',
        priority: 50,
        before: 51,
        after: 50,
        devices: 'mobile',
        pages: [
          { scope: 'category', scopeId: 'c', includeSubcategories: true, name: 'Meat' },
          { scope: 'product', scopeId: null, includeSubcategories: false, name: null },
        ],
      }),
    ]);
    mount(popup());
    await waitFor(() => expect(names()).toEqual(['Other 1', 'Other 2', 'This popup']));
    expect(wordsOf(0)).toMatch(/Live.*Home page · 31 Dec 2026 – 2 Jan 2027 · All devices/u);
    expect(wordsOf(1)).toMatch(/Meat and its subcategories and Product pages.*Phones only/u);

    fireEvent.click(button('Move up'));
    expect(names()).toEqual(['Other 1', 'This popup', 'Other 2']);
    expect(order().getByText('This popup is now 2 of 3. Save the draft to keep it.')).toBeTruthy();
    expect(document.activeElement).toBe(button('Move up'));
    fireEvent.click(button('Move up'));
    expect(names()).toEqual(['This popup', 'Other 1', 'Other 2']);
    // First already: the button keeps the focus and does nothing.
    expect(button('Move up').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('Move down'));
    expect(names()).toEqual(['Other 1', 'This popup', 'Other 2']);

    save();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ priority: 80 });
    // The saved draft is compared again, and no other popup was written.
    await waitFor(() => expect(overlapReads()).toHaveLength(2));
    expect(call.mock.calls.filter(([method]) => method !== 'GET')).toHaveLength(1);
  });

  it('says why it cannot move past a popup at the end of the range', async () => {
    overlaps = read([item(1, { priority: 100, before: null, after: 100 })]);
    mount(popup());
    const why = await order().findByText(
      'Can’t move further: the other popup is already at the top.',
    );
    fireEvent.click(button('Move up'));
    expect(names()).toEqual(['Other 1', 'This popup']);
    expect(button('Move up').getAttribute('aria-describedby')).toBe(why.id);
  });

  it('says when nothing competes, when some may be missing and when it could not be read', async () => {
    overlaps = read([], false);
    mount(popup());
    expect(await order().findByText(/there is nothing to order/u)).toBeTruthy();
    expect(order().getByText(/Not every popup could be compared/u)).toBeTruthy();
    cleanup();
    overlaps = null;
    mount(popup());
    expect(await order().findByText('The other popups could not be loaded.')).toBeTruthy();
    overlaps = read([item(1)]);
    fireEvent.click(button('Try again'));
    await waitFor(() => expect(names()).toEqual(['Other 1', 'This popup']));
  });

  it('asks nothing for a new popup, and says when the pages changed since the save', async () => {
    mount(null);
    expect(order().getByText(/Save the draft first/u)).toBeTruthy();
    expect(overlapReads()).toHaveLength(0);
    cleanup();
    mount(popup());
    await order().findByText(/there is nothing to order/u);
    expect(order().queryByText(/changed since the last save/u)).toBeNull();
    fireEvent.change(card('Where').getByLabelText('Devices'), { target: { value: 'mobile' } });
    expect(order().getByText(/changed since the last save/u)).toBeTruthy();
  });

  it('shows the order to a reader with nothing to move', async () => {
    overlaps = read([item(1)]);
    mount(popup(), [POPUP_READ_PERMISSION]);
    await waitFor(() => expect(names()).toEqual(['Other 1', 'This popup']));
    expect(order().queryByRole('button')).toBeNull();
  });
});

describe('popup editor: end with the offer', () => {
  const timing = () => card('When & how often');
  const follow = () =>
    timing().getByRole<HTMLInputElement>('switch', { name: 'End with the offer' });
  const ends = () => timing().getByLabelText<HTMLInputElement>('Ends');

  it('takes the end from the offer, locks the field and sends the choice', async () => {
    mount(popup({}, {}, offerView(EID, '2026-12-28T13:59:00Z')));
    fireEvent.click(follow());
    expect(ends().value).toBe('2026-12-28T23:59');
    expect(ends().readOnly).toBe(true);
    expect(timing().getByText(/It is fixed when the popup is approved/u)).toBeTruthy();
    save();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ endsWithOffer: true, endsAt: '2026-12-28T13:59:00.000Z' });
  });

  it('keeps the end it had when turned off, and a ready choice turns it off', () => {
    mount(popup({}, { endsWithOffer: true }, offerView(EID, '2026-12-28T13:59:00Z')));
    fireEvent.click(follow());
    expect(ends().value).toBe('2026-12-28T23:59');
    expect(ends().readOnly).toBe(false);
    fireEvent.click(follow());
    fireEvent.click(timing().getByRole('button', { name: '7 days' }));
    expect(follow().getAttribute('aria-checked') ?? String(follow().checked)).toBe('false');
    expect(ends().readOnly).toBe(false);
  });

  it.each([
    ['no offer', null, 'Link an offer first.'],
    [
      'the first-order discount',
      offerView({ kind: 'first-order' }, null),
      'The first-order discount has no end date.',
    ],
    ['an offer with no end', offerView(EID, null), /This offer has no end date/u],
    [
      'an offer that could not be read',
      { ...offerView(EID, null), status: 'unavailable' as const },
      'The offer’s end could not be checked just now.',
    ],
  ])('is off with the reason for %s', (_name, offer, reason) => {
    mount(popup({}, {}, offer));
    expect(timing().getByText(reason)).toBeTruthy();
    expect(follow().disabled || follow().getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('offers a draft with the new end of an extended offer, in one press', async () => {
    const live = popup({}, { endsWithOffer: true, approvedAt: '2026-12-19T01:00:00.000Z' });
    const extended: PopupDetail = {
      ...popup({}, {}, offerView(EID, '2027-01-20T13:59:00Z')),
      status: 'live',
      hasDraft: false,
      attention: ['offer-extended'],
      draft: null,
      live: { ...live.draft!, content: { ...live.draft!.content!, offer: EID } },
    };
    mount(extended, [POPUP_READ_PERMISSION]);
    expect(screen.getByText(/The offer was extended/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Create a draft/u })).toBeNull();
    cleanup();
    mount(extended);
    fireEvent.click(screen.getByRole('button', { name: 'Create a draft with the new end' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ endsWithOffer: true, endsAt: '2027-01-20T13:59:00.000Z' });
  });
});
