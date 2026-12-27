// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import type { SellerTermsText } from '../setup/seller-terms.ts';
import { SellerTermsPage } from './seller-terms-page.tsx';
import { TermsNoticeBanner } from './terms-notice-banner.tsx';
import { termsAskedOf, type TermsAsked } from './types.ts';

const call = vi.mocked(callApi);
const copy = messages['seller-terms'];
const NOW = Date.parse('2027-01-10T00:00:00Z');
const asked: TermsAsked = {
  state: 'asked',
  versionNo: 4,
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  stops: true,
};
const terms = (versionNo: number): SellerTermsText => ({
  versionNo,
  blocks: [{ type: 'paragraph', spans: [{ text: `Words of version ${versionNo}`, href: null }] }],
});
const wrap = (node: ReactNode, locale = 'en-AU') => (
  <NextIntlClientProvider locale={locale} messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const pageOf = (versionNo: number, request: TermsAsked | null = asked) => (
  <SellerTermsPage terms={terms(versionNo)} asked={request} now={NOW} csrfToken="t" />
);
const box = () => screen.getByRole<HTMLInputElement>('checkbox');
const press = () => fireEvent.click(screen.getByRole('button', { name: copy.accept.action }));

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe('the notice of new Seller terms', () => {
  it('names the last day in the zone of the request, and what follows only when sales stop', () => {
    const { rerender } = render(wrap(<TermsNoticeBanner asked={asked} isOwner now={NOW} />));
    const notice = () => screen.getByRole('status').textContent;
    expect(notice()).toContain('Accept the new Seller terms by 31 Jan 2027');
    expect(notice()).toContain(copy.notice.owner['asked-body-stops']);
    expect(notice()).toContain(copy.notice.still);
    expect(screen.getByRole('link', { name: copy.notice.open }).getAttribute('href')).toBe(
      '/settings/seller-terms',
    );
    const reminder = { ...asked, stops: false };
    rerender(wrap(<TermsNoticeBanner asked={reminder} isOwner now={NOW} />));
    expect(notice()).toContain(copy.notice.owner['asked-body']);
    expect(notice()).not.toContain('buy');
    // Nothing stops, so a day that has passed is not named.
    const late = Date.parse(asked.dueAt);
    rerender(wrap(<TermsNoticeBanner asked={reminder} isOwner now={late} />));
    expect(notice()).toContain(copy.notice['asked-late']);
    // The day is over but sales go on (nobody was told in time): nothing speaks of "that day".
    rerender(wrap(<TermsNoticeBanner asked={asked} isOwner now={late} />));
    expect(notice()).toContain(copy.notice.owner['asked-body']);
    expect(notice()).not.toContain('that day');
  });

  it('says that buyers cannot buy, and tells everyone but the owner whom to ask', () => {
    render(
      wrap(<TermsNoticeBanner asked={{ ...asked, state: 'stopped' }} isOwner={false} now={NOW} />),
    );
    const notice = screen.getByRole('alert').textContent;
    expect(notice).toContain(copy.notice.stopped);
    expect(notice).toContain(copy.notice['stopped-body']);
    expect(notice).toContain(copy.notice['ask-owner']);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows nothing when nothing is asked, or for an answer it does not know', () => {
    const { state, ...request } = asked;
    expect(termsAskedOf({ state, request: { ...request, askedAt: 'x' } })).toEqual(asked);
    for (const body of [
      null,
      { state: 'none', request: null },
      { state: 'asked', request: null },
      { state: 'later', request },
      { state: 'asked', request: { ...request, dueAt: 'soon' } },
    ]) {
      expect(termsAskedOf(body)).toBeNull();
    }
  });
});

describe('Settings › Seller terms', () => {
  it('shows the text with nothing to tick while nothing is asked', () => {
    render(wrap(pageOf(4, null)));
    expect(screen.getByText('Words of version 4')).toBeTruthy();
    expect(screen.getByText(copy.nothing)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: copy.accept.action })).toBeNull();
  });

  it('sends nothing before the tick, then the version on show', async () => {
    call.mockResolvedValue({ ok: true, body: {} } as never);
    render(wrap(pageOf(4)));
    press();
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText(copy.accept.missing)).toBeTruthy();
    expect(document.activeElement).toBe(box());
    fireEvent.click(box());
    press();
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'sellers/own-terms-request/accept',
      { versionNo: 4 },
      't',
    );
    expect(screen.getByText('You accepted version 4')).toBeTruthy();
    expect(screen.getByText(copy['accepted-body'])).toBeTruthy();
    expect(document.activeElement?.textContent).toContain('You accepted version 4');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('says that the store sells again when it was stopped', async () => {
    call.mockResolvedValue({ ok: true, body: {} } as never);
    render(wrap(pageOf(4, { ...asked, state: 'stopped' })));
    fireEvent.click(box());
    press();
    expect(await screen.findByText(copy['accepted-open'])).toBeTruthy();
  });

  it('asks for a new tick when a newer version came meanwhile', async () => {
    const failure = { status: 409, code: 'terms.outdated' };
    call.mockResolvedValue({ ok: false, failure } as never);
    const { rerender } = render(wrap(pageOf(4)));
    fireEvent.click(box());
    press();
    expect(await screen.findByText(copy.problem.outdated)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalled();
    expect(box().checked).toBe(false);
    rerender(wrap(pageOf(5)));
    expect(screen.getByText('Words of version 5')).toBeTruthy();
    expect(box().checked).toBe(false);
  });

  it('keeps the tick after a failure, and says that nothing was accepted', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'x' } } as never);
    render(wrap(pageOf(4)));
    fireEvent.click(box());
    press();
    expect(await screen.findByText(copy.problem.other)).toBeTruthy();
    expect(box().checked).toBe(true);
  });

  it('says that the text is English on a panel in another language', () => {
    render(wrap(pageOf(4), 'fa'));
    expect(screen.getByText(copy['english-only'])).toBeTruthy();
  });
});
