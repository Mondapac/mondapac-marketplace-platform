// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

// What is left of the lock of popup upgrade 1.4 (Y5) in the editor: areas are named by code since
// PR 4.2, so a live popup aimed at a UUID says buyers do not see it.

const OLD_AREA = '0190a000-0000-7000-8000-0000000000e1';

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

describe('popup editor: an area saved before areas had codes', () => {
  it('says buyers do not see the live popup, and lets the area be taken out', () => {
    mount(
      popup(
        {
          audience: 'everyone',
          devices: 'all',
          areas: [OLD_AREA],
          pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
        },
        ['target-not-served'],
      ),
    );
    expect(screen.getByText('Buyers do not see this popup everywhere it is aimed')).toBeTruthy();
    expect(
      screen.getByText(
        /^Buyers do not see this popup: its delivery area was saved in an old form/u,
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: `Remove Area …${OLD_AREA.slice(-8).toUpperCase()}` }),
    );
    expect(screen.getByText(/^Shows on the home page, .* in every area\.$/u)).toBeTruthy();
  });
});
