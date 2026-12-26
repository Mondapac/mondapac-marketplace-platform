// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { BuyingNoticeBanner } from './buying-notice-banner.tsx';
import { BUYING_CLOSED_REASONS, buyingNoticeOf, type BuyingNoticeView } from './types.ts';

const copy = messages.buying;
const show = (notice: BuyingNoticeView, zone = 'Australia/Brisbane', email = 'help@example.com') =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BuyingNoticeBanner notice={notice} zone={zone} supportEmail={email} />
    </NextIntlClientProvider>,
  );
afterEach(cleanup);

describe('the notice of a store closed for buying (tax section PR 0.6)', () => {
  it.each(BUYING_CLOSED_REASONS)('says why, what to do and what goes on: %s', (reason) => {
    show({ state: 'closed', reason });
    const notice = screen.getByRole('alert');
    expect(notice.textContent).toContain(copy.closed.title);
    expect(notice.textContent).toContain(copy.closed[reason]);
    expect(notice.textContent).toContain(
      reason === 'not-registered' ? copy.todo.registered : copy.todo.closed,
    );
    expect(notice.textContent).toContain(copy.still);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'mailto:help@example.com?subject=GST%20status%20of%20my%20store',
    );
  });

  it('names the last moment on the seller`s own clock, not as an alarm', () => {
    const closesAt = '2027-01-08T15:30:00Z';
    show({ state: 'closing', closesAt });
    expect(screen.getByRole('status').textContent).toMatch(/by 9 Jan 2027/);
    expect(screen.getByRole('status').textContent).toContain(copy.todo.closing);
    expect(screen.getByRole('status').textContent).not.toContain(copy.still);
    cleanup();
    show({ state: 'closing', closesAt }, 'Pacific/Pago_Pago', '');
    expect(screen.getByRole('status').textContent).toMatch(/by 8 Jan 2027/);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows nothing for an open store or an answer it does not know', () => {
    const none = { reason: null, closesAt: null };
    for (const body of [
      null,
      { state: 'open', ...none },
      { state: 'closed', reason: 'new-reason', closesAt: null },
      { state: 'closing', ...none },
    ]) {
      expect(buyingNoticeOf(body)).toBeNull();
    }
    expect(buyingNoticeOf({ state: 'closed', reason: 'no-answer', closesAt: null })).toEqual({
      state: 'closed',
      reason: 'no-answer',
    });
  });
});
