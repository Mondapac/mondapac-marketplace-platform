// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
// The Offer section reads the offers when the editor opens; popup-offer.spec.tsx covers it.
vi.mock('../../api/client.ts', () => ({
  callApi: vi.fn(() => Promise.resolve({ ok: false, failure: { status: 503, code: 'network' } })),
}));

import { PopupEditor } from './popup-editor.tsx';
import {
  gatesOf,
  POPUP_EDIT_PERMISSION,
  type PopupDetail,
  type PopupTargeting,
  type PopupVersion,
} from './popup-types.ts';

// The lock of popup upgrade 1.4 (Y5) in the editor: seller and landing pages and delivery areas are
// not offered, and what an old draft holds can only be taken out, and a live popup aimed there says buyers do not see it there.

const SELLER = '0190a000-0000-7000-8000-0000000000e1';

const version = (targeting: PopupTargeting): PopupVersion => ({
  id: '0190a000-0000-7000-8000-0000000000b1',
  versionNo: 1,
  internalName: 'Seller launch',
  format: 'modal',
  content: {
    eyebrow: null,
    headline: 'New seller',
    body: null,
    ctaLabel: 'Visit',
    ctaPath: '/sellers',
    dismissLabel: null,
    image: null,
    offer: null,
  },
  targeting,
  timing: { trigger: 'delay', delaySeconds: 5, restDays: 7, maxViews: 3 },
  priority: 50,
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-31T00:00:00.000Z',
  endsWithOffer: false,
  createdAt: '2026-12-19T00:00:00.000Z',
  approvedAt: '2026-12-19T01:00:00.000Z',
});

const popup = (targeting: PopupTargeting, attention: string[]): PopupDetail => ({
  id: '0190a000-0000-7000-8000-0000000000a1',
  format: 'modal',
  internalName: 'Seller launch',
  status: 'live',
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-31T00:00:00.000Z',
  priority: 50,
  hasDraft: false,
  updatedAt: '2026-12-19T01:00:00.000Z',
  attention,
  draft: null,
  live: version(targeting),
  blockedFields: [],
  offers: {},
  pending: false,
  submittedBy: null,
  ownDraft: false,
  versions: [],
});

function mount(detail: PopupDetail) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PopupEditor
        popup={detail}
        gates={gatesOf([POPUP_EDIT_PERMISSION])}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}

afterEach(cleanup);

describe('popup editor: targets the buyer site does not show yet', () => {
  it('says a live popup aimed at a seller store is not seen there, and marks the row', () => {
    mount(
      popup(
        {
          audience: 'everyone',
          devices: 'all',
          areas: [],
          pages: [{ scope: 'seller', scopeId: SELLER, includeSubcategories: false }],
        },
        ['target-not-served'],
      ),
    );
    expect(screen.getByText('Buyers do not see this popup everywhere it is aimed')).toBeTruthy();
    expect(
      screen.getByText(/does not show popups on seller stores or landing pages yet/u),
    ).toBeTruthy();
    expect(screen.getByText('Seller store 000000E1')).toBeTruthy();
    expect(
      screen.getByText(/^Buyers would not see this popup: popups on seller stores/u),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Seller store 000000E1' }));
    expect(screen.queryByText('Seller store 000000E1')).toBeNull();
    expect(screen.getByText(/^No page is chosen yet/u)).toBeTruthy();
  });

  it('turns the delivery areas off with the reason, and lets old ones be taken out', () => {
    mount(
      popup(
        {
          audience: 'everyone',
          devices: 'all',
          areas: [],
          pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
        },
        [],
      ),
    );
    expect(screen.queryByText('Buyers do not see this popup everywhere it is aimed')).toBeNull();
    const areas = () => within(screen.getByRole('group', { name: 'Delivery areas' }));
    expect(areas().queryByRole('button')).toBeNull();
    expect(screen.getByText(/does not use delivery areas yet, so this is off/u)).toBeTruthy();
    cleanup();
    mount(
      popup(
        {
          audience: 'everyone',
          devices: 'all',
          areas: [SELLER],
          pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
        },
        ['target-not-served'],
      ),
    );
    expect(screen.getByText(/cannot be approved\. Remove them/u)).toBeTruthy();
    expect(screen.getByText(/^Buyers would not see this popup while it holds/u)).toBeTruthy();
    fireEvent.click(areas().getByRole('button', { name: 'Remove Area 000000E1' }));
    expect(screen.getByText(/so this is off/u)).toBeTruthy();
    expect(screen.getByText(/^Shows on the home page, on phones and desktops/u)).toBeTruthy();
  });
});
