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
      {
        'not-registered': copy.todo.registered,
        'difference-overdue': copy.todo.warning,
        'no-answer': copy.todo.send,
        'not-settled': copy.todo.send,
      }[reason],
    );
    expect(notice.textContent).toContain(copy.still);
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'mailto:help@example.com?subject=GST%20status%20of%20my%20store',
    );
  });

  it('warns about a difference with its date on the seller`s own clock, and says that buyers can buy', () => {
    const warning = { state: 'warning', settleBy: '2027-01-08T15:30:00Z', closes: false } as const;
    show({ ...warning, overdue: false });
    expect(screen.getByRole('status').textContent).toMatch(/^Settle your GST status by 9 Jan 2027/);
    expect(screen.getByRole('status').textContent).toMatch(/Buyers can still buy/);
    expect(screen.getByRole('status').textContent).toContain(copy.todo.warning);
    expect(screen.getByRole('status').textContent).not.toContain(copy.still);
    cleanup();
    show({ ...warning, overdue: true }, 'Pacific/Pago_Pago', '');
    expect(screen.getByRole('status').textContent).toMatch(
      /^Your GST status was due by 8 Jan 2027/,
    );
    expect(screen.getByRole('status').textContent).toMatch(/still shows.*can still buy/);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    show({ ...warning, overdue: false, closes: true });
    expect(screen.getByRole('status').textContent).toContain(copy.warning['body-closes']);
    expect(screen.getByRole('status').textContent).not.toMatch(/still buy/);
  });

  it('takes the owner to the GST status page, and nobody else', () => {
    const notice = { state: 'closed', reason: 'no-answer' } as const;
    show(notice);
    expect(screen.queryByRole('link', { name: copy.page })).toBeNull();
    cleanup();
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <BuyingNoticeBanner notice={notice} zone={null} supportEmail="" canReport />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('link', { name: copy.page }).getAttribute('href')).toBe(
      '/settings/gst',
    );
  });

  it('shows nothing for an open store or an answer it does not know', () => {
    const none = { reason: null, settleBy: null, overdue: false };
    for (const body of [
      null,
      { state: 'open', ...none },
      { ...none, state: 'closed', reason: 'new-reason' },
      { state: 'warning', ...none },
    ]) {
      expect(buyingNoticeOf(body)).toBeNull();
    }
    expect(buyingNoticeOf({ ...none, state: 'closed', reason: 'no-answer' })).toEqual({
      state: 'closed',
      reason: 'no-answer',
    });
  });
});
