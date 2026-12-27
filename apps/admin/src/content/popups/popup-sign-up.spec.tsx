// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiFailure } from '../../api/client.ts';
import { messageOf } from './popup-commands.ts';
import { PopupEditor } from './popup-editor.tsx';
import { formOf, mapProblems, requestOf, validate } from './popup-form.ts';
import { PopupNew } from './popup-new.tsx';
import { PopupReviewDialog } from './popup-review-dialog.tsx';
import type { PopupDetail, PopupOfferView, PopupVersion } from './popup-types.ts';

// The sign-up form as a popup (guest sign-up PR 1.1): its own sections, the first-order discount or none, guests only, a
// page of the visit it opens from, and maybe no end date.

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const NO_END = '9999-12-31T00:00:00Z';
const gates = { edit: true, pause: true, approve: true };

const version = (patch: Partial<PopupVersion> = {}): PopupVersion => ({
  id: 'v2',
  versionNo: 2,
  internalName: 'Guest sign-up',
  format: 'modal',
  content: {
    layout: 'sign-up',
    eyebrow: null,
    headline: 'Make your next shop easier',
    body: null,
    benefits: ['Keep your cart', 'Follow the stores you like'],
    ctaLabel: null,
    ctaPath: null,
    dismissLabel: null,
    image: null,
    offer: null,
  },
  targeting: {
    audience: 'guests',
    holdoutPercent: 50,
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
  },
  timing: { trigger: 'page-number', pageNumber: 3, delaySeconds: 5, restDays: 14, maxViews: 3 },
  priority: 80,
  startsAt: '2026-12-25T00:00:00Z',
  endsAt: NO_END,
  noEnd: true,
  endsWithOffer: false,
  createdAt: '2026-12-24T00:00:00Z',
  approvedAt: null,
  ...patch,
});
const detail = (patch: Partial<PopupDetail> = {}): PopupDetail => ({
  id: 'p1',
  format: 'modal',
  internalName: 'Guest sign-up',
  status: 'pending',
  startsAt: '2026-12-25T00:00:00Z',
  endsAt: NO_END,
  noEnd: true,
  priority: 80,
  hasDraft: true,
  updatedAt: '2026-12-24T00:00:00Z',
  attention: [],
  draft: version(),
  live: null,
  blockedFields: [],
  pending: true,
  offers: {},
  submittedBy: null,
  ownDraft: false,
  versions: [],
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'network' } } as never);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (node: ReactElement) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
      {node}
    </NextIntlClientProvider>,
  );
const editor = (popup: PopupDetail) =>
  show(<PopupEditor popup={popup} gates={gates} csrfToken="csrf-1" zone={ZONE} />);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (method: string) => call.mock.calls.find(([each]) => each === method)?.[2];

describe('a sign-up form in the editor', () => {
  it('starts from its template, filled, and is saved without an end or an offer', async () => {
    show(<PopupNew gates={gates} csrfToken="csrf-1" zone={ZONE} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Top bar' }));
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Guest sign-up' }).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Popup window' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Guest sign-up' }));
    press('Continue');

    expect(screen.getByText(/Popup window, sign-up form/u)).toBeTruthy();
    expect(screen.queryByText(/does not show sign-up forms yet/u)).toBeNull();
    // The site has its own button, and there is no picture, small line or offer to choose.
    for (const label of ['Button label', 'Small line above the headline', 'Upload a picture']) {
      expect(screen.queryByLabelText(new RegExp(`^${label}`, 'u'))).toBeNull();
    }
    expect(screen.getByText('The form promises no discount.')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'After a few seconds' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'End with the offer' })).toBeNull();
    expect(screen.getByText('Only guests see it: people who are not logged in.')).toBeTruthy();
    expect(screen.getByText(/Only guests see it, and 50% of them never do\./u)).toBeTruthy();

    press('Save to draft');
    await waitFor(() => expect(sent('POST')).toBeDefined());
    expect(sent('POST')).toMatchObject({
      format: 'modal',
      internalName: 'Guest sign-up',
      content: {
        layout: 'sign-up',
        headline: 'Make your next shop easier',
        body: null,
        benefits: [
          'Keep your cart on all your devices',
          'Follow the stores you like',
          'Track orders and buy again quickly',
        ],
        dismissLabel: null,
        offer: null,
      },
      targeting: {
        audience: 'guests',
        holdoutPercent: 50,
        pages: [{ scope: 'home' }, { scope: 'category' }, { scope: 'product' }],
      },
      timing: {
        trigger: 'page-number',
        pageNumber: 3,
        delaySeconds: 5,
        restDays: 14,
        maxViews: 3,
      },
      noEnd: true,
      endsWithOffer: false,
    });
    expect(sent('POST')).not.toHaveProperty('endsAt');
  });

  it('gives it an end date when "No end date" is turned off', async () => {
    vi.useFakeTimers({ now: new Date('2027-06-01T00:00:00Z'), toFake: ['Date'] });
    editor(detail());
    expect(screen.queryByLabelText('Ends')).toBeNull();
    expect(screen.getByText(/with no end date\./u)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /^No end date/u }));
    // It started long ago, so it starts again now: an end is at most 90 days after the start.
    expect(screen.getByLabelText<HTMLInputElement>('Starts').value).toBe('2027-06-01T10:00');
    expect(screen.getByLabelText<HTMLInputElement>('Ends').value).toBe('2027-07-01T10:00');
    press('Save to draft');
    await waitFor(() => expect(sent('PUT')).toBeDefined());
    expect(sent('PUT')).toMatchObject({ endsAt: '2027-07-01T00:00:00.000Z' });
    expect(sent('PUT')).not.toHaveProperty('noEnd');
  });

  it('keeps the start when its end is still ahead', () => {
    vi.useFakeTimers({ now: new Date('2027-01-10T00:00:00Z'), toFake: ['Date'] });
    editor(detail());
    fireEvent.click(screen.getByRole('switch', { name: /^No end date/u }));
    expect(screen.getByLabelText<HTMLInputElement>('Starts').value).toBe('2026-12-25T10:00');
    expect(screen.getByLabelText<HTMLInputElement>('Ends').value).toBe('2027-01-24T10:00');
  });

  it('marks what cannot be saved in its own sections', () => {
    editor(detail());
    fill(/^Benefit 2/u, 'Keep your cart');
    fill('Comparison group, in percent', '51');
    fill('Opens from page number', '1');
    fill('Delay in seconds', '61');
    press('Save to draft');
    expect(screen.getByText('Another benefit already says this.')).toBeTruthy();
    expect(screen.getAllByText('This number is out of range.')).toHaveLength(3);
    expect(sent('PUT')).toBeUndefined();
  });

  it('puts a problem of a sent line on the line it was typed in', () => {
    const form = { ...formOf(detail(), ZONE), benefits: ['', 'One', 'Two'] };
    expect(validate(form, ZONE)).toEqual({ fields: {}, rows: {} });
    expect(requestOf(form, ZONE, false)).toMatchObject({ content: { benefits: ['One', 'Two'] } });
    expect(
      mapProblems(form, [
        { path: 'content.benefits[1]', code: 'length' },
        { path: 'targeting.holdoutPercent', code: 'range' },
        { path: 'timing.pageNumber', code: 'range' },
        { path: 'noEnd', code: 'not-allowed-here' },
      ]),
    ).toEqual({
      fields: {
        benefit3: 'length',
        holdoutPercent: 'range',
        pageNumber: 'range',
        endsAt: 'not-allowed',
      },
      rows: {},
      other: [],
    });
  });

  it('names a blocked word in a benefit once', () => {
    editor(detail({ blockedFields: ['content.benefits[0]', 'content.benefits[1]'] }));
    expect(screen.getAllByText('A benefit')).toHaveLength(1);
  });
});

describe('a sign-up form in the review', () => {
  it('compares its own fields and says it has no end', () => {
    const live = version({
      id: 'v1',
      versionNo: 1,
      timing: {
        trigger: 'page-number',
        pageNumber: 2,
        delaySeconds: 0,
        restDays: 14,
        maxViews: 3,
      },
      endsAt: '2027-01-24T00:00:00Z',
      noEnd: false,
    });
    show(
      <PopupReviewDialog
        open
        popup={detail({ live })}
        zone={ZONE}
        categories={{ rowOf: () => null, pathOf: () => [] } as never}
        marketId="AU"
        csrfToken="csrf-1"
        onClose={() => {}}
        onDone={() => {}}
        onStale={() => {}}
      />,
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/with no end date \(Australia\/Brisbane\)/u)).toBeTruthy();
    expect(dialog.getByText('From page 2 of the visit, at once')).toBeTruthy();
    expect(dialog.getByText('From page 3 of the visit, after 5 seconds')).toBeTruthy();
    expect(dialog.getByText('No end date')).toBeTruthy();
    // It can be approved, and says what has to be in place first.
    expect(
      dialog.getByRole('button', { name: 'Approve' }).getAttribute('aria-disabled'),
    ).toBeNull();
    expect(dialog.getByText(/Check that bot protection is on/u)).toBeTruthy();
    expect(dialog.getByRole('checkbox')).toBeTruthy();
  });

  it('cannot be approved, and says why, while the Market has sign-up forms turned off', () => {
    const onDone = vi.fn();
    show(
      <PopupReviewDialog
        open
        popup={detail({ signUpForms: false })}
        zone={ZONE}
        categories={{ rowOf: () => null, pathOf: () => [] } as never}
        marketId="AU"
        csrfToken="csrf-1"
        onClose={() => {}}
        onDone={onDone}
        onStale={() => {}}
      />,
    );
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Sign-up forms are turned off in this Market')).toBeTruthy();
    const approve = dialog.getByRole('button', { name: 'Approve' });
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    const why = document.getElementById(approve.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toMatch(/^Approve is off because sign-up forms are turned off/u);
    expect(dialog.queryByRole('checkbox')).toBeNull();
    fireEvent.click(approve);
    expect(sent('POST')).toBeUndefined();
  });

  it('tells the editor of a form that the Market has them turned off', () => {
    editor(detail({ signUpForms: false, pending: false }));
    expect(screen.getByText(/It can be approved after the lawyer's answer/u)).toBeTruthy();
    cleanup();
    editor(detail({ signUpForms: false, live: version({ id: 'v1', versionNo: 1 }) }));
    expect(screen.getByText(/Guests do not see this form now/u)).toBeTruthy();
    cleanup();
    editor(detail({ signUpForms: true }));
    expect(screen.queryByText(/turned off in this Market/u)).toBeNull();
  });

  it('says that the site cannot show it yet when an approval is refused for that', () => {
    const refused = (path: string, code = 'not-served'): ApiFailure => ({
      status: 409,
      code: 'storefront.popup-target-not-served',
      details: { fields: [{ path, code }] },
    });
    expect(messageOf(refused('content.layout'))).toBe('sign-up-not-served');
    expect(messageOf(refused('content.layout', 'switched-off'))).toBe('sign-up-off');
    expect(messageOf(refused('targeting.areas[0]'))).toBe('target-not-served');
  });
});

describe('its first-order discount (guest sign-up PR 3.1)', () => {
  const ref = { kind: 'first-order' } as const;
  const discount = (patch: Partial<PopupOfferView> = {}): PopupOfferView => ({
    ref,
    status: 'found',
    state: 'live',
    heldBy: null,
    label: null,
    startsAt: null,
    endsAt: null,
    timeZone: ZONE,
    offerText: '$10 off',
    terms: 'First order only · Min. spend $35.',
    ...patch,
  });
  const PICTURE = '01990000-0000-7000-8000-000000000001';
  const withOffer = (view: PopupOfferView, patch: Partial<PopupDetail> = {}, art = false) => {
    const draft = version();
    const picture = { desktop: { ref: PICTURE }, phone: null, description: '$10 off' };
    const look = art ? { look: 'designed' as const, art: { ...picture, byLanguage: {} } } : {};
    return detail({
      draft: { ...draft, content: { ...draft.content!, ...look, offer: ref } },
      offers: { 'first-order': view },
      ...patch,
    });
  };
  const approval = (popup: PopupDetail) => {
    show(
      <PopupReviewDialog
        open
        popup={popup}
        zone={ZONE}
        categories={{ rowOf: () => null, pathOf: () => [] } as never}
        marketId="AU"
        csrfToken="csrf-1"
        onClose={() => {}}
        onDone={() => {}}
        onStale={() => {}}
      />,
    );
    return within(screen.getByRole('dialog'));
  };

  it('is the only offer to choose, and is sent without its amount', async () => {
    editor(detail({ pending: false }));
    const kinds = within(screen.getByRole('radiogroup', { name: 'Offer to advertise' }));
    expect(kinds.getAllByRole('radio').map((each) => each.textContent)).toEqual([
      'None',
      'First-order discount',
    ]);
    fireEvent.click(kinds.getByRole('radio', { name: 'First-order discount' }));
    expect(screen.getByText(/guests see the form as text only, without it\.$/u)).toBeTruthy();
    fill(/^Headline/u, 'Get $10 off');
    expect(screen.getByText(/this text stays when the discount stops/u)).toBeTruthy();
    press('Save to draft');
    await waitFor(() => expect(sent('PUT')).toBeDefined());
    const { content, endsWithOffer } = sent('PUT') as Record<string, object>;
    expect(content).toMatchObject({ offer: ref });
    expect(content).not.toHaveProperty('offerFacts');
    expect(endsWithOffer).toBe(false);
  });

  it.each([
    ['tax-ruling', /wait for the GST ruling.*It can be approved after the ruling/u],
    ['budget-used-up', /budget of the discount is used up.*You can approve the form now/u],
    ['first-order-off', /cannot be approved now/u],
  ])(
    'says what guests see while it is held by %s, in the editor and the approval',
    (heldBy, words) => {
      const popup = withOffer(discount({ state: 'held', heldBy }));
      editor(popup);
      expect(screen.getByText(words)).toBeTruthy();
      expect(screen.queryByText(/Hidden on the site/u)).toBeNull();
      cleanup();
      expect(approval(popup).getByText(words)).toBeTruthy();
    },
  );

  it('is saved again as it is when the discount was changed', async () => {
    const popup = withOffer(discount(), { signUpOfferChanged: true, pending: false });
    const asked = approval(popup);
    expect(asked.getByText(/was changed after this form was saved, so/u)).toBeTruthy();
    expect(asked.queryByText('The discount is running.')).toBeNull();
    expect(asked.getByText(/The system does not read the texts/u)).toBeTruthy();
    cleanup();
    editor(popup);
    press('Save with the new discount');
    await waitFor(() => expect(sent('PUT')).toMatchObject({ content: { offer: ref } }));
  });

  it('says why no discount can be linked while promotions are off', async () => {
    const off = discount({ state: 'held', heldBy: 'promotions-off' });
    const body = { promotions: 'off', firstOrder: off, platform: [], more: false, chosen: null };
    call.mockImplementation((_method, path) =>
      Promise.resolve(
        (path.includes('/popups/offers')
          ? { ok: true, status: 200, body }
          : { ok: false, failure: { status: 503, code: 'network' } }) as never,
      ),
    );
    editor(detail({ pending: false }));
    expect(await screen.findByText(/so no discount can be linked/u)).toBeTruthy();
  });

  it('says that a live form is shown without it', () => {
    const live = withOffer(discount({ state: 'held', heldBy: 'tax-ruling' })).draft;
    editor(detail({ draft: null, live, attention: ['sign-up-without-offer'] }));
    expect(screen.getByText('Guests see this form without its discount')).toBeTruthy();
  });

  it('gives the approver the amount to compare the pictures with', () => {
    expect(
      approval(withOffer(discount(), {}, true)).getByText(
        /exactly this one: \$10 off\. First order only · Min\. spend \$35\./u,
      ),
    ).toBeTruthy();
    cleanup();
    const unread = discount({ status: 'unavailable', state: 'unknown', offerText: null });
    expect(
      approval(withOffer(unread, {}, true)).getByText(/cannot be checked against it/u),
    ).toBeTruthy();
  });

  it('says why an approval is refused', () => {
    const refused = (code: string): ApiFailure => ({
      status: 422,
      code: 'storefront.popup-target-invalid',
      details: { fields: [{ path: 'content.offer', code }] },
    });
    expect(messageOf(refused('tax-ruling'))).toBe('offer-tax-ruling');
    expect(messageOf(refused('changed'))).toBe('offer-changed');
    expect(messageOf(refused('first-order-off'))).toBe('offer-held');
    expect(messageOf(refused('not-found'))).toBe('offer-invalid');
  });
});
