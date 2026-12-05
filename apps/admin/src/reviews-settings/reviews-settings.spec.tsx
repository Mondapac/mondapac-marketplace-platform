// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { visibleSettings } from '../settings/settings-nav.ts';
import { ReviewsSettingsPanel } from './reviews-settings-panel.tsx';
import { reviewsSettingsOf, type ReviewsSettings } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    {node}
  </NextIntlClientProvider>
);
const RULES = {
  reviewWindowDays: 60,
  editWindowDays: 30,
  maxSubmissionsPerAccountPerDay: 20,
  maxHelpfulVotesPerAccountPerDay: 50,
  titleMaxLength: 120,
  bodyMaxLength: 2000,
  replyMaxLength: 1000,
  replyEditWindowDays: 7,
  sellerRatingMinCount: 10,
  blockedTerms: ['spamword', 'junk'],
};
const OFF: ReviewsSettings = { status: 'off', updatedAt: null, rules: RULES };
const ON: ReviewsSettings = { status: 'active', updatedAt: '2026-12-05T06:50:00Z', rules: RULES };
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code, message: code },
});
const mount = (initial = OFF, canManage = true) =>
  render(
    wrap(
      <ReviewsSettingsPanel
        initial={initial}
        canManage={canManage}
        csrfToken="csrf"
        zone="Australia/Brisbane"
      />,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('reviews settings answers', () => {
  it('reads the API answer and refuses anything else', () => {
    expect(reviewsSettingsOf(ON)).toEqual(ON);
    expect(reviewsSettingsOf({ status: 'off', updatedAt: null, rules: null })).toEqual({
      status: 'off',
      updatedAt: null,
      rules: null,
    });
    // A malformed rules block is shown as "no rules", never half-read.
    expect(reviewsSettingsOf({ ...ON, rules: { ...RULES, bodyMaxLength: '2000' } })?.rules).toBe(
      null,
    );
    expect(reviewsSettingsOf({ status: 'on' })).toBeNull();
    expect(reviewsSettingsOf(null)).toBeNull();
  });
});

describe('settings map', () => {
  it('lists Buyer reviews under Catalogue for the view key, view only without manage', () => {
    const groups = visibleSettings(['reviews.settings.view']);
    expect(groups.map((entry) => entry.group.id)).toEqual(['catalogue']);
    expect(groups[0]!.links).toEqual([
      {
        link: expect.objectContaining({ id: 'reviews', href: '/settings/reviews' }),
        viewOnly: true,
      },
    ]);
    const managed = visibleSettings(['reviews.settings.view', 'reviews.settings.manage']);
    expect(managed[0]!.links[0]!.viewOnly).toBe(false);
  });
});

describe('ReviewsSettingsPanel', () => {
  it('shows the state and the Market rules read-only', () => {
    mount();
    expect(screen.getByText('Off')).toBeTruthy();
    expect(screen.getByText('60 days')).toBeTruthy();
    expect(screen.getByText('Up to 20 a day')).toBeTruthy();
    expect(screen.getByText('Up to 2000 characters')).toBeTruthy();
    expect(screen.getByText('10 rated orders')).toBeTruthy();
    expect(screen.getByText('spamword, junk')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('asks first, then turns on with a closed body and shows the answer', async () => {
    call.mockResolvedValueOnce(ok(ON));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on reviews' }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on', hidden: true }));
    await waitFor(() =>
      expect(screen.getByText('On: buyers can write and read reviews')).toBeTruthy(),
    );
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'reviews/admin/settings',
      { status: 'active' },
      'csrf',
    );
    expect(screen.getByRole('button', { name: 'Turn off reviews' })).toBeTruthy();
  });

  it('asks before turning off too, and a cancel sends nothing', () => {
    mount(ON);
    fireEvent.click(screen.getByRole('button', { name: 'Turn off reviews' }));
    expect(screen.getByText('Turn off buyer reviews?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', hidden: true }));
    expect(call).not.toHaveBeenCalled();
  });

  it('leaves the screen as it was when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce(fail(403, 'step-up.cancelled'));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on reviews' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on', hidden: true }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Off')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('re-reads and says so when the switch is refused', async () => {
    call.mockResolvedValueOnce(fail(403, 'access.denied'));
    call.mockResolvedValueOnce(ok(OFF));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on reviews' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on', hidden: true }));
    await waitFor(() =>
      expect(screen.getByText('You do not have permission to switch buyer reviews.')).toBeTruthy(),
    );
    expect(call).toHaveBeenLastCalledWith('GET', 'reviews/admin/settings');
  });

  it('gives a view-only admin no switch', () => {
    mount(ON, false);
    expect(screen.queryByRole('button', { name: 'Turn off reviews' })).toBeNull();
    expect(screen.getByText('On: buyers can write and read reviews')).toBeTruthy();
  });

  it('warns when the Market has no review rules', () => {
    mount({ status: 'off', updatedAt: null, rules: null });
    expect(screen.getByText('This Market has no review rules')).toBeTruthy();
    expect(screen.queryByText('Review rules')).toBeNull();
  });
});
