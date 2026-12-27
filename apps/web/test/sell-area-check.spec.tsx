// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { sellerAreaFor } from '../src/sell/actions.ts';
import { SELL_FORM_ID, SellerAreaCheck } from '../src/sell/seller-area-check.tsx';
import { sellerAreaAnswer } from '../src/storefront/source.ts';
import type { SellerAreaAnswer } from '../src/storefront/types.ts';

// "Is Mondapac open in your area?" on the sell page (seller sign-up journey PR 1.3).

afterEach(cleanup);

function renderCheck(check: (postcode: string) => Promise<SellerAreaAnswer>) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SellerAreaCheck postcodeInput="numeric" check={check} />
    </NextIntlClientProvider>,
  );
}
const field = () => screen.getByLabelText('Postcode');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const press = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button'));
    await Promise.resolve();
  });
const said = () => screen.getByRole('status').textContent;
const answer = (kind: SellerAreaAnswer['kind']) => () => Promise.resolve({ kind });

describe('the postcode check', () => {
  it('leads to the form where new stores are taken', async () => {
    const check = vi.fn(answer('open'));
    renderCheck(check);
    type(' 4119 ');
    await press();
    expect(check).toHaveBeenCalledWith('4119');
    expect(said()).toContain('Yes, we take new stores in 4119.');
    const link = screen.getByRole('link', { name: 'Create your account' });
    expect(link.getAttribute('href')).toBe(`#${SELL_FORM_ID}`);
    const card = document.createElement('div');
    card.id = SELL_FORM_ID;
    card.innerHTML = '<input name="name">';
    const scroll = vi.fn();
    card.scrollIntoView = scroll;
    document.body.append(card);
    fireEvent.click(link);
    expect(document.activeElement).toBe(card.firstChild);
    expect(scroll).toHaveBeenCalled();
    card.remove();
  });

  it.each([
    ['not-yet', 'You can still create an account'],
    ['throttled', 'wait a minute'],
    ['failed', 'You can still create your account'],
  ] as const)('says so when the answer is %s', async (kind, text) => {
    renderCheck(answer(kind));
    type('2000');
    await press();
    expect(said()).toContain(text);
    expect(screen.queryByRole('link', { name: 'Create your account' })).toBeNull();
  });

  it('says "could not check" when the call itself fails', async () => {
    renderCheck(() => Promise.reject(new Error('offline')));
    type('2000');
    await press();
    expect(said()).toContain('We could not check this just now');
  });

  it('puts an empty field and an unknown postcode on the field, and focuses it', async () => {
    const check = vi.fn(answer('unknown'));
    renderCheck(check);
    await press();
    expect(check).not.toHaveBeenCalled();
    const first = screen.getByRole('alert');
    expect(first.textContent).toBe('Enter your postcode.');
    await press();
    // A new alert on each attempt, so it is read out again.
    expect(screen.getByRole('alert')).not.toBe(first);
    expect(document.activeElement).toBe(field());
    type('41');
    expect(field().getAttribute('aria-invalid')).toBeNull();
    await press();
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain("doesn't look like a postcode");
  });

  it('drops an answer that comes after the postcode changed', async () => {
    let settle: (value: SellerAreaAnswer) => void = () => undefined;
    renderCheck(() => new Promise((resolve) => (settle = resolve)));
    type('4119');
    await press();
    type('2000');
    await act(async () => {
      settle({ kind: 'open' });
      await Promise.resolve();
    });
    expect(said()).toBe('');
  });
});

describe('the answer behind it', () => {
  it('maps the API answer; anything else is failed, never "not yet"', () => {
    for (const kind of ['open', 'not-yet', 'unknown'] as const)
      expect(sellerAreaAnswer({ kind: 'ok', body: { answer: kind } })).toEqual({ kind });
    expect(sellerAreaAnswer({ kind: 'ok', body: { answer: 'closed' } })).toEqual({
      kind: 'failed',
    });
    expect(sellerAreaAnswer({ kind: 'ok', body: null as never })).toEqual({ kind: 'failed' });
    expect(sellerAreaAnswer({ kind: 'failed', status: 429 })).toEqual({ kind: 'throttled' });
    expect(sellerAreaAnswer({ kind: 'failed', status: 400 })).toEqual({ kind: 'failed' });
    expect(sellerAreaAnswer({ kind: 'failed', status: 400, code: 'validation.failed' })).toEqual({
      kind: 'unknown',
    });
    expect(sellerAreaAnswer({ kind: 'failed', status: 503 })).toEqual({ kind: 'failed' });
    expect(sellerAreaAnswer({ kind: 'failed' })).toEqual({ kind: 'failed' });
  });

  it('answers from the sample area without the API', async () => {
    expect(await sellerAreaFor('4119')).toEqual({ kind: 'open' });
    expect(await sellerAreaFor('2000')).toEqual({ kind: 'not-yet' });
    expect(await sellerAreaFor('41')).toEqual({ kind: 'unknown' });
    expect(await sellerAreaFor('41 19!')).toEqual({ kind: 'unknown' });
    expect(await sellerAreaFor(4119)).toEqual({ kind: 'failed' });
  });
});
