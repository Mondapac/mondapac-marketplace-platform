// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

vi.mock('./register-relookup.tsx', () => ({
  RegisterRelookup: ({ disabled }: { disabled: boolean }) => (
    <button disabled={disabled}>Ask the register again</button>
  ),
}));
vi.mock('./decision-panel.tsx', () => ({ DecisionPanel: () => null }));

import { ReviewView } from './review-view.tsx';
import type { ReviewContent, ReviewRead, ReviewRevision } from './review-types.ts';

const content = (over: Partial<ReviewContent> = {}): ReviewContent => ({
  storeName: 'Cedar Lane Halal Meats',
  businessName: 'Cedar Lane Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'owner@example.test',
  address: { line1: '1 Cedar Lane', postalCode: '4000' },
  registeredAddress: null,
  identifier: { scheme: 'ABN', value: '51824753556', display: '51 824 753 556' },
  registeredForIndirectTax: true,
  ...over,
});
const revision = (over: Partial<ReviewRevision> = {}): ReviewRevision => ({
  id: '0190a000-0000-7000-8000-0000000000b1',
  kind: 'onboarding',
  revisionNo: 1,
  status: 'pending',
  createdAt: '2026-10-08T01:00:00.000Z',
  serviceAreaCode: 'AU-QLD-BNE',
  serviceAreaName: 'Greater Brisbane',
  operatingTimezone: 'Australia/Brisbane',
  registerAtSubmission: {
    outcome: 'active',
    mismatches: [],
    checkedAt: '2026-10-08T00:59:00.000Z',
  },
  storeNameClaimWords: [],
  content: content(),
  ...over,
});
const review = (over: Partial<ReviewRead> = {}): ReviewRead => ({
  sellerId: '0190a000-0000-7000-8000-000000000001',
  access: 'pending',
  masked: false,
  current: revision(),
  previous: null,
  register: {
    lookup: 'configured',
    state: 'active',
    mismatches: [],
    staleReason: null,
    checkedAt: '2026-10-08T00:59:00.000Z',
    blocksApproval: false,
    manualCheck: null,
  },
  decisionInProgress: false,
  ...over,
});

describe('admin seller review page', () => {
  it('warns the reviewer when the store name holds a claim word, and not otherwise', async () => {
    const { unmount } = render(
      await ReviewView({
        review: review({ current: revision({ storeNameClaimWords: ['halal'] }) }),
      }),
    );
    expect(screen.getByText('The store name holds a claim word')).toBeTruthy();
    unmount();
    render(await ReviewView({ review: review() }));
    expect(screen.queryByText('The store name holds a claim word')).toBeNull();
  });

  afterEach(cleanup);

  it('shows the application read only, with business details and no decision buttons', async () => {
    render(await ReviewView({ review: review() }));
    expect(screen.getByRole('heading', { name: 'Cedar Lane Halal Meats' })).toBeTruthy();
    expect(screen.getByText('Awaiting approval')).toBeTruthy();
    expect(screen.getByText('Cedar Lane Pty Ltd')).toBeTruthy();
    expect(screen.getByText('ABN 51 824 753 556')).toBeTruthy();
    // The address shows as postal lines, not as field names.
    expect(screen.getByText(/1 Cedar Lane\s+4000/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Show details for a masked approved seller and Hide details once shown', async () => {
    const reveal = { showHref: '/s?tab=business&reveal=1', hideHref: '/s?tab=business' };
    const { unmount } = render(
      await ReviewView({ review: review({ access: 'approved', masked: true }), reveal }),
    );
    expect(screen.getByText('Personal details are hidden')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Show details' }).getAttribute('href')).toBe(
      '/s?tab=business&reveal=1',
    );
    unmount();
    render(await ReviewView({ review: review({ access: 'approved' }), reveal }));
    expect(screen.getByRole('link', { name: 'Hide details' }).getAttribute('href')).toBe(
      '/s?tab=business',
    );
    cleanup();
    render(await ReviewView({ review: review(), reveal }));
    expect(screen.queryByRole('link', { name: 'Show details' })).toBeNull();
  });

  it('shows the display name of the service area, else the readable code', async () => {
    const { unmount } = render(await ReviewView({ review: review() }));
    expect(screen.getByText('Greater Brisbane')).toBeTruthy();
    unmount();
    render(
      await ReviewView({
        review: review({
          current: revision({ serviceAreaName: null, serviceAreaCode: 'old-area' }),
        }),
      }),
    );
    expect(screen.getByText('Old Area')).toBeTruthy();
  });

  it('marks a postcode that an area change left outside every area (ADR-0060 phase 4)', async () => {
    const { unmount } = render(await ReviewView({ review: review() }));
    expect(screen.queryByText('Outside every area now')).toBeNull();
    unmount();
    render(
      await ReviewView({
        review: review({ current: revision({ serviceAreaOutside: true }) }),
      }),
    );
    expect(screen.getByText('Greater Brisbane')).toBeTruthy();
    expect(screen.getByText('Outside every area now')).toBeTruthy();
  });

  it('marks the fields a change request alters against the approved revision', async () => {
    render(
      await ReviewView({
        review: review({
          access: 'approved',
          current: revision({
            kind: 'identity-change',
            revisionNo: 2,
            content: content({ businessName: 'Cedar Lane Trading Pty Ltd' }),
          }),
          previous: revision({ status: 'approved' }),
        }),
      }),
    );
    expect(screen.getByText('Proposed changes')).toBeTruthy();
    expect(screen.getByText('Approved details')).toBeTruthy();
    expect(screen.getAllByText('Changed')).toHaveLength(1);
  });

  it('says approval is blocked, and names the register differences', async () => {
    render(
      await ReviewView({
        review: review({
          register: {
            lookup: 'configured',
            state: 'negative',
            mismatches: ['postcode', 'brand-new'],
            staleReason: null,
            checkedAt: null,
            blocksApproval: true,
            manualCheck: null,
          },
        }),
      }),
    );
    expect(screen.getByText('Not found or cancelled')).toBeTruthy();
    expect(screen.getByText('Postcode, Other')).toBeTruthy();
    expect(
      screen.getByText('Blocked until the register shows the business as active'),
    ).toBeTruthy();
  });

  it('shows the GST answer of the seller, and warns when it differs from the register', async () => {
    const register: ReviewRead['register'] = {
      lookup: 'configured',
      state: 'none',
      mismatches: [],
      staleReason: null,
      checkedAt: null,
      blocksApproval: false,
      manualCheck: null,
    };
    const show = async (
      current: Partial<ReviewRevision>,
      today: Partial<ReviewRead['register']> = {},
    ) => {
      cleanup();
      render(
        await ReviewView({
          review: review({ current: revision(current), register: { ...register, ...today } }),
        }),
      );
    };
    const yes = { registered: true, effectiveFrom: '2024-07-01', zone: 'Australia/Brisbane' };
    await show({ taxRegistration: yes });
    expect(screen.getByText("Seller's GST answer")).toBeTruthy();
    expect(screen.getByText(/Registered since 1 July 2024/)).toBeTruthy();
    expect(screen.queryByText('Differs from the register')).toBeNull();

    const differs = {
      outcome: 'active',
      mismatches: ['indirect-tax-registration'],
      checkedAt: '2026-10-08T00:59:00.000Z',
    };
    await show({
      taxRegistration: { ...yes, registered: false, effectiveFrom: null },
      registerAtSubmission: differs,
    });
    expect(screen.getByText('Differs from the register')).toBeTruthy();
    // The register was asked again and agrees now: today's answer replaces the one of the submission.
    await show({ taxRegistration: yes, registerAtSubmission: differs }, { state: 'active' });
    expect(screen.queryByText('Differs from the register')).toBeNull();
    // An application older than the question has no answer to compare.
    await show({ taxRegistration: null, registerAtSubmission: differs });
    expect(screen.getByText("Seller's GST answer")).toBeTruthy();
    expect(screen.queryByText('Differs from the register')).toBeNull();
  });

  it('says that a GST difference holds the approval, with a way to the card for who may settle it', async () => {
    const held = review();
    const shown = (canSettleTax: boolean) =>
      ReviewView({
        review: { ...held, register: { ...held.register, blocksApproval: false, taxHold: true } },
        canSettleTax,
      });
    render(await shown(true));
    expect(screen.getByText(/Blocked until the GST answer is settled/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open GST' }).getAttribute('href')).toBe('#gst');
    cleanup();
    render(await shown(false));
    expect(screen.getByText(/Blocked until the GST answer is settled/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open GST' })).toBeNull();
  });

  it('explains a market with no register lookup', async () => {
    render(
      await ReviewView({
        review: review({
          register: {
            lookup: 'none',
            state: 'not-performed',
            mismatches: [],
            staleReason: null,
            checkedAt: null,
            blocksApproval: true,
            manualCheck: null,
          },
        }),
      }),
    );
    expect(screen.getByText(/no register lookup/)).toBeTruthy();
  });

  it('renders seller-written text as text, and unknown states as Unknown', async () => {
    render(
      await ReviewView({
        review: review({
          access: 'weird',
          current: revision({ content: content({ businessName: '<img src=x onerror=alert(1)>' }) }),
        }),
      }),
    );
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(within(document.body).getAllByText('Unknown').length).toBeGreaterThan(0);
  });
});

describe('the button that asks the register again', () => {
  afterEach(cleanup);
  const decide = { canDecide: false, canCheck: true, csrfToken: 'csrf' };
  const button = () =>
    screen.queryByRole<HTMLButtonElement>('button', { name: /Ask the register/ });
  const show = async (over: Partial<ReviewRead>, by = decide) => {
    cleanup();
    render(await ReviewView({ review: review(over), decide: by }));
    return button();
  };

  it('shows for a reviewer on a waiting application, and waits while a decision is settled', async () => {
    expect((await show({}))?.disabled).toBe(false);
    expect((await show({ decisionInProgress: true }))?.disabled).toBe(true);
  });

  it('is not there without the permission, without a lookup, or when nothing waits', async () => {
    expect(await show({}, { ...decide, canCheck: false })).toBeNull();
    expect(await show({ register: { ...review().register, lookup: 'none' } })).toBeNull();
    expect(await show({ access: 'approved' })).toBeNull();
    expect(
      await show({ access: 'rejected', current: revision({ status: 'rejected' }) }),
    ).toBeNull();
    expect(await show({ current: revision({ status: 'withdrawn' }) })).toBeNull();
  });

  it('says that only the register clears a negative', async () => {
    await show({ register: { ...review().register, state: 'negative', blocksApproval: true } });
    expect(
      screen.getByText('Blocked until the register shows the business as active'),
    ).toBeTruthy();
    const manualCheck = { observedOutcome: 'cancelled', recordedAt: '2026-10-08T01:00:00.000Z' };
    await show({ register: { ...review().register, blocksApproval: true, manualCheck } });
    expect(screen.getByText(/Blocked until a new manual check shows/)).toBeTruthy();
  });
});
