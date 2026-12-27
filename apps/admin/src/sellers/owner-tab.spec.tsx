// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { OwnerTab } from './owner-tab.tsx';
import type { SellerOwnerRead } from './owner-types.ts';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const REVEAL = {
  showHref: `/sellers/${SELLER}?tab=owner&reveal=1`,
  hideHref: `/sellers/${SELLER}?tab=owner`,
};
const OWNED: SellerOwnerRead = {
  sellerId: SELLER,
  state: 'approved',
  owner: {
    displayName: 'Sara K.',
    email: 's***@g***.com',
    emailMasked: true,
    emailVerified: true,
    lastSignInAt: '2026-12-06T23:30:00Z',
    secondFactor: 'on',
  },
  invitation: null,
  suspensions: {
    truncated: false,
    entries: [
      {
        kind: 'reinstated',
        decidedAt: '2026-12-03T01:00:00Z',
        decidedBy: { kind: 'admin', displayName: 'Ada Admin' },
      },
      {
        kind: 'suspended',
        decidedAt: '2026-12-02T01:00:00Z',
        decidedBy: { kind: 'system', displayName: null },
      },
    ],
  },
};

function mount(read: SellerOwnerRead | null, can = { reset: true, invite: true }) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OwnerTab
        sellerId={SELLER}
        read={read}
        zone="Australia/Brisbane"
        csrfToken="csrf"
        canResetOwner={can.reset}
        canInvite={can.invite}
        reveal={REVEAL}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('OwnerTab', () => {
  it('shows the owner with the address masked and a Show email link to an explicit reveal', () => {
    mount(OWNED);
    expect(screen.getByText('Sara K.')).toBeTruthy();
    expect(screen.getByText('s***@g***.com')).toBeTruthy();
    const show = screen.getByRole('link', { name: 'Show email' });
    expect(show.getAttribute('href')).toBe(REVEAL.showHref);
    expect(screen.queryByText(/recorded again/)).toBeNull();
    expect(screen.getByText('Confirmed')).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();
    expect(screen.getByText(/7 Dec 2026/)).toBeTruthy();
  });

  it('shows the revealed address with Hide email and the recorded note', () => {
    mount({ ...OWNED, owner: { ...OWNED.owner!, email: 'sara@gmail.com', emailMasked: false } });
    expect(screen.getByText('sara@gmail.com')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Hide email' }).getAttribute('href')).toBe(
      REVEAL.hideHref,
    );
    expect(screen.getByText(/recorded again/)).toBeTruthy();
  });

  it('offers the two-step reset only with the key and while two-step sign-in is on', () => {
    mount(OWNED);
    fireEvent.click(screen.getByRole('button', { name: 'Reset two-step sign-in' }));
    expect(screen.getByText('Start a two-step reset?')).toBeTruthy();
    cleanup();
    mount({ ...OWNED, owner: { ...OWNED.owner!, secondFactor: 'off' } });
    expect(screen.getByText('Off')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset two-step sign-in' })).toBeNull();
    cleanup();
    mount(OWNED, { reset: false, invite: true });
    expect(screen.queryByRole('button', { name: 'Reset two-step sign-in' })).toBeNull();
  });

  it('lists suspensions and reinstatements by who and when', () => {
    mount(OWNED);
    const history = screen.getByRole('heading', { name: 'Suspension history' }).closest('section')!;
    const rows = within(history).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Reinstated')).toBeTruthy();
    expect(within(rows[0]!).getByText('by Ada Admin')).toBeTruthy();
    expect(within(rows[1]!).getByText('by the system')).toBeTruthy();
  });

  it('says when there is no history and when it could not be read', () => {
    mount({ ...OWNED, suspensions: { entries: [], truncated: false } });
    expect(screen.getByText('This seller has never been suspended.')).toBeTruthy();
    cleanup();
    mount({ ...OWNED, suspensions: null });
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  });

  it('offers Invite owner for a seller with no owner and no pending invitation', () => {
    mount({ ...OWNED, owner: null, suspensions: { entries: [], truncated: false } });
    expect(screen.getByText('No owner yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Invite owner' })).toBeTruthy();
    cleanup();
    mount({ ...OWNED, owner: null }, { reset: true, invite: false });
    expect(screen.queryByRole('button', { name: 'Invite owner' })).toBeNull();
  });

  it('shows the pending invitation, masked, instead of an Invite button', () => {
    mount({
      ...OWNED,
      owner: null,
      invitation: {
        email: 'n***@s***.au',
        sentAt: '2026-12-05T00:00:00Z',
        expiresAt: '2026-12-08T00:00:00Z',
      },
    });
    expect(screen.getByText('n***@s***.au')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite owner' })).toBeNull();
  });

  it('says the tab could not be loaded when the read failed', () => {
    mount(null);
    expect(screen.getByText(/could not be loaded/)).toBeTruthy();
  });

  it('lists the extra applications with the note as inert text, and no card without any', () => {
    mount({
      ...OWNED,
      state: 'rejected',
      reapplyAllowances: [
        {
          allowedAt: '2026-12-26T01:00:00Z',
          allowedBy: 'Ada Admin',
          reason: 'Phoned <b>us</b>\nwith the new licence',
        },
        { allowedAt: '2026-12-20T01:00:00Z', allowedBy: null, reason: null },
      ],
    });
    expect(screen.getByRole('heading', { name: 'Extra applications' })).toBeTruthy();
    expect(screen.getByText('Allowed by Ada Admin')).toBeTruthy();
    expect(screen.getByText(/Phoned <b>us<\/b>/)).toBeTruthy();
    expect(screen.getByText('Allowed by an admin')).toBeTruthy();
    expect(screen.getByText('The note was erased.')).toBeTruthy();
    for (const reapplyAllowances of [[], undefined]) {
      cleanup();
      mount({ ...OWNED, ...(reapplyAllowances === undefined ? {} : { reapplyAllowances }) });
      expect(screen.queryByRole('heading', { name: 'Extra applications' })).toBeNull();
    }
    cleanup();
    mount({ ...OWNED, reapplyAllowances: null });
    expect(screen.getByRole('heading', { name: 'Extra applications' })).toBeTruthy();
  });
});
