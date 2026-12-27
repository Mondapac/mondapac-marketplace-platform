import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OwnerTab } from '../../src/sellers/owner-tab.tsx';
import type { SellerOwnerRead } from '../../src/sellers/owner-types.ts';

// Owner & security tab (seller page v2, phase 7): masked, shown, and no owner yet.
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'masked';
const base: SellerOwnerRead = {
  sellerId: '0190a000-0000-7000-8000-000000000001',
  state: 'approved',
  owner: {
    displayName: 'Sara Karimi',
    email: 's***@c***.com',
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
        decidedAt: '2026-11-20T02:10:00Z',
        decidedBy: { kind: 'admin', displayName: 'Ada Admin' },
      },
      {
        kind: 'suspended',
        decidedAt: '2026-11-18T05:40:00Z',
        decidedBy: { kind: 'admin', displayName: 'Ada Admin' },
      },
    ],
  },
};
const read: SellerOwnerRead =
  scenario === 'shown'
    ? { ...base, owner: { ...base.owner!, email: 'sara@cedarlane.com', emailMasked: false } }
    : scenario === 'no-owner'
      ? {
          ...base,
          owner: null,
          invitation: {
            email: 'n***@c***.au',
            sentAt: '2026-12-05T00:00:00Z',
            expiresAt: '2026-12-08T00:00:00Z',
          },
          suspensions: { entries: [], truncated: false },
        }
      : scenario === 'allowed'
        ? {
            ...base,
            state: 'rejected',
            suspensions: { entries: [], truncated: false },
            reapplyAllowances: [
              {
                allowedAt: '2026-12-26T01:00:00Z',
                allowedBy: 'Ada Admin',
                reason: 'The owner phoned us. The new food licence arrives this week.',
              },
            ],
          }
        : base;
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 text-fg sm:p-8">
      <OwnerTab
        sellerId={base.sellerId}
        read={read}
        zone="Australia/Brisbane"
        csrfToken="csrf"
        canResetOwner
        canInvite
        reveal={{ showHref: '#show', hideHref: '#hide' }}
      />
    </main>
  </NextIntlClientProvider>,
);
