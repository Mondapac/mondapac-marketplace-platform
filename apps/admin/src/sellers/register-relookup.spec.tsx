// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { RegisterNowCard } from './register-now-card.tsx';
import { RegisterRelookup, relookupErrorOf } from './register-relookup.tsx';
import { expectNoToast, expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const answer = (said: string, state: string) =>
  call.mockResolvedValue({ ok: true, status: 200, body: { answer: said, state } });
const fail = (status: number, code: string) =>
  call.mockResolvedValue({ ok: false, failure: { status, code } });

const mount = (disabled = false) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <RegisterRelookup sellerId={SELLER} csrfToken="csrf" disabled={disabled} />
    </NextIntlClientProvider>,
  );
const button = () => screen.getByRole('button', { name: 'Ask the register again' });

describe('ask the register again', () => {
  beforeEach(() => {
    call.mockReset();
    router.refresh.mockReset();
  });
  afterEach(cleanup);

  it('sends one empty request, says active in a toast and reads the page again', async () => {
    answer('active', 'active');
    mount();
    expect(screen.getByText(/A match doesn't prove that the applicant controls/)).toBeTruthy();
    fireEvent.click(button());
    fireEvent.click(button());
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call.mock.calls).toEqual([
      ['POST', `sellers/admin/${SELLER}/register-check`, {}, 'csrf'],
    ]);
    await expectToast('The register shows this business as active.');
  });

  it.each([
    ['not-found', 'negative', "The register doesn't show this business number."],
    ['cancelled', 'negative', 'The register shows this business number as cancelled.'],
    ['unavailable', 'negative', /couldn't be reached, so the last result stays/],
    ['unavailable', 'unavailable', "The register couldn't be reached. Try again later."],
  ])('keeps the answer %s (%s) on the page', async (said, state, text) => {
    answer(said, state);
    mount();
    fireEvent.click(button());
    expect(await screen.findByText(text)).toBeTruthy();
    expect(router.refresh).toHaveBeenCalledOnce();
    expectNoToast();
  });

  it('warns in a toast when the seller changed their details during the call', async () => {
    answer('active', 'stale');
    mount();
    fireEvent.click(button());
    await expectToast(/since changed their details/, 'warning');
  });

  it('names a limit and stays; reads the page again when the file changed', async () => {
    fail(429, 'lookup.limit');
    mount();
    fireEvent.click(button());
    expect((await screen.findByRole('alert')).textContent).toMatch(/today's register checks/);
    expect(router.refresh).not.toHaveBeenCalled();
    fail(409, 'conflict.stale');
    fireEvent.click(button());
    await expectToast(/business number or its result changed meanwhile/, 'error');
    expect(router.refresh).toHaveBeenCalledOnce();
  });

  it('has a text for every refusal it names', () => {
    const texts = messages.sellers.relookup.error as Record<string, string>;
    for (const code of [
      'lookup.limit',
      'request.throttled',
      'review.no-register-lookup',
      'file.incomplete',
      'seller-access.wrong-state',
      'file.decision-in-progress',
      'conflict.stale',
      'file.not-found',
      'access.denied',
      'request.csrf',
    ]) {
      const key = relookupErrorOf({ status: 409, code });
      expect(key).not.toBe('unknown');
      expect(texts[key]).toBeTruthy();
    }
    expect(relookupErrorOf({ status: 503, code: 'sellers.unavailable' })).toBe('unavailable');
    expect(relookupErrorOf({ status: 500, code: 'x' })).toBe('unknown');
  });

  it('waits while a decision is settled', () => {
    mount(true);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(button().getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toMatch(/while a decision is being settled/);
    fireEvent.click(button());
    expect(call).not.toHaveBeenCalled();
  });

  it('the card of the saved number says whether the seller can submit', async () => {
    const card = async (blocksSubmit: boolean) =>
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          {await RegisterNowCard({
            sellerId: SELLER,
            check: {
              lookup: 'configured',
              identifierSaved: true,
              state: blocksSubmit ? 'negative' : 'active',
              checkedAt: '2026-10-08T00:59:00.000Z',
              blocksSubmit,
            },
            csrfToken: 'csrf',
            zone: 'UTC',
          })}
        </NextIntlClientProvider>,
      );
    const { unmount } = await card(true);
    expect(screen.getByText('Not found or cancelled')).toBeTruthy();
    expect(screen.getByText(/can't submit until the register shows/)).toBeTruthy();
    expect(button()).toBeTruthy();
    unmount();
    await card(false);
    expect(screen.getByText('Not blocked by the register check')).toBeTruthy();
  });
});
