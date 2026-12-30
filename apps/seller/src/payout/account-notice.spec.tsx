// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { PayoutAccountNoticeBanner } from './account-notice-banner.tsx';
import { payoutAccountAskedOf, type PayoutAccountAsked } from './account-notice-types.ts';

const copy = messages.payout.notice;
const asked: PayoutAccountAsked = {
  state: 'asked',
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  ...{ stops: true, pastDue: false, inReview: false },
};
const show = (change: Partial<PayoutAccountAsked>, isOwner = true, onAccountPage = false) => {
  cleanup();
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PayoutAccountNoticeBanner
        asked={{ ...asked, ...change }}
        isOwner={isOwner}
        onAccountPage={onAccountPage}
      />
    </NextIntlClientProvider>,
  );
  return screen.getByRole(change.state === 'stopped' ? 'alert' : 'status').textContent;
};
afterEach(cleanup);

describe('the notice of a missing payout account', () => {
  it('names the last day in the zone of the store, and a stop only where sales stop', () => {
    const stops = show({});
    expect(stops).toContain('Set up your payout account by 31 Jan 2027');
    expect(stops).toContain(copy['asked-body-stops']);
    expect(screen.getByRole('link').getAttribute('href')).toBe('/accounting/payout-account');
    const reminder = show({ stops: false });
    expect(reminder).toContain(copy['asked-body']);
    expect(reminder).not.toContain('buy');
    // The day is over and sales go on: no day is named.
    for (const change of [{ stops: false }, {}]) {
      const late = show({ ...change, pastDue: true });
      expect(late).toContain(copy['asked-late']);
      expect(late).not.toContain('that day');
    }
  });

  it('says that buyers cannot buy and that a person reviews the case', () => {
    const stopped = show({ state: 'stopped', pastDue: true });
    expect(stopped).toContain(copy.stopped);
    expect(stopped).not.toContain(copy.review);
    expect(show({ state: 'stopped', pastDue: true, inReview: true })).toContain(copy.review);
  });

  it('tells everyone but the owner whom to ask, and needs no link on the page itself', () => {
    expect(show({}, false)).toContain(copy['ask-owner']);
    expect(screen.queryByRole('link')).toBeNull();
    expect(show({}, true, true)).not.toContain(copy['ask-owner']);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('asks nothing more once the account is ready, and says when buyers can buy again', () => {
    for (const state of ['asked', 'stopped'] as const) {
      cleanup();
      const { container } = render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <PayoutAccountNoticeBanner
            asked={{ ...asked, state }}
            isOwner
            onAccountPage
            accountReady
          />
        </NextIntlClientProvider>,
      );
      expect(container.textContent).toBe(
        state === 'asked' ? '' : `${copy.ready}${copy['ready-body']}`,
      );
    }
  });

  it('still says that payouts are on hold when the account is ready during a review', () => {
    const { container } = render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <PayoutAccountNoticeBanner
          asked={{ ...asked, state: 'stopped', pastDue: true, inReview: true }}
          isOwner
          onAccountPage
          accountReady
        />
      </NextIntlClientProvider>,
    );
    expect(container.textContent).toContain(copy.review);
  });

  it('shows nothing when nothing is asked, while Stripe checks, or for an unknown answer', () => {
    const { state, inReview, ...details } = asked;
    expect(inReview).toBe(false);
    expect(payoutAccountAskedOf({ state, details: { ...details, reviewSince: null } })).toEqual(
      asked,
    );
    for (const body of [
      null,
      { state: 'none', details: null },
      { state: 'checking', details },
      { state: 'asked', details: null },
      { state: 'asked', details: { ...details, dueAt: 'soon' } },
    ]) {
      expect(payoutAccountAskedOf(body)).toBeNull();
    }
  });
});
