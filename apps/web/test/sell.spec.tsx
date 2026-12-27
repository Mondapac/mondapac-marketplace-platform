// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { signUpSeller } from '../src/sell/actions.ts';
import { SellFaq } from '../src/sell/sell-faq.tsx';
import { SellerSignUpCard } from '../src/sell/seller-sign-up-card.tsx';
import { checkSignUp, minutesOf } from '../src/sell/sign-up-rules.ts';
import { loadSellerSignUp } from '../src/storefront/source.ts';
import type { SellerSignUpAnswer } from '../src/storefront/types.ts';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const GOOD = {
  name: 'Maryam Rahimi',
  email: 'maryam@example.com',
};
const SIGN_IN = 'https://seller.example.test/sign-in';
const NEXT = 'https://seller.example.test/sign-up/code#sr1_abc';
const accepted = () => Promise.resolve<SellerSignUpAnswer>({ kind: 'accepted', next: NEXT });

function renderCard(
  submit: (input: typeof GOOD) => Promise<SellerSignUpAnswer> = accepted,
  leave: (next: string) => void = vi.fn(),
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <SellerSignUpCard signInUrl={SIGN_IN} submit={submit} leave={leave} />
    </NextIntlClientProvider>,
  );
}

function fill(values: Partial<typeof GOOD> = GOOD) {
  if (values.name !== undefined)
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: values.name } });
  if (values.email !== undefined)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: values.email } });
}

const SUBMIT = 'Create my seller account';
const create = () => fireEvent.click(screen.getByRole('button', { name: SUBMIT }));

describe('seller sign-up rules', () => {
  it('accepts a name and an email', () => {
    expect(checkSignUp(GOOD)).toEqual({});
    expect(checkSignUp({ ...GOOD, name: '  J. R. Smith ' })).toEqual({});
  });

  it('refuses empty fields', () => {
    expect(checkSignUp({ name: ' ', email: '' })).toEqual({
      name: 'required',
      email: 'required',
    });
  });

  it('refuses a name with a web address, a control or a bidi character (HF13)', () => {
    for (const name of [
      'Visit https://x.test',
      'www.shop',
      'shop.example.com',
      'myshop.com',
      'Ali‮Reza',
      'Ali\u0007',
      'Ali⁦',
    ])
      expect(checkSignUp({ ...GOOD, name }).name).toBe('name-characters');
    expect(checkSignUp({ ...GOOD, name: 'a'.repeat(101) }).name).toBe('name-length');
  });

  it('checks the email shape', () => {
    expect(checkSignUp({ ...GOOD, email: 'maryam@' }).email).toBe('email-format');
    expect(checkSignUp({ ...GOOD, email: `${'a'.repeat(250)}@b.co` }).email).toBe('email-format');
  });

  it('rounds a wait up to whole minutes, at least one', () => {
    expect(minutesOf(1)).toBe(1);
    expect(minutesOf(600)).toBe(10);
    expect(minutesOf(601)).toBe(11);
  });
});

describe('seller sign-up server actions', () => {
  it('checks the input again before any call; not connected to the API, a valid form fails', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await expect(signUpSeller(GOOD)).resolves.toEqual({ kind: 'failed' });
    await expect(signUpSeller({ ...GOOD, email: 'nope' })).resolves.toEqual({
      kind: 'invalid',
      fields: { email: 'email-format' },
    });
    await expect(signUpSeller({ name: 1, email: 'a@b.co' })).resolves.toEqual({
      kind: 'failed',
    });
    await expect(signUpSeller(null)).resolves.toEqual({ kind: 'failed' });
    // Nothing personal is logged: only the message and the reason.
    expect(log.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([
      { msg: 'storefront.seller-sign-up.off', reason: 'not-connected' },
    ]);
    log.mockRestore();
  });
});

describe('sell page copy', () => {
  it('uses neutral certificate wording and spells Mondapac (no halal claim)', () => {
    const copy = JSON.stringify(messages.sell);
    expect(copy.toLowerCase()).not.toContain('halal');
    expect(copy).not.toContain('MondaPac');
    expect(messages.sell.benefits['certificate-title']).toBe('Certificate labels, checked by us');
  });
});

describe('seller sign-up card', () => {
  it('has name and email only, and the sign-in link', () => {
    const { container } = renderCard();
    const inputs = [...container.querySelectorAll('input')].map((input) => input.name);
    expect(inputs).toEqual(['name', 'email']);
    // Sent before the script runs, nothing personal lands in the URL.
    expect(container.querySelector('form')?.method).toBe('post');
    expect(screen.getByText('We email you a 6-digit code to confirm it.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(SIGN_IN);
    expect(screen.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(
      screen.getByText('Seller and customer accounts are separate. Each has its own password.'),
    ).toBeTruthy();
  });

  it('asks no one to accept the Seller terms while that page is unpublished', () => {
    renderCard();
    expect(screen.queryByRole('link', { name: 'Seller terms' })).toBeNull();
  });

  it('says that the published Seller terms are agreed to later, not by creating an account', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SellerSignUpCard signInUrl={SIGN_IN} sellerTermsLive />
      </NextIntlClientProvider>,
    );
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Seller terms')).toBe('/sell/terms');
    expect(href('privacy policy')).toBe('/privacy');
    expect(document.body.textContent).not.toMatch(/creating an account you agree/i);
    expect(href('Seller guidelines')).toBe('/sell/guidelines');
  });

  it('marks each bad field and moves focus to the first one, without sending', () => {
    const submit = vi.fn(accepted);
    renderCard(submit);
    fill({ name: '', email: 'nope' });
    create();
    expect(submit).not.toHaveBeenCalled();
    const name = screen.getByLabelText('Your name');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(name);
    const help = document.getElementById(name.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe('Enter your name.');
    expect(screen.getByText('Enter an email address like name@example.com.')).toBeTruthy();
  });

  it('goes to the code page once, and never says whether the address is known', async () => {
    const submit = vi.fn(accepted);
    const leave = vi.fn();
    renderCard(submit, leave);
    fill();
    create();
    await waitFor(() => expect(leave).toHaveBeenCalledWith(NEXT));
    expect(submit).toHaveBeenCalledWith(GOOD);
    expect(document.body.textContent).not.toContain(GOOD.email);
    // While the browser leaves, a second press (button or Enter) starts no second sign-up.
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Sending your code…' });
    expect(button.disabled).toBe(true);
    fireEvent.submit(button.closest('form')!);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('works again when the browser comes back to the kept page', async () => {
    const leave = vi.fn();
    renderCard(accepted, leave);
    fill();
    create();
    await waitFor(() => expect(leave).toHaveBeenCalled());
    const back = new Event('pageshow');
    Object.defineProperty(back, 'persisted', { value: true });
    // `leave` is called inside the transition, and on a slow machine React may still be rendering its
    // end here. An `act` that is not awaited can then drop the update of this event; awaited, it does not.
    await act(async () => {
      window.dispatchEvent(back);
      await Promise.resolve();
    });
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: SUBMIT });
    expect(button.disabled).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe(GOOD.email);
  });

  it('shows the field errors the server returns', async () => {
    renderCard(() => Promise.resolve({ kind: 'invalid', fields: { email: 'email-format' } }));
    fill();
    create();
    expect(await screen.findByText('Enter an email address like name@example.com.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Email')));
  });

  it('when throttled, says how long to wait and keeps the button off until then', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderCard(() => Promise.resolve({ kind: 'throttled', retryAfterSeconds: 540 }));
    fill();
    create();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Too many attempts. Please wait 9 minutes and try again.');
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: SUBMIT });
    expect(button.disabled).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(9 * 60 * 1000));
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says sign-up is closed when it closed while the form was open', async () => {
    renderCard(() => Promise.resolve({ kind: 'closed' }));
    fill();
    create();
    const title = await screen.findByRole('heading', {
      name: "We're not taking new sellers right now",
    });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.queryByRole('button', { name: SUBMIT })).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(SIGN_IN);
  });

  it('on a server error says nothing was saved and keeps what was typed', async () => {
    renderCard(() => Promise.reject(new Error('down')));
    fill();
    create();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'We could not start your account just now. Nothing was saved. Please try again.',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe(GOOD.email);
  });
});

describe('seller sign-in redirect', () => {
  it('sends the footer link to the seller panel sign-in from the Market setup', async () => {
    const { GET } = await import('../app/(shop)/sell/sign-in/route.ts');
    const answer = await GET();
    expect(answer.status).toBe(307);
    expect(answer.headers.get('location')).toBe((await loadSellerSignUp()).sellerSignInUrl);
  });
});

describe('sell page questions', () => {
  it('keeps one question open at a time', () => {
    const { container } = render(
      <SellFaq
        items={[
          { question: 'One?', answer: 'A' },
          { question: 'Two?', answer: 'B' },
        ]}
      />,
    );
    const [first, second] = [...container.querySelectorAll('details')];
    expect(first?.getAttribute('name')).toBe('sgfaq');
    first!.open = true;
    fireEvent(first!, new Event('toggle'));
    second!.open = true;
    fireEvent(second!, new Event('toggle'));
    expect(first!.open).toBe(false);
    expect(second!.open).toBe(true);
  });
});
