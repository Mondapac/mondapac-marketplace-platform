// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../server/server-fetch.ts', () => ({ serverGet: vi.fn() }));
vi.mock('../server/support-email.ts', () => ({ supportEmail: vi.fn() }));

import { RegistrationWarningBanner } from './registration-warning-banner.tsx';
import { RegistrationWarning } from './registration-warning.tsx';
import { registrationWarningOf, type RegistrationWarningView } from './types.ts';

const copy = messages['registration-warning'];
const warning: RegistrationWarningView = {
  ...{ state: 'near', currency: 'AUD', threshold: '7500000' },
  ...{ lastTwelveMonths: '7499999', nextTwelveMonths: '6083333' },
  ...{ projectedFromDays: 90, refundsSubtracted: false },
};
const show = (patch: Partial<RegistrationWarningView> = {}, email = 'help@example.com') => {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <RegistrationWarningBanner warning={{ ...warning, ...patch }} supportEmail={email} />
    </NextIntlClientProvider>,
  );
  return screen.getByRole('status').textContent;
};
afterEach(cleanup);

describe('the notice near the GST registration limit (tax section PR 4.2)', () => {
  it('shows the limit and both amounts, and never rounds up to the limit', () => {
    const text = show();
    expect(text).toMatch(
      /^Your Mondapac sales are close to the GST registration limit of \$75,000/,
    );
    expect(text).toContain('Last 12 months: $74,999');
    expect(text).toMatch(/last 90 days: about \$60,833/);
    expect(text).toContain(copy.counted);
    expect(text).toContain(copy.elsewhere);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'mailto:help@example.com?subject=GST%20registration%20of%20my%20store',
    );
  });

  it.each(['reached', 'near', 'expected'] as const)(
    'is information, never advice, and closes nothing: %s',
    (state) => {
      const text = show({ state });
      expect(text).toContain(copy.advice);
      expect(text).toContain(copy.store);
      expect(text).not.toMatch(/you must/i);
    },
  );

  it('follows the rule: refunds taken off, another currency, and no link without an address', () => {
    const text = show(
      {
        ...{ state: 'expected', currency: 'JPY', threshold: '40000', refundsSubtracted: true },
        ...{ lastTwelveMonths: '10000', nextTwelveMonths: '41000', projectedFromDays: 30 },
      },
      '',
    );
    expect(text).toMatch(/40,000/);
    expect(text).not.toContain('$');
    expect(text).toContain(copy['counted-after-refunds']);
    expect(text).not.toContain(copy.counted);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows nothing without a warning or for an answer it does not know', () => {
    const { currency, ...rest } = warning;
    expect(registrationWarningOf({ currency, warning: rest })).toEqual(warning);
    for (const body of [
      null,
      { currency, warning: null },
      { currency, warning: { ...rest, state: 'later' } },
      { currency, warning: { ...rest, threshold: 7500000 } },
      { currency, warning: { ...rest, lastTwelveMonths: '-1' } },
      { warning: rest },
    ]) {
      expect(registrationWarningOf(body)).toBeNull();
    }
  });

  it('is not even asked for by somebody who may not see the store`s sales', () => {
    expect(RegistrationWarning({ permissionKeys: ['catalog.offer.view'] })).toBeNull();
    expect(RegistrationWarning({ permissionKeys: ['ordering.seller-order.view'] })).not.toBeNull();
  });
});
