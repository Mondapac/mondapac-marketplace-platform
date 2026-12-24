// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast, Toaster } from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { membershipProblemOf } from './errors.ts';
import { assistantFormOf, assistantValueOf, endsAtOf, usdOf } from './form.ts';
import { OverridesSection } from './overrides-section.tsx';
import { MembershipCard } from './seller-card.tsx';
import { photoValueOf } from './photo-studio.tsx';
import type {
  AssistantLimits,
  AssistantValue,
  Override,
  PhotoStudioValue,
  SellerMembership,
} from './types.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-000000000001';
const OVERRIDE = '0190a000-0000-7000-8000-0000000000e1';
const ADMIN = '0190a000-0000-7000-8000-0000000000aa';
const LIMITS: AssistantLimits = {
  messagesPerMonth: 100_000,
  filesPerMonth: 10_000,
  rowsPerFile: 2_000,
  dailySpendCapMicroUsd: 100_000_000,
};
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>{node}</StepUpProvider>
    <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
  </NextIntlClientProvider>
);
const value = (patch: Partial<AssistantValue> = {}): AssistantValue => ({
  enabled: true,
  messagesPerMonth: 300,
  filesPerMonth: 20,
  rowsPerFile: 500,
  features: ['price-list', 'bulk-edit'],
  dailySpendCapMicroUsd: 500_000,
  ...patch,
});
const photo = (patch: Partial<PhotoStudioValue> = {}): PhotoStudioValue => ({
  cutoutMode: 'manual',
  cutoutsPerMonth: 30,
  whenLimitReached: 'no-cutout',
  ...patch,
});
const override = (patch: Partial<Override> = {}): Override => ({
  id: OVERRIDE,
  sellerId: SELLER,
  storeName: 'Halal Corner',
  entitlementKey: 'assistant.seller',
  value: value({ messagesPerMonth: 900 }),
  reason: 'Pilot seller',
  grantedAt: '2026-12-07T01:00:00Z',
  grantedByAccountId: ADMIN,
  endsAt: '2027-01-07T13:59:00Z',
  endedAt: null,
  version: 1,
  ...patch,
});
const membership = (patch: Partial<SellerMembership> = {}): SellerMembership => ({
  sellerId: SELLER,
  storeName: 'Halal Corner',
  plan: 'starter',
  planVersion: 0,
  planReason: null,
  planChangedAt: null,
  planChangedByAccountId: null,
  entitlements: {
    plan: 'starter',
    assistantSeller: null,
    photoStudio: { value: photo(), source: 'plan', endsAt: null },
  },
  openOverrides: [],
  ...patch,
});
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({ ok: false as const, failure: { status, code } });
const panel = (overrides: { overrides: Override[] } | null, canManage = true) =>
  render(
    wrap(
      <OverridesSection initial={overrides} canManage={canManage} csrfToken="csrf" zone="UTC" />,
    ),
  );
const card = (m: SellerMembership = membership(), canManage = true) =>
  render(
    wrap(
      <MembershipCard
        sellerId={SELLER}
        initial={m}
        limits={LIMITS}
        canManage={canManage}
        csrfToken="csrf"
        zone="UTC"
      />,
    ),
  );

vi.setConfig({ testTimeout: 30_000 });
beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  toast.dismiss();
});

describe('form helpers', () => {
  it('turns the typed values into the whole value, the cap in micro US dollars', () => {
    const form = { ...assistantFormOf(value()), dailySpendCapUsd: '1.25' };
    expect(assistantValueOf(form, LIMITS)).toEqual({
      ok: true,
      value: value({ dailySpendCapMicroUsd: 1_250_000 }),
    });
    expect(assistantFormOf(value()).dailySpendCapUsd).toBe('0.50');
    expect(usdOf(100_000_000)).toBe('100.00');
  });

  it('starts a plan with no value as off with every limit at 0', () => {
    expect(assistantFormOf(null)).toEqual({
      enabled: false,
      messagesPerMonth: '0',
      filesPerMonth: '0',
      rowsPerFile: '0',
      features: [],
      dailySpendCapUsd: '0.00',
    });
  });

  it('refuses numbers above the limits, fractions and a cap with more than 2 decimals', () => {
    const base = assistantFormOf(value());
    expect(assistantValueOf({ ...base, messagesPerMonth: '100001' }, LIMITS)).toEqual({
      ok: false,
      errors: { messagesPerMonth: true },
    });
    expect(assistantValueOf({ ...base, rowsPerFile: '1.5', filesPerMonth: '' }, LIMITS)).toEqual({
      ok: false,
      errors: { rowsPerFile: true, filesPerMonth: true },
    });
    expect(assistantValueOf({ ...base, dailySpendCapUsd: '0.505' }, LIMITS)).toMatchObject({
      ok: false,
    });
    expect(assistantValueOf({ ...base, dailySpendCapUsd: '100.01' }, LIMITS)).toMatchObject({
      ok: false,
    });
  });

  it('keeps the features in a fixed order and drops unknown ones', () => {
    const form = { ...assistantFormOf(value()), features: ['today', 'nope', 'price-list'] };
    const checked = assistantValueOf(form, LIMITS);
    expect(checked.ok && checked.value.features).toEqual(['price-list', 'today']);
  });

  it('ends an override at 23:59 of the chosen day on the given clock', () => {
    expect(endsAtOf('2027-01-07', 'UTC')).toBe('2027-01-07T23:59:00.000Z');
    expect(endsAtOf('2027-01-07', 'Australia/Brisbane')).toBe('2027-01-07T13:59:00.000Z');
    expect(endsAtOf('', 'UTC')).toBeNull();
  });

  it('names the message for each failure', () => {
    expect(membershipProblemOf({ status: 409, code: 'memberships.conflict' })).toBe('stale');
    expect(membershipProblemOf({ status: 409, code: 'memberships.override-open' })).toBe(
      'override-open',
    );
    expect(membershipProblemOf({ status: 503, code: 'memberships.unavailable' })).toBe(
      'unavailable',
    );
    expect(membershipProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(membershipProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});

describe('Open overrides on the Plans page', () => {
  it('is read-only without the manage key', () => {
    panel({ overrides: [override()] }, false);
    expect(screen.getByText('Pilot seller')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /End the override/ })).toBeNull();
  });

  it('says so when the open overrides could not be read', () => {
    panel(null);
    expect(
      screen.getByText('The open overrides could not be loaded. Try again later.'),
    ).toBeTruthy();
  });

  it('lists open overrides with a link to the seller and ends one without a code', async () => {
    panel({ overrides: [override()] });
    expect(screen.getByRole('link', { name: 'Halal Corner' }).getAttribute('href')).toBe(
      `/sellers/${SELLER}`,
    );
    expect(screen.getByText('Pilot seller')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End the override of Halal Corner now' }));
    call.mockResolvedValueOnce(
      ok({ override: override({ endedAt: '2026-12-08T00:00:00Z', version: 2 }) }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'End override' }));
    await waitFor(() => expect(screen.getByText('Override ended.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `memberships/admin/overrides/${OVERRIDE}/end`,
      { expectedVersion: 1 },
      'csrf',
    );
    expect(screen.getByText('No seller has an open override.')).toBeTruthy();
  });

  it('reads the overrides again when the one being ended has already ended', async () => {
    panel({ overrides: [override()] });
    fireEvent.click(screen.getByRole('button', { name: 'End the override of Halal Corner now' }));
    call.mockResolvedValueOnce(fail(409, 'memberships.override-ended'));
    call.mockResolvedValueOnce(ok({ overrides: [] }));
    fireEvent.click(screen.getByRole('button', { name: 'End override' }));
    await waitFor(() => expect(screen.getByText('This override has already ended.')).toBeTruthy());
    expect(call).toHaveBeenNthCalledWith(2, 'GET', 'memberships/admin/overrides');
  });
});

describe('Membership card on the seller page', () => {
  it('shows the plan and no assistant for a seller on the default plan', () => {
    card();
    expect(screen.getByText('Starter')).toBeTruthy();
    expect(screen.getByText('Off')).toBeTruthy();
    expect(screen.getByText('No assistant')).toBeTruthy();
  });

  it('shows an open override, where the assistant comes from, and offers End instead of Give', () => {
    card(
      membership({
        entitlements: {
          plan: 'starter',
          assistantSeller: {
            value: value({ messagesPerMonth: 900 }),
            source: 'override',
            endsAt: '2027-01-07T13:59:00Z',
          },
        },
        openOverrides: [override()],
      }),
    );
    expect(screen.getByText(/Override until/)).toBeTruthy();
    expect(
      screen.getByText(/A seller assistant override is open until .*Pilot seller/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Give seller assistant override' })).toBeNull();
    expect(screen.getByRole('button', { name: 'End seller assistant override' })).toBeTruthy();
  });

  it('is read-only without the manage key', () => {
    card(membership(), false);
    expect(screen.queryByRole('button', { name: 'Change plan' })).toBeNull();
    expect(screen.getByText("You can see this seller's plan but not change it.")).toBeTruthy();
  });

  it('changes the plan with a reason and the plan version seen', async () => {
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    const dialog = screen.getByRole('dialog', { name: "Change this seller's plan" });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    expect(within(dialog).getByText('Enter a reason of 1 to 500 characters.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Plan'), { target: { value: 'pro' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: '  Pilot of the seller assistant  ' },
    });
    call.mockResolvedValueOnce(
      ok(
        membership({
          plan: 'pro',
          planVersion: 1,
          planReason: 'Pilot of the seller assistant',
          planChangedAt: '2026-12-07T02:00:00Z',
          entitlements: {
            plan: 'pro',
            assistantSeller: { value: value(), source: 'plan', endsAt: null },
          },
        }),
      ),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    await waitFor(() => expect(screen.getByText('Plan changed.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `memberships/admin/sellers/${SELLER}/plan`,
      { plan: 'pro', expectedVersion: 0, reason: 'Pilot of the seller assistant' },
      'csrf',
    );
    expect(screen.getByText('Pro')).toBeTruthy();
  });

  it('refuses the plan the seller is already on before sending', () => {
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Change plan' }));
    const dialog = screen.getByRole('dialog', { name: "Change this seller's plan" });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'x' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change plan' }));
    expect(within(dialog).getByText('The seller is already on this plan.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('gives an override with an end date and reason, then reads the membership again', async () => {
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Give seller assistant override' }));
    const drawer = screen.getByRole('dialog', { name: 'Give seller assistant override' });
    const submit = () =>
      fireEvent.click(within(drawer).getByRole('button', { name: 'Give override' }));
    submit();
    expect(screen.getByText('Choose the day the override ends.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: 'Seller assistant on' }));
    fireEvent.change(screen.getByLabelText('Messages a month'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Ends on'), { target: { value: '2027-01-07' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Pilot seller' } });
    call.mockResolvedValueOnce(ok({ override: override() }));
    call.mockResolvedValueOnce(ok(membership({ openOverrides: [override()] })));
    submit();
    await waitFor(() => expect(screen.getByText('Override given.')).toBeTruthy());
    expect(call.mock.calls[0]).toEqual([
      'POST',
      'memberships/admin/overrides',
      {
        sellerId: SELLER,
        entitlementKey: 'assistant.seller',
        value: {
          enabled: true,
          messagesPerMonth: 900,
          filesPerMonth: 0,
          rowsPerFile: 0,
          features: [],
          dailySpendCapMicroUsd: 0,
        },
        endsAt: '2027-01-07T23:59:00.000Z',
        reason: 'Pilot seller',
      },
      'csrf',
    ]);
    expect(call).toHaveBeenNthCalledWith(2, 'GET', `memberships/admin/sellers/${SELLER}`);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'End seller assistant override' })).toBeTruthy(),
    );
  });
});

describe('Photo studio by plan (phase 2d)', () => {
  const photoOverride = (patch: Partial<Override> = {}): Override =>
    override({
      id: '0190a000-0000-7000-8000-0000000000e2',
      entitlementKey: 'catalog.photo-studio',
      value: photo({ cutoutMode: 'off', cutoutsPerMonth: 0 }),
      reason: 'Paused while photos are checked',
      ...patch,
    });

  it('turns the typed values into the whole value and refuses a count out of range', () => {
    const limits = { cutoutsPerMonth: 100_000 };
    expect(photoValueOf({ cutoutMode: 'automatic', cutoutsPerMonth: ' 300 ' }, limits)).toEqual(
      photo({ cutoutMode: 'automatic', cutoutsPerMonth: 300 }),
    );
    expect(photoValueOf({ cutoutMode: 'manual', cutoutsPerMonth: '100001' }, limits)).toBeNull();
    expect(photoValueOf({ cutoutMode: 'manual', cutoutsPerMonth: '2.5' }, limits)).toBeNull();
    expect(photoValueOf({ cutoutMode: 'manual', cutoutsPerMonth: '' }, limits)).toBeNull();
  });

  it('names what each open override is for', () => {
    panel({ overrides: [override(), photoOverride()] });
    expect(screen.getByText('Seller assistant', { selector: 'td, td *' })).toBeTruthy();
    expect(screen.getByText('Photo studio', { selector: 'td, td *' })).toBeTruthy();
    expect(screen.getByText('Paused while photos are checked')).toBeTruthy();
  });

  it('shows the photo studio on the seller page, from the plan', () => {
    card();
    expect(screen.getByText('Manual')).toBeTruthy();
    expect(screen.getByText('30 photos a month')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Give photo studio override' })).toBeTruthy();
  });

  it('gives a photo studio override with the photo key, then reads the membership again', async () => {
    card();
    fireEvent.click(screen.getByRole('button', { name: 'Give photo studio override' }));
    const drawer = screen.getByRole('dialog', { name: 'Give photo studio override' });
    expect(within(drawer).getByLabelText<HTMLInputElement>('Photos a month').value).toBe('30');
    fireEvent.change(within(drawer).getByLabelText('Background removal'), {
      target: { value: 'off' },
    });
    // Off needs no count: the field shows 0 and cannot be typed in.
    expect(within(drawer).getByLabelText<HTMLInputElement>('Photos a month').disabled).toBe(true);
    fireEvent.change(within(drawer).getByLabelText('Ends on'), { target: { value: '2027-01-07' } });
    fireEvent.change(within(drawer).getByLabelText('Reason'), {
      target: { value: 'Paused while photos are checked' },
    });
    const after = membership({
      entitlements: {
        plan: 'starter',
        assistantSeller: null,
        photoStudio: {
          value: photo({ cutoutMode: 'off', cutoutsPerMonth: 0 }),
          source: 'override',
          endsAt: '2027-01-07T23:59:00Z',
        },
      },
      openOverrides: [photoOverride()],
    });
    call.mockResolvedValueOnce(ok({ override: photoOverride() }));
    call.mockResolvedValueOnce(ok(after));
    fireEvent.click(within(drawer).getByRole('button', { name: 'Give override' }));
    await waitFor(() => expect(screen.getByText('Override given.')).toBeTruthy());
    expect(call.mock.calls[0]).toEqual([
      'POST',
      'memberships/admin/overrides',
      {
        sellerId: SELLER,
        entitlementKey: 'catalog.photo-studio',
        value: photo({ cutoutMode: 'off', cutoutsPerMonth: 0 }),
        endsAt: '2027-01-07T23:59:00.000Z',
        reason: 'Paused while photos are checked',
      },
      'csrf',
    ]);
    expect(call).toHaveBeenNthCalledWith(2, 'GET', `memberships/admin/sellers/${SELLER}`);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'End photo studio override' })).toBeTruthy(),
    );
    expect(screen.getByText(/A photo studio override is open until/)).toBeTruthy();
    // The assistant override is separate: its Give stays.
    expect(screen.getByRole('button', { name: 'Give seller assistant override' })).toBeTruthy();
  });

  it('ends the open photo studio override', async () => {
    card(membership({ openOverrides: [photoOverride()] }));
    fireEvent.click(screen.getByRole('button', { name: 'End photo studio override' }));
    call.mockResolvedValueOnce(
      ok({ override: photoOverride({ endedAt: '2026-12-10T00:00:00Z', version: 2 }) }),
    );
    call.mockResolvedValueOnce(ok(membership()));
    fireEvent.click(screen.getByRole('button', { name: 'End override' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Give photo studio override' })).toBeTruthy(),
    );
    expect(call.mock.calls[0]).toEqual([
      'POST',
      'memberships/admin/overrides/0190a000-0000-7000-8000-0000000000e2/end',
      { expectedVersion: 1 },
      'csrf',
    ]);
  });
});
