// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { LoginModal } from '../src/account/login-modal.tsx';
import { keepPendingCode } from '../src/account/pending-code.ts';
import { useCartTotal } from '../src/cart/cart-pricing.ts';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { CheckoutPage } from '../src/checkout/checkout-page.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';

// Checkout on real data (live mode): the guest logs in for real, a new address is saved to the
// address book before delivery is priced, and Pay goes to the API through the relay. The sample
// Pay (the server action) is never called.

// New for each test: a page of an earlier test whose Pay is answered late keeps its own.
let push = vi.fn();
const { payOrder, deliveryAreaFor, replace } = vi.hoisted(() => ({
  replace: vi.fn(),
  payOrder: vi.fn(),
  deliveryAreaFor: vi.fn(),
}));
vi.mock('../src/checkout/actions.ts', () => ({
  payOrder,
  deliveryAreaFor,
  deliveryOptionsFor: () => Promise.resolve({ kind: 'failed' }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/checkout',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push, replace }),
}));

const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const LINE = '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b';
const ADDRESS = 'e02fd0e4-00fd-490a-9a3c-3f3d6c1b2a10';
const NEW_ADDRESS = 'a8098c1a-f86e-41a6-8c4b-2c4b3d5e6f70';
const ORDER = '16fd2706-8baf-433b-82eb-8c7fada847da';
const QUOTE = '11111111-1111-4111-8111-111111111111';

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const cart = liveCartOf(
  {
    groups: [
      {
        sellerId: SELLER,
        sellerName: 'Halal Corner',
        subtotal: aud('2500'),
        minimumOrder: { state: 'none', minimum: null },
        lines: [
          {
            lineId: LINE,
            offerId: OFFER,
            variantId: VARIANT,
            quantity: 2,
            state: 'buyable',
            reason: null,
            unitPrice: aud('1250'),
            previousPrice: null,
            availability: { status: 'in-stock', onlyLeft: null },
            display: {
              productId: null,
              productName: 'Lamb mince',
              variantLabel: null,
              imageId: null,
            },
          },
        ],
      },
    ],
    lineCount: 1,
  },
  null,
);
const address = (id: string, isDefault: boolean) => ({
  id,
  recipientFirstName: 'Jo',
  recipientLastName: 'Rahman',
  phone: '0400000000',
  line1: '12 Example Street',
  suburb: 'Kedron',
  region: 'QLD',
  postcode: '4031',
  isDefault,
});
const quotes = {
  sellers: [
    {
      sellerId: SELLER,
      zone: 'Australia/Brisbane',
      sameDayCutoff: '12:00',
      scheduledDaysAhead: 7,
      scheduledWindowMinutes: 120,
      pickupPostcode: null,
      collectFrom: null,
      methods: [
        {
          method: 'instant',
          available: true,
          reason: null,
          price: {
            state: 'quoted',
            quoteId: QUOTE,
            total: aud('990'),
            tax: aud('90'),
            etaMinutes: 40,
            validUntil: '2099-01-01T00:00:00Z',
          },
        },
      ],
    },
  ],
};

type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
let answers: Record<string, Answer>;
let calls: { method: string; path: string; body: unknown }[];

beforeEach(() => {
  window.sessionStorage.clear();
  calls = [];
  push = vi.fn();
  payOrder.mockReset();
  deliveryAreaFor.mockReset();
  deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
  forgetCsrfToken();
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { email: 'jo@example.com', displayName: 'Jo Rahman', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [address(ADDRESS, true)] } },
    'GET cart/saved': { status: 200, body: { items: [] } },
    'POST orders/delivery-quotes': { status: 200, body: quotes },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const path = url.replace(/^\/api\//, '');
      calls.push({
        method,
        path,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const { status, body, headers } = answers[`${method} ${path}`] ?? { status: 404, body: {} };
      return Promise.resolve(
        new Response(JSON.stringify(body ?? {}), {
          status,
          headers: { 'content-type': 'application/json', ...headers },
        }),
      );
    }),
  );
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const source = { ...SAMPLE_CHECKOUT, areaCheck: 'api' as const };

function OpenLogin() {
  const { setLoginOpen } = useStore();
  return (
    <button type="button" onClick={() => setLoginOpen(true)}>
      Open log in
    </button>
  );
}

/** Another tab's or dialog's log-in, as the store sees it. */
function SignInAs({ email }: { readonly email: string }) {
  const { setCustomer } = useStore();
  return (
    <button
      type="button"
      onClick={() => setCustomer({ firstName: 'Jo', fullName: 'Jo Rahman', email, addresses: [] })}
    >
      as {email}
    </button>
  );
}

function renderLive(...beside: readonly ReactNode[]) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={cart}>
        <main>
          <CheckoutPage source={source} />
        </main>
        {...beside}
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const payButtons = () => screen.getAllByRole('button', { name: /^Pay A\$/ });
const posted = (path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

describe('live checkout', () => {
  it('goes back to the cart only once it knows that the cart is empty', async () => {
    replace.mockClear();
    let answer!: (cart: Response) => void;
    const others = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) =>
      url === '/api/cart' ? new Promise((resolve) => (answer = resolve)) : others(url, init),
    );
    // The server could not read the cart, so the browser asks.
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={null}>
          <CheckoutPage source={source} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(answer).toBeDefined());
    expect(screen.getByRole('heading', { level: 1, name: 'Checkout' })).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    answer(new Response(JSON.stringify({ groups: [] }), { status: 200 }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/cart'));
  });

  describe('the Account step of a guest', () => {
    const START = 'identity/customer/email-code';
    const step = async () => {
      const heading = await screen.findByRole('heading', { level: 2, name: 'Account' });
      return within(heading.closest('section')!);
    };
    const sendCode = async (email = 'jo@example.com') => {
      const account = await step();
      fireEvent.change(await account.findByLabelText('Email'), { target: { value: email } });
      fireEvent.click(account.getByRole('button', { name: 'Continue' }));
      return account.findByRole('group', { name: '6-digit code' });
    };
    const typeCode = (group: HTMLElement) =>
      fireEvent.change(within(group).getAllByRole('textbox')[0]!, { target: { value: '482913' } });
    /** From now on the API knows the session of the buyer who just logged in. */
    const signedIn = () => {
      answers['GET identity/customer/session'] = {
        status: 200,
        body: { email: 'jo@example.com', displayName: null, csrfToken: 'csrf-1' },
      };
    };
    const pending = () => window.sessionStorage.getItem('mp.email-code');

    beforeEach(() => {
      answers['GET identity/customer/session'] = {
        status: 401,
        body: { code: 'access.unauthenticated' },
      };
      answers[`POST ${START}`] = {
        status: 202,
        body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
      };
    });

    it('asks for the email in the page: no dialog, no sample form, the title stays Account', async () => {
      renderLive();
      const account = await step();
      expect(await account.findByLabelText('Email')).toBeTruthy();
      expect(account.queryByLabelText('Password')).toBeNull();
      expect(account.queryByRole('heading', { level: 3 })).toBeNull();
      const terms = account.getByRole('link', { name: /^Terms of use ?\(opens in a new tab\)$/ });
      expect(terms.getAttribute('target')).toBe('_blank');
    });

    it('shows no form until the session is read, or five seconds have passed', () => {
      vi.useFakeTimers();
      vi.stubGlobal(
        'fetch',
        vi.fn(() => new Promise(() => undefined)),
      );
      renderLive();
      expect(screen.getByRole('heading', { level: 2, name: 'Account' })).toBeTruthy();
      expect(screen.queryByLabelText('Email')).toBeNull();
      act(() => void vi.advanceTimersByTime(5000));
      expect(screen.getByLabelText('Email')).toBeTruthy();
      vi.useRealTimers();
    });

    it('a code logs an existing buyer in and moves on to the delivery address', async () => {
      renderLive();
      const group = await sendCode();
      expect(posted(START)[0]!.body).toEqual({ email: 'jo@example.com', source: 'checkout' });
      expect(screen.getByRole('heading', { level: 3, name: 'Enter your code' })).toBeTruthy();
      expect(document.activeElement).toBe(within(group).getAllByRole('textbox')[0]);
      answers[`POST ${START}/verify`] = {
        status: 200,
        body: { code: 'signed-in', csrfToken: 'csrf-1' },
      };
      signedIn();
      typeCode(group);
      const address = await screen.findByRole('heading', { level: 2, name: 'Delivery address' });
      await waitFor(() => expect(document.activeElement).toBe(address));
      expect(screen.queryByRole('heading', { level: 2, name: 'Account' })).toBeNull();
      expect(push).not.toHaveBeenCalled();
      expect(pending()).toBeNull();
    });

    it('a new buyer gets Welcome in the page; the ticked consent is sent although the step is gone', async () => {
      renderLive();
      const group = await sendCode('new@example.com');
      answers[`POST ${START}/verify`] = {
        status: 200,
        body: { code: 'welcome-required', email: 'new@example.com', windowSeconds: 1800 },
      };
      typeCode(group);
      await screen.findByRole('heading', { level: 3, name: 'Welcome to Mondapac' });
      const consent = screen.getByRole<HTMLInputElement>('checkbox', { name: /^Email me offers/ });
      expect(consent.checked).toBe(false);
      fireEvent.click(consent);
      answers[`POST ${START}/sign-up`] = {
        status: 200,
        body: { code: 'signed-in', created: true, csrfToken: 'csrf-1' },
      };
      answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [] } };
      signedIn();
      fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await screen.findByRole('button', { name: 'Add delivery address' })).toBeTruthy();
      await waitFor(() =>
        expect(
          calls.filter((c) => c.path === 'customers/me/email-preferences').map((c) => c.body),
        ).toEqual([{ marketing: true, source: 'sign-up' }]),
      );
    });

    it('goes on with a code this tab already waits for, without sending another', async () => {
      keepPendingCode('jo@example.com', { expiresInSeconds: 300, resendAfterSeconds: 45 });
      renderLive();
      expect(await screen.findByRole('group', { name: '6-digit code' })).toBeTruthy();
      expect(screen.getByText(/^If we can email jo@example.com/)).toBeTruthy();
      expect(screen.getByRole('button', { name: /^Send a new code in 4\d s$/ })).toBeTruthy();
      expect(posted(START)).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
      expect((await (await step()).findByLabelText<HTMLInputElement>('Email')).value).toBe(
        'jo@example.com',
      );
      expect(pending()).toBeNull();
    });

    it.each([
      ['code.expired', 400],
      ['code.attempts-exhausted', 400],
      ['code.locked', 429],
    ])(
      'forgets a request that ended (%s), so a reload starts from the email',
      async (code, status) => {
        renderLive();
        const group = await sendCode();
        expect(pending()).not.toBeNull();
        answers[`POST ${START}/verify`] = { status, body: { code, details: {} } };
        typeCode(group);
        await screen.findByRole('alert');
        expect(pending()).toBeNull();
      },
    );

    it('a wrong code keeps the request', async () => {
      renderLive();
      const group = await sendCode();
      answers[`POST ${START}/verify`] = {
        status: 400,
        body: { code: 'code.invalid', details: { attemptsLeft: 4 } },
      };
      typeCode(group);
      await screen.findByText(/You have 4 tries left/);
      expect(document.activeElement).toBe(within(group).getAllByRole('textbox')[0]);
      expect(pending()).not.toBeNull();
    });

    it('takes over a code asked for in the log-in dialog once the dialog closes', async () => {
      renderLive(<LoginModal customer={SAMPLE_CHECKOUT.customer} />, <OpenLogin />);
      await sendCode('first@example.com');
      fireEvent.click(screen.getByRole('button', { name: 'Open log in' }));
      const dialog = within(await loginDialog());
      fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'second@example.com' } });
      fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
      await dialog.findByRole('group', { name: '6-digit code' });
      fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
      const account = await step();
      expect(await account.findByText(/^If we can email second@example.com/)).toBeTruthy();
      expect(account.queryByText(/first@example.com/)).toBeNull();
    });

    const welcome = async () => {
      const group = await sendCode();
      answers[`POST ${START}/verify`] = {
        status: 200,
        body: { code: 'welcome-required', email: 'jo@example.com', windowSeconds: 1800 },
      };
      typeCode(group);
      return screen.findByLabelText<HTMLInputElement>(/^First name/);
    };
    const openDialog = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open log in' }));
      return within(await loginDialog());
    };

    it('a dialog that is only opened and closed leaves Welcome as it was', async () => {
      renderLive(<LoginModal customer={SAMPLE_CHECKOUT.customer} />, <OpenLogin />);
      fireEvent.change(await welcome(), { target: { value: 'Jo' } });
      const dialog = await openDialog();
      fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.getByRole('dialog').hasAttribute('inert')).toBe(true));
      expect(screen.getByLabelText<HTMLInputElement>(/^First name/).value).toBe('Jo');
    });

    it('leaves Welcome when the dialog asked for a code for another address and gave it up', async () => {
      renderLive(<LoginModal customer={SAMPLE_CHECKOUT.customer} />, <OpenLogin />);
      await welcome();
      const dialog = await openDialog();
      fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'second@example.com' } });
      fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
      fireEvent.click(await dialog.findByRole('button', { name: 'Change email' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
      const account = await step();
      expect(await account.findByLabelText('Email')).toBeTruthy();
      expect(screen.queryByLabelText(/^First name/)).toBeNull();
    });

    it('takes over a code whose answer came after the dialog closed', async () => {
      renderLive(<LoginModal customer={SAMPLE_CHECKOUT.customer} />, <OpenLogin />);
      const account = await step();
      await account.findByLabelText('Email');
      const dialog = await openDialog();
      fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'second@example.com' } });
      fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
      fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
      expect(await account.findByText(/^If we can email second@example.com/)).toBeTruthy();
    });

    it('an accepted code is not waited for again: a reload on Welcome starts from the email', async () => {
      const { unmount } = renderLive();
      await welcome();
      expect(pending()).toBeNull();
      unmount();
      renderLive();
      expect(await (await step()).findByLabelText('Email')).toBeTruthy();
    });

    it('a refused email puts the keyboard back in its field, which reads out the reason', async () => {
      renderLive();
      const account = await step();
      const email = await account.findByLabelText('Email');
      fireEvent.submit(email.closest('form')!);
      const reason = await account.findByText(messages.account.auth.code.problem['email-invalid']);
      expect(document.activeElement).toBe(email);
      expect(email.getAttribute('aria-describedby')).toContain(reason.id);
    });
  });

  it('a page that opens signed in (back from Google) forgets the code it waited for', async () => {
    keepPendingCode('jo@example.com', { expiresInSeconds: 300, resendAfterSeconds: 45 });
    renderLive();
    await screen.findByRole('heading', { level: 2, name: 'Delivery address' });
    await waitFor(() => expect(window.sessionStorage.getItem('mp.email-code')).toBeNull());
  });

  /** The address modal of an empty address book, typed by hand with this postcode. */
  async function newAddress(postcode: string, ...beside: readonly ReactNode[]) {
    answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [] } };
    renderLive(...beside);
    fireEvent.click(await screen.findByRole('button', { name: 'Add delivery address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter address manually' }));
    for (const [label, value] of [
      // The name is the account's (Jo Rahman).
      [/^Mobile/, '0400000000'],
      ['Street address', '12 Example Street'],
      ['Unit (optional)', '3'],
      ['Suburb', 'Kedron'],
      ['Postcode', postcode],
    ] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    return screen.getByRole('button', { name: 'Save and deliver here' });
  }

  it('saves a new address to the address book before pricing delivery to it', async () => {
    answers['POST customers/me/addresses'] = { status: 201, body: address(NEW_ADDRESS, true) };
    const save = await newAddress('4031');
    // No quote for an address the API does not hold.
    expect(posted('orders/delivery-quotes')).toHaveLength(0);
    answers['GET customers/me/addresses'] = {
      status: 200,
      body: { addresses: [address(NEW_ADDRESS, true)] },
    };
    fireEvent.click(save);
    await waitFor(() => expect(posted('orders/delivery-quotes')).toHaveLength(1));
    expect(posted('customers/me/addresses')[0]!.body).toMatchObject({
      recipientFirstName: 'Jo',
      recipientLastName: 'Rahman',
      line1: '3/12 Example Street',
      suburb: 'Kedron',
      region: 'QLD',
      postcode: '4031',
    });
    expect(posted('orders/delivery-quotes')[0]!.body).toEqual({ addressId: NEW_ADDRESS });
    // The modal is gone and the new address's card takes the focus.
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change' })),
    );
  });

  it('says it could not check a postcode, never that we do not deliver there', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'failed' });
    const save = await newAddress('4300');
    expect(
      (await screen.findAllByText(/^We could not check this postcode just now/)).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/We do not deliver to/)).toBeNull();
    // Save asks once more, and saves nothing while nobody can say.
    const asked = deliveryAreaFor.mock.calls.length;
    fireEvent.click(save);
    await waitFor(() => expect(deliveryAreaFor.mock.calls.length).toBe(asked + 1));
    await screen.findByRole('button', { name: 'Save and deliver here' });
    expect(posted('customers/me/addresses')).toHaveLength(0);
  });

  it('asks for the state when the API does not say it, and shows the refusal of an empty one', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: null });
    answers['POST customers/me/addresses'] = {
      status: 400,
      body: {
        code: 'validation.failed',
        details: { fields: [{ path: 'region', code: 'required' }] },
      },
    };
    const save = await newAddress('4205');
    fireEvent.click(save);
    expect((await screen.findAllByText('Enter the state.')).length).toBeGreaterThan(0);
    expect(posted('customers/me/addresses')[0]!.body).not.toHaveProperty('region');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('State')));
    answers['POST customers/me/addresses'] = { status: 201, body: address(NEW_ADDRESS, true) };
    fireEvent.change(screen.getByLabelText('State'), { target: { value: 'QLD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and deliver here' }));
    await waitFor(() => expect(posted('customers/me/addresses')).toHaveLength(2));
    expect(posted('customers/me/addresses')[1]!.body).toMatchObject({ region: 'QLD' });
  });

  it('says when the address book is full, and keeps what was typed', async () => {
    answers['POST customers/me/addresses'] = {
      status: 422,
      body: { code: 'customers.address-limit-reached', details: { limit: 10 } },
    };
    fireEvent.click(await newAddress('4031'));
    expect(await screen.findByText(/^You have reached the most addresses/)).toBeTruthy();
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '12 Example Street');
  });

  it('goes to the log-in step when the session has ended meanwhile', async () => {
    answers['POST customers/me/addresses'] = { status: 401, body: { code: 'auth.required' } };
    fireEvent.click(await newAddress('4031'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.getElementById('checkout-address')).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('keeps what was typed for the same account after a log-in again, never for another', async () => {
    answers['POST customers/me/addresses'] = { status: 401, body: { code: 'auth.required' } };
    const signIn = (email: string) => <SignInAs key={email} email={email} />;
    fireEvent.click(await newAddress('4031', signIn('jo@example.com'), signIn('sam@example.com')));
    await waitFor(() => expect(document.getElementById('checkout-address')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'as jo@example.com' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add delivery address' }));
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '12 Example Street');
    expect(screen.getByLabelText(/^Mobile/)).toHaveProperty('value', '0400000000');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'as sam@example.com' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add delivery address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter address manually' }));
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '');
    expect(screen.getByLabelText(/^Mobile/)).toHaveProperty('value', '');
  });

  it('says that the save failed, and keeps what was typed', async () => {
    answers['POST customers/me/addresses'] = { status: 500, body: {} };
    fireEvent.click(await newAddress('4031'));
    expect(await screen.findByText(messages.checkout['use-address-failed'])).toBeTruthy();
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '12 Example Street');
    expect(screen.getByRole('button', { name: 'Save and deliver here' })).toBeTruthy();
  });

  /** A refusal of these body fields. */
  const refuses = (...paths: string[]): Answer => ({
    status: 400,
    body: {
      code: 'validation.failed',
      details: { fields: paths.map((path) => ({ path, code: 'invalid' })) },
    },
  });

  it('shows a refused mobile beside its field', async () => {
    answers['POST customers/me/addresses'] = refuses('phone');
    fireEvent.click(await newAddress('4031'));
    expect(await screen.findByText(messages.checkout['field-refused'])).toBeTruthy();
    const mobile = screen.getByLabelText(/^Mobile/);
    expect(mobile.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(mobile);
  });

  it('keeps a refused state field while it is corrected, and saves what was typed', async () => {
    answers['POST customers/me/addresses'] = refuses('region');
    fireEvent.click(await newAddress('4031'));
    await waitFor(() =>
      expect(screen.getByLabelText('State').getAttribute('aria-invalid')).toBe('true'),
    );
    for (const value of ['N', 'NS', 'NSW']) {
      fireEvent.change(screen.getByLabelText('State'), { target: { value } });
      expect(screen.getByLabelText('State')).toHaveProperty('value', value);
    }
    answers['POST customers/me/addresses'] = { status: 201, body: address(NEW_ADDRESS, true) };
    fireEvent.click(screen.getByRole('button', { name: 'Save and deliver here' }));
    await waitFor(() => expect(posted('customers/me/addresses')).toHaveLength(2));
    expect(posted('customers/me/addresses')[1]!.body).toMatchObject({ region: 'NSW' });
  });

  /** A found address, ready to save. */
  async function foundAddress() {
    answers['GET customers/me/addresses'] = { status: 200, body: { addresses: [] } };
    renderLive();
    fireEvent.click(await screen.findByRole('button', { name: 'Add delivery address' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
      target: { value: '12 example' },
    });
    fireEvent.click((await screen.findAllByRole('option'))[0]!);
    fireEvent.change(screen.getByLabelText(/^Mobile/), { target: { value: '0400000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and deliver here' }));
  }

  it('lets the buyer finish the street the API refused of a found address', async () => {
    answers['POST customers/me/addresses'] = refuses('line1');
    await foundAddress();
    await screen.findByLabelText('Street address');
    for (const value of ['12 Example Stree', '14 Example Street']) {
      fireEvent.change(screen.getByLabelText('Street address'), { target: { value } });
      expect(screen.getByLabelText('Street address')).toHaveProperty('value', value);
    }
  });

  it('opens the typed form, filled in, when the suburb of a found address is refused', async () => {
    answers['POST customers/me/addresses'] = refuses('suburb');
    await foundAddress();
    const suburb = await screen.findByLabelText('Suburb');
    expect(suburb.getAttribute('aria-invalid')).toBe('true');
    expect(suburb).toHaveProperty('value', 'Kedron');
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '12 Example Street');
    await waitFor(() => expect(document.activeElement).toBe(suburb));
  });

  it('saves once on a second press, and does not close before the answer', async () => {
    let answer!: (response: Response) => void;
    const save = await newAddress('4031');
    const others = vi.mocked(fetch).getMockImplementation()!;
    const sent = vi.fn();
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (init?.method !== 'POST' || url !== '/api/customers/me/addresses')
        return others(url, init);
      sent();
      return new Promise((resolve) => (answer = resolve));
    });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(sent).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Saving…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    for (const close of screen.getAllByRole('button', { name: messages.checkout['dialog-close'] }))
      fireEvent.click(close);
    expect(screen.getByRole('dialog')).toBeTruthy();
    answer(new Response(JSON.stringify(address(NEW_ADDRESS, true)), { status: 201 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toHaveBeenCalledTimes(1);
  });

  /** The options each Payment Element was created with. */
  const created: Record<string, unknown>[] = [];

  /** Stripe.js as the Card tile uses it; `next` is what the bank check answers. */
  function stubStripe(next: Record<string, unknown>) {
    created.length = 0;
    const handled = vi.fn((options: { clientSecret: string }) =>
      Promise.resolve(options.clientSecret ? next : {}),
    );
    vi.stubGlobal('Stripe', () => ({
      elements: () => ({
        create: (_type: string, options: Record<string, unknown>) => {
          created.push(options);
          return {
            mount: vi.fn(),
            destroy: vi.fn(),
            focus: vi.fn(),
            on: (event: string, handler: () => void) => {
              if (event === 'ready') setTimeout(handler, 0);
            },
          };
        },
        update: vi.fn(),
        submit: () => Promise.resolve({}),
      }),
      createConfirmationToken: () => Promise.resolve({ confirmationToken: { id: 'ctoken_live1' } }),
      handleNextAction: handled,
    }));
    return handled;
  }

  function renderCard(country?: string, beside: ReactNode = null) {
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={cart}>
          <main>
            <CheckoutPage
              source={{
                ...source,
                card: {
                  kind: 'stripe',
                  publishableKey: 'pk_test_51Live',
                  paymentMethodConfiguration: 'pmc_1LiveCardsOnly1',
                  ...(country === undefined ? {} : { country }),
                },
              }}
            />
          </main>
          <LoginModal customer={SAMPLE_CHECKOUT.customer} />
          {beside}
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  }

  /**
   * The log-in dialog once it is open. Closed, it stays in the page, inert and without a title, so
   * the role alone finds it before it opens; its name comes with the open one.
   */
  const loginDialog = () => screen.findByRole('dialog', { name: 'Log in or create account' });

  async function readyToPay() {
    await screen.findByText('12 Example Street, Kedron QLD 4031', { exact: false });
    for (const radio of await screen.findAllByRole('radio', { name: /^Instant/ }))
      fireEvent.click(radio);
    await waitFor(() =>
      expect(screen.queryByText('Loading the secure payment fields...')).toBeNull(),
    );
    fireEvent.change(screen.getByLabelText('Name on card'), { target: { value: 'Jo Rahman' } });
    await waitFor(() =>
      expect(payButtons().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
    );
  }

  it('pays by card after the bank check, once however often Pay is pressed', async () => {
    const handled = stubStripe({ paymentIntent: { status: 'requires_capture' } });
    answers['POST orders/pay'] = {
      status: 200,
      body: { orderId: ORDER, status: 'requires-action', clientSecret: 'pi_1_secret_2' },
    };
    answers[`GET orders/${ORDER}`] = {
      status: 200,
      body: { orderId: ORDER, reference: 'MP-7K3D-9QXA', sellerOrders: [] },
    };
    renderCard();
    await readyToPay();
    const pay = payButtons()[0]!;
    fireEvent.click(pay);
    fireEvent.click(pay);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
    expect(posted('orders/pay')).toHaveLength(1);
    expect(posted('orders/pay')[0]!.body).toMatchObject({
      addressId: ADDRESS,
      confirmationToken: 'ctoken_live1',
      expectedTotal: { amount: '3490', currency: 'AUD' },
    });
    expect(handled).toHaveBeenCalledWith({ clientSecret: 'pi_1_secret_2' });
  });

  it("starts the card fields on the Market's country, not where Stripe guesses (BUG-F11)", async () => {
    stubStripe({});
    renderCard('AU');
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({
      defaultValues: { billingDetails: { address: { country: 'AU' } } },
    });
  });

  it('leaves the country to Stripe when the Market gives none', async () => {
    stubStripe({});
    renderCard();
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).not.toHaveProperty('defaultValues');
  });

  it('is not paid when the bank check fails', async () => {
    stubStripe({ paymentIntent: { status: 'requires_payment_method' } });
    answers['POST orders/pay'] = {
      status: 200,
      body: { orderId: ORDER, status: 'requires-action', clientSecret: 'pi_1_secret_2' },
    };
    renderCard();
    await readyToPay();
    fireEvent.click(payButtons()[0]!);
    expect(await screen.findByText('Your card was declined.')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it('names the paid order when the cart repeats one, and never says this attempt was paid', async () => {
    stubStripe({});
    answers['POST orders/pay'] = {
      status: 409,
      body: { statusCode: 409, code: 'ordering.already-ordered', details: { orderId: ORDER } },
    };
    answers[`GET orders/${ORDER}`] = {
      status: 200,
      body: { orderId: ORDER, reference: 'MP-7K3D-9QXA', sellerOrders: [] },
    };
    renderCard();
    await readyToPay();
    fireEvent.click(payButtons()[0]!);

    expect(await screen.findByText('These items are already ordered.')).toBeTruthy();
    const order = screen.getByRole('link', { name: 'View order MP-7K3D-9QXA' });
    expect(order.getAttribute('href')).toBe(`/account/orders/${ORDER}`);
    expect(screen.getByRole('link', { name: 'Review cart' }).getAttribute('href')).toBe('/cart');
    expect(push).not.toHaveBeenCalled();
    expect(posted('orders/pay')).toHaveLength(1);
  });

  it('never says nothing was charged when the Pay answer was lost, and holds Pay (BUG-041)', async () => {
    stubStripe({});
    answers['POST orders/pay'] = { status: 504, body: { code: 'payment.outcome-unknown' } };
    renderCard();
    await readyToPay();
    fireEvent.click(payButtons()[0]!);

    expect(await screen.findByText('We are still confirming your payment.')).toBeTruthy();
    expect(screen.queryByText(/Nothing was charged/)).toBeNull();
    expect(screen.getByRole('link', { name: 'View your orders' }).getAttribute('href')).toBe(
      '/account/orders',
    );
    expect(payButtons().every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(
      screen.getAllByText(
        'Your last payment is still being confirmed. Wait a moment before you pay again.',
      ).length,
    ).toBeGreaterThan(0);
    // A press while held sends nothing.
    fireEvent.click(payButtons()[0]!);
    expect(posted('orders/pay')).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();
  });

  it("holds Pay for the API's wait when a second Pay is refused, then lets the buyer pay", async () => {
    stubStripe({});
    answers['POST orders/pay'] = {
      status: 409,
      body: { statusCode: 409, code: 'ordering.payment-in-progress' },
      headers: { 'retry-after': '1' },
    };
    renderCard();
    await readyToPay();
    fireEvent.click(payButtons()[0]!);

    expect(await screen.findByText('We are still confirming your payment.')).toBeTruthy();
    expect(payButtons().every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    await waitFor(
      () =>
        expect(payButtons().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
      { timeout: 3000 },
    );
    answers['POST orders/pay'] = {
      status: 200,
      body: { orderId: ORDER, status: 'authorised', clientSecret: null },
    };
    fireEvent.click(payButtons()[0]!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
    expect(posted('orders/pay')).toHaveLength(2);
  });

  const summaryOf = (total: string, discount: string) => ({
    status: 200,
    body: {
      items: aud('2500'),
      itemDiscount: aud(discount),
      delivery: aud('990'),
      deliveryDiscount: aud('0'),
      tax: aud('317'),
      total: aud(total),
      lines: [{ offerId: OFFER, variantId: VARIANT, discount: aud(discount) }],
    },
  });

  describe('store credit', () => {
    const CONFIRM = 'POST identity/customer/credit-confirmation';
    const withCredit = (over: Record<string, unknown> = {}) => {
      const answer = summaryOf('3490', '0');
      return {
        status: 200,
        body: {
          ...answer.body,
          credit: {
            available: aud('1000'),
            usable: aud('1000'),
            cardAmount: aud('2490'),
            held: aud('0'),
            confirmation: 'not-needed',
            lockedUntil: null,
            ...over,
          },
        },
      };
    };
    const whole = { available: aud('9000'), usable: aud('3490'), cardAmount: aud('0') };
    const authorised = {
      status: 200,
      body: { orderId: ORDER, status: 'authorised', clientSecret: null },
    };
    const creditSwitch = () =>
      screen.findByRole('switch', { name: 'Use store credit for this order' });
    const creditPay = () => screen.getAllByRole('button', { name: 'Pay with store credit' });
    const typeCode = (code: string) =>
      fireEvent.paste(screen.getByLabelText('Digit 1 of 6'), {
        clipboardData: { getData: () => code },
      });

    it('shows nothing about store credit while the server names none', async () => {
      stubStripe({});
      answers['POST orders/summary'] = summaryOf('3490', '0');
      renderCard();
      await readyToPay();
      expect(screen.queryByRole('switch', { name: 'Use store credit for this order' })).toBeNull();
      expect(document.body.textContent).not.toMatch(/store credit/i);
    });

    it('pays a part with credit when the buyer switches it on, and the rest by card', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit();
      answers['POST orders/pay'] = authorised;
      renderCard();
      await readyToPay();
      expect(payButtons()[0]!.textContent).toContain('A$34.90');
      const toggle = await creditSwitch();
      expect((toggle as HTMLInputElement).checked).toBe(false);
      fireEvent.click(toggle);
      expect(payButtons().every((b) => b.textContent.includes('A$24.90'))).toBe(true);
      expect(screen.getByText('A$10.00 from your credit and A$24.90 by card.')).toBeTruthy();
      expect(screen.getAllByText('By card').length).toBeGreaterThan(0);
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      expect(posted('orders/pay')[0]!.body).toMatchObject({
        confirmationToken: 'ctoken_live1',
        expectedTotal: aud('3490'),
        useCredit: true,
        expectedCredit: aud('1000'),
      });
    });

    it('sends no credit while the switch is off', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit();
      answers['POST orders/pay'] = authorised;
      renderCard();
      await readyToPay();
      await creditSwitch();
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(posted('orders/pay')).toHaveLength(1));
      expect(posted('orders/pay')[0]!.body).not.toHaveProperty('useCredit');
      expect(posted('orders/pay')[0]!.body).not.toHaveProperty('expectedCredit');
    });

    it('asks for no card when the credit pays the whole order', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit(whole);
      answers['POST orders/pay'] = authorised;
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      expect(screen.queryByLabelText('Name on card')).toBeNull();
      // No line for a card that pays nothing.
      expect(screen.queryByText('By card')).toBeNull();
      fireEvent.click(creditPay()[0]!);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      const body = posted('orders/pay')[0]!.body;
      expect(body).not.toHaveProperty('confirmationToken');
      expect(body).toMatchObject({ useCredit: true, expectedCredit: aud('3490') });
    });

    it('confirms with the emailed code first, then pays the same amounts', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit({ ...whole, confirmation: 'needed' });
      answers['POST orders/pay'] = authorised;
      answers[CONFIRM] = {
        status: 202,
        body: { code: 'credit-confirmation.sent', expiresInSeconds: 600, resendAfterSeconds: 60 },
      };
      answers[`${CONFIRM}/verify`] = {
        status: 400,
        body: { code: 'code.invalid', details: { attemptsLeft: 4 } },
      };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      fireEvent.click(creditPay()[0]!);
      await screen.findByText(/we sent a 6-digit code to jo@example.com/);
      // Pay again while the code is asked for sends neither a mail nor an order.
      fireEvent.click(creditPay()[0]!);
      expect(posted('identity/customer/credit-confirmation')).toHaveLength(1);
      expect(posted('orders/pay')).toHaveLength(0);
      expect(document.activeElement).toBe(screen.getByLabelText('Digit 1 of 6'));

      typeCode('111111');
      // The last digit pays nothing by itself.
      expect(posted('identity/customer/credit-confirmation/verify')).toHaveLength(0);
      const confirm = screen.getByRole('button', { name: 'Confirm and pay with store credit' });
      fireEvent.click(confirm);
      await screen.findByText('That code is not right. You have 4 tries left.');
      expect(posted('orders/pay')).toHaveLength(0);

      answers[`${CONFIRM}/verify`] = { status: 200, body: { code: 'credit-confirmed' } };
      typeCode('222222');
      fireEvent.click(confirm);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      expect(posted('orders/pay')).toHaveLength(1);
      expect(posted('orders/pay')[0]!.body).toMatchObject({ expectedCredit: aud('3490') });
    });

    it('never pays another amount than the pressed button had while the code is checked', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit({ ...whole, confirmation: 'needed' });
      answers['POST orders/pay'] = authorised;
      answers[CONFIRM] = {
        status: 202,
        body: { code: 'credit-confirmation.sent', expiresInSeconds: 600, resendAfterSeconds: 60 },
      };
      const [shop] = quotes.sellers;
      const pickup = { method: 'pickup', available: true, reason: null, price: { state: 'free' } };
      answers['POST orders/delivery-quotes'] = {
        status: 200,
        body: { sellers: [{ ...shop!, methods: [...shop!.methods, pickup] }] },
      };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      fireEvent.click(creditPay()[0]!);
      await screen.findByLabelText('Digit 1 of 6');
      typeCode('222222');
      // The check is held open while the buyer changes the delivery.
      const answered = fetch;
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        if (!url.endsWith('credit-confirmation/verify')) return answered(url, init);
        await held;
        return new Response(JSON.stringify({ code: 'credit-confirmed' }), { status: 200 });
      });
      fireEvent.click(screen.getByRole('button', { name: 'Confirm and pay with store credit' }));
      const cheaper = withCredit({ ...whole, usable: aud('2500'), confirmation: 'needed' });
      answers['POST orders/summary'] = {
        ...cheaper,
        body: { ...cheaper.body, delivery: aud('0'), total: aud('2500') },
      };
      fireEvent.click(screen.getByRole('radio', { name: /^Pickup/ }));
      // The new amounts are here and Pay is on again before the code is answered.
      await screen.findByText(/pays the whole order \(A\$25\.00\)/);
      release();
      await screen.findByText(/You are confirmed. Press Pay to place your order/);
      expect(posted('orders/pay')).toHaveLength(0);
      // Pressed by the buyer, it pays what is shown now, with no second code.
      await waitFor(() =>
        expect(creditPay().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
      );
      fireEvent.click(creditPay()[0]!);
      await waitFor(() => expect(posted('orders/pay')).toHaveLength(1));
      expect(posted('orders/pay')[0]!.body).toMatchObject({ expectedCredit: aud('2500') });
      expect(posted('identity/customer/credit-confirmation')).toHaveLength(1);
    });

    it('opens the code step when Pay itself asks for it', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit(whole);
      answers['POST orders/pay'] = {
        status: 409,
        body: { code: 'ordering.credit-confirmation-required' },
      };
      answers[CONFIRM] = {
        status: 202,
        body: { code: 'credit-confirmation.sent', expiresInSeconds: 600, resendAfterSeconds: 60 },
      };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      fireEvent.click(creditPay()[0]!);
      expect(await screen.findByText('Confirm it is you')).toBeTruthy();
      await screen.findByLabelText('Digit 1 of 6');
      // Paying by card instead closes the step and gives the card back.
      fireEvent.click(screen.getByRole('button', { name: 'Pay by card instead' }));
      expect(screen.queryByText('Confirm it is you')).toBeNull();
      expect(payButtons()[0]!.textContent).toContain('A$34.90');
    });

    it('turns the credit off and says until when it is locked', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit({ confirmation: 'needed' });
      answers[CONFIRM] = {
        status: 409,
        body: { code: 'credit.locked', details: { until: '2099-01-03T01:00:00Z' } },
      };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      answers['POST orders/summary'] = withCredit({ lockedUntil: '2099-01-03T01:00:00Z' });
      fireEvent.click(payButtons()[0]!);
      expect(await screen.findByText(/^Store credit is locked until .*January/)).toBeTruthy();
      await waitFor(() =>
        expect(payButtons().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
      );
      const toggle = await creditSwitch();
      expect((toggle as HTMLInputElement).disabled).toBe(true);
      expect((toggle as HTMLInputElement).checked).toBe(false);
      expect(payButtons()[0]!.textContent).toContain('A$34.90');
      expect(posted('orders/pay')).toHaveLength(0);
    });

    it('asks for the amounts again when the credit changed', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit();
      answers['POST orders/pay'] = {
        status: 409,
        body: {
          code: 'ordering.credit-changed',
          details: { credit: { available: aud('400'), usable: aud('400'), held: aud('600') } },
        },
      };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      answers['POST orders/summary'] = withCredit({
        available: aud('400'),
        usable: aud('400'),
        cardAmount: aud('3090'),
        held: aud('600'),
      });
      fireEvent.click(payButtons()[0]!);
      expect(await screen.findByText('Your store credit changed.')).toBeTruthy();
      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$30.90'));
      expect(screen.getByText(/A\$6\.00 more is set aside/)).toBeTruthy();
    });

    it('never speaks of the card when a wholly credit payment is still being confirmed', async () => {
      stubStripe({});
      answers['POST orders/summary'] = withCredit(whole);
      answers['POST orders/pay'] = { status: 504, body: {} };
      renderCard();
      await readyToPay();
      fireEvent.click(await creditSwitch());
      fireEvent.click(creditPay()[0]!);
      expect(await screen.findByText(/your store credit may already be used/)).toBeTruthy();
      expect(creditPay().every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    });
  });

  it("shows the server's discount and pays the server's total (BUG-054)", async () => {
    stubStripe({});
    answers['POST orders/summary'] = summaryOf('3240', '250');
    answers['POST orders/pay'] = {
      status: 200,
      body: { orderId: ORDER, status: 'authorised', clientSecret: null },
    };
    renderCard();
    await readyToPay();

    expect(screen.getAllByText('Discounts').length).toBeGreaterThan(0);
    expect(payButtons()[0]!.textContent).toContain('A$32.40');
    expect(posted('orders/summary').at(-1)!.body).toEqual({
      addressId: ADDRESS,
      deliveryMethods: { [SELLER]: { method: 'instant', quoteId: QUOTE } },
    });
    fireEvent.click(payButtons()[0]!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
    expect(posted('orders/pay')[0]!.body).toMatchObject({
      expectedTotal: { amount: '3240', currency: 'AUD' },
    });
  });

  it("opens the phone's folded summary when a line has a use-by date to see before Pay", async () => {
    stubStripe({});
    const fold = () => screen.getByRole('button', { name: /Order summary/ });
    answers['POST orders/summary'] = {
      status: 200,
      body: {
        ...summaryOf('3240', '250').body,
        lines: [
          {
            offerId: OFFER,
            variantId: VARIANT,
            packDate: { kind: 'USE_BY', date: '2026-12-31', units: 1 },
          },
        ],
      },
    };
    renderCard();
    await readyToPay();
    await waitFor(() => expect(fold().getAttribute('aria-expanded')).toBe('true'));
    expect(screen.getAllByText(/use by Dec 31, 2026/iu).length).toBeGreaterThan(0);
    fireEvent.click(fold());
    expect(fold().getAttribute('aria-expanded')).toBe('false');
  });

  it('asks the server again after "total changed", so the next Pay goes through (BUG-054)', async () => {
    stubStripe({});
    // The summary could not be read at first: the page shows the cart's own total.
    answers['POST orders/summary'] = { status: 503, body: { code: 'ordering.check-unavailable' } };
    answers['POST orders/pay'] = {
      status: 409,
      body: { statusCode: 409, code: 'ordering.price-changed', details: { total: aud('3240') } },
    };
    renderCard();
    await readyToPay();
    expect(payButtons()[0]!.textContent).toContain('A$34.90');
    answers['POST orders/summary'] = summaryOf('3240', '250');
    fireEvent.click(payButtons()[0]!);

    expect(await screen.findByText('Your total changed.')).toBeTruthy();
    await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$32.40'));
    await waitFor(() =>
      expect(payButtons().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
    );
    answers['POST orders/pay'] = {
      status: 200,
      body: { orderId: ORDER, status: 'authorised', clientSecret: null },
    };
    fireEvent.click(payButtons()[0]!);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
    expect(
      posted('orders/pay').map((c) => (c.body as { expectedTotal: unknown }).expectedTotal),
    ).toEqual([aud('3490'), aud('3240')]);
  });

  it('shows the note this tab kept, so none goes with the order unseen', async () => {
    window.sessionStorage.setItem(
      'sf-checkout-draft',
      JSON.stringify({ v: 1, notes: { [SELLER]: 'Please slice it' } }),
    );
    renderCard();
    expect(await screen.findByDisplayValue('Please slice it')).toBeTruthy();
  });

  describe('with a discount code', () => {
    const priced = (total: string, off: string, extra: object) => ({
      status: 200,
      body: { ...summaryOf(total, off).body, discountCodes: true, ...extra },
    });
    const applied = priced('3240', '250', {
      code: { status: 'applied', reason: null, remaining: null, retryAfterSeconds: null },
      discounts: [
        { kind: 'code', sellerId: null, amount: aud('150') },
        { kind: 'offer', sellerId: SELLER, amount: aud('100') },
      ],
    });
    const keepCode = () =>
      window.sessionStorage.setItem(
        'sf-checkout-draft',
        JSON.stringify({ v: 1, discount: { code: 'SPRING10', percentOff: 0 } }),
      );
    afterEach(() => window.sessionStorage.clear());

    it("sends the cart's code, names each discount and pays with the code", async () => {
      stubStripe({});
      keepCode();
      answers['POST orders/summary'] = applied;
      answers['POST orders/pay'] = {
        status: 200,
        body: { orderId: ORDER, status: 'authorised', clientSecret: null },
      };
      renderCard();
      await readyToPay();

      expect((await screen.findAllByText('Discount (SPRING10)')).length).toBeGreaterThan(0);
      expect(screen.getAllByText('Offer from Halal Corner').length).toBeGreaterThan(0);
      expect(screen.queryByText('Discounts')).toBeNull();
      expect(posted('orders/summary').at(-1)!.body).toMatchObject({ code: 'SPRING10' });
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      expect(posted('orders/pay')[0]!.body).toMatchObject({
        code: 'SPRING10',
        expectedTotal: aud('3240'),
      });
    });

    it('takes the code off the total before a delivery is chosen, and after it', async () => {
      stubStripe({});
      keepCode();
      const [seller] = quotes.sellers;
      const [instant] = seller!.methods;
      const scheduled = {
        ...instant!,
        method: 'scheduled',
        price: { ...instant!.price, quoteId: '018f3a5e-0000-7000-8000-0000000000e2' },
      };
      answers['POST orders/delivery-quotes'] = {
        status: 200,
        body: { sellers: [{ ...seller, methods: [instant, scheduled] }] },
      };
      // The goods alone, as the cart asks for them.
      answers['POST orders/summary'] = {
        ...applied,
        body: { ...applied.body, delivery: aud('0'), tax: aud('205'), total: aud('2250') },
      };
      renderCard();
      expect((await screen.findAllByText('Discount (SPRING10)')).length).toBeGreaterThan(0);
      expect(screen.getAllByText('Total before delivery').length).toBeGreaterThan(0);
      expect(payButtons()[0]!.textContent).toContain('A$22.50');
      expect(payButtons()[0]!.getAttribute('aria-disabled')).toBe('true');
      expect(posted('orders/summary').map(({ body }) => body)).not.toContainEqual(
        expect.objectContaining({ addressId: ADDRESS }),
      );

      // Chosen: the delivery is added to it until the server's own figure is here.
      answers['POST orders/summary'] = { status: 503, body: {} };
      fireEvent.click((await screen.findAllByRole('radio', { name: /instant|express/i }))[0]!);
      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$32.40'));
      await waitFor(() =>
        expect(posted('orders/summary').at(-1)!.body).toMatchObject({
          addressId: ADDRESS,
          code: 'SPRING10',
        }),
      );
      expect(payButtons()[0]!.textContent).toContain('A$32.40');
    });

    it('takes the code off the total when the price of an order picked before cannot be read', async () => {
      stubStripe({});
      window.sessionStorage.setItem(
        'sf-checkout-draft',
        JSON.stringify({
          v: 1,
          discount: { code: 'SPRING10', percentOff: 0 },
          deliveryWish: { [SELLER]: { method: 'instant' } },
        }),
      );
      const goods = { ...applied.body, delivery: aud('0'), tax: aud('205'), total: aud('2250') };
      Object.defineProperty(answers, 'POST orders/summary', {
        get: () =>
          (posted('orders/summary').at(-1)!.body as { addressId?: string }).addressId === undefined
            ? { status: 200, body: goods }
            : { status: 503, body: {} },
      });
      renderCard();
      await readyToPay();
      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$32.40'));
      expect(screen.getAllByText('Discount (SPRING10)').length).toBeGreaterThan(0);
    });

    it("lists the buyer's coupons, pays with the one chosen and never shows its reference", async () => {
      const use = 'COUPON-01A17280-B500-7000-8000-000000000001';
      const coupons = [
        {
          use,
          reward: { kind: 'fixed', bps: null, amount: aud('150') },
          cap: null,
          endsAt: null,
          timeZone: 'Australia/Brisbane',
          limitedItems: false,
          saving: aud('150'),
          reason: null,
          remaining: null,
        },
      ];
      stubStripe({});
      answers['POST orders/summary'] = priced('3390', '100', { discounts: [], coupons });
      answers['POST orders/pay'] = {
        status: 422,
        body: {
          statusCode: 422,
          code: 'ordering.discount-code-not-applied',
          details: { reason: 'own-limit-reached', remaining: null },
        },
      };
      const { container } = renderCard();
      await readyToPay();
      // Beside the total, and folded behind their number above the address (phone).
      const uses = await screen.findAllByRole('button', { name: 'Use coupon: A$1.50 off' });
      expect(uses).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Your coupons (1)' })).toBeTruthy();
      answers['POST orders/summary'] = {
        ...applied,
        body: { ...applied.body, coupons },
      };
      fireEvent.click(uses[0]!);

      expect((await screen.findAllByText('Coupon')).length).toBeGreaterThan(0);
      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$32.40'));
      fireEvent.click(payButtons()[0]!);
      expect(await screen.findByText('Your coupon does not apply to this order now.')).toBeTruthy();
      expect(posted('orders/pay')[0]!.body).toMatchObject({ code: use });
      expect(container.innerHTML).not.toContain('COUPON-');
    });

    it('names a free delivery coupon a coupon, though the goods alone refuse it last', async () => {
      const use = 'COUPON-01A17280-B500-7000-8000-000000000002';
      const coupon = {
        use,
        reward: { kind: 'free-delivery', bps: null, amount: null },
        cap: null,
        endsAt: null,
        timeZone: 'Australia/Brisbane',
        limitedItems: false,
        saving: aud('990'),
        reason: null,
        remaining: null,
      };
      stubStripe({});
      const asked = () => posted('orders/summary').at(-1)!.body as Record<string, unknown>;
      Object.defineProperty(answers, 'POST orders/summary', {
        get: () => {
          const { code, addressId } = asked();
          if (code === undefined) return priced('3490', '0', { discounts: [], coupons: [coupon] });
          return addressId === undefined
            ? priced('2500', '0', {
                code: {
                  status: 'refused',
                  reason: 'delivery-not-chosen',
                  remaining: null,
                  retryAfterSeconds: null,
                },
                discounts: [],
                coupons: [coupon],
              })
            : priced('2500', '990', {
                code: { status: 'applied', amount: aud('990') },
                discounts: [{ kind: 'code', sellerId: null, amount: aud('990') }],
                coupons: [coupon],
              });
        },
      });
      // The header asks for the goods alone, without a delivery, so it is told no, and told last.
      const HeaderTotal = () => <i>{useCartTotal().count}</i>;
      const answered = fetch;
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
        const answer = await answered(url, init);
        const sent = typeof init?.body === 'string' ? init.body : '';
        if (url.endsWith('orders/summary') && !sent.includes('addressId') && sent.includes(use))
          await held;
        return answer;
      });
      renderCard(undefined, <HeaderTotal />);
      await readyToPay();
      fireEvent.click(await screen.findByRole('button', { name: /^Use coupon: Free delivery/ }));

      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$25.00'));
      await waitFor(() => expect(posted('orders/summary').at(-1)!.body).toEqual({ code: use }));
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect((await screen.findAllByText('Coupon')).length).toBeGreaterThan(0);
      expect(screen.queryByText('Discount code', { selector: 'dt' })).toBeNull();
    });

    it('keeps the code after a declined card', async () => {
      stubStripe({});
      keepCode();
      answers['POST orders/summary'] = applied;
      answers['POST orders/pay'] = {
        status: 422,
        body: { statusCode: 422, code: 'ordering.card-declined' },
      };
      renderCard();
      await readyToPay();
      await screen.findAllByText('Discount (SPRING10)');
      fireEvent.click(payButtons()[0]!);

      expect(await screen.findByText('Your card was declined.')).toBeTruthy();
      expect(screen.getAllByText('Discount (SPRING10)').length).toBeGreaterThan(0);
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(posted('orders/pay')).toHaveLength(2));
      expect(posted('orders/pay')[1]!.body).toMatchObject({ code: 'SPRING10' });
    });

    it('says why a code gives nothing, and pays without it', async () => {
      stubStripe({});
      keepCode();
      answers['POST orders/summary'] = priced('3490', '0', {
        code: {
          status: 'refused',
          reason: 'minimum-spend',
          remaining: aud('1250'),
          retryAfterSeconds: null,
        },
        discounts: [],
      });
      answers['POST orders/pay'] = {
        status: 200,
        body: { orderId: ORDER, status: 'authorised', clientSecret: null },
      };
      renderCard();
      await readyToPay();

      expect((await screen.findAllByText('Add A$12.50 more to use this code.')).length).toBe(2);
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      expect(posted('orders/pay')[0]!.body).not.toHaveProperty('code');
    });

    it('asks again when Pay refuses the code, so the next Pay goes without it', async () => {
      stubStripe({});
      keepCode();
      answers['POST orders/summary'] = applied;
      answers['POST orders/pay'] = {
        status: 422,
        body: {
          statusCode: 422,
          code: 'ordering.discount-code-not-applied',
          details: { reason: 'ended', remaining: null },
        },
      };
      renderCard();
      await readyToPay();
      await screen.findAllByText('Discount (SPRING10)');
      answers['POST orders/summary'] = priced('3390', '100', {
        code: { status: 'refused', reason: 'ended', remaining: null, retryAfterSeconds: null },
        discounts: [{ kind: 'offer', sellerId: SELLER, amount: aud('100') }],
      });
      fireEvent.click(payButtons()[0]!);

      expect(
        await screen.findByText('Your discount code does not apply to this order now.'),
      ).toBeTruthy();
      expect((await screen.findAllByText('This code has ended.')).length).toBe(2);
      await waitFor(() => expect(payButtons()[0]!.textContent).toContain('A$33.90'));
      await waitFor(() =>
        expect(payButtons().every((b) => b.getAttribute('aria-disabled') !== 'true')).toBe(true),
      );
      answers['POST orders/pay'] = {
        status: 200,
        body: { orderId: ORDER, status: 'authorised', clientSecret: null },
      };
      fireEvent.click(payButtons()[0]!);
      await waitFor(() => expect(push).toHaveBeenCalledWith('/checkout/confirmation'));
      expect(posted('orders/pay')).toHaveLength(2);
      expect(posted('orders/pay')[1]!.body).not.toHaveProperty('code');
      expect(posted('orders/pay')[1]!.body).toMatchObject({ expectedTotal: aud('3390') });
      // The answer that refused the code is also the one without it, so this order is never priced
      // again without the code: that ask switched Pay off for a moment, and a press then was lost.
      const { deliveryMethods } = posted('orders/pay')[1]!.body as { deliveryMethods: unknown };
      const codes = posted('orders/summary')
        .map((c) => c.body as { deliveryMethods: unknown; code?: string })
        .filter((b) => JSON.stringify(b.deliveryMethods) === JSON.stringify(deliveryMethods))
        .map((b) => b.code);
      expect(codes).toEqual(['SPRING10', 'SPRING10']);
    });
  });

  it('asks for a new log-in when the session ended during Pay', async () => {
    stubStripe({});
    answers['POST orders/pay'] = { status: 401, body: { code: 'session.invalid' } };
    renderCard();
    await readyToPay();
    fireEvent.click(payButtons()[0]!);
    // The log-in dialog opens over the page; the Account step waits behind it.
    const dialog = within(await loginDialog());
    expect(
      dialog.getByRole('heading', { level: 2, name: 'Log in or create account' }),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Account' })).toBeTruthy();
    expect(push).not.toHaveBeenCalled();

    // Logged in again: back at the address, and nothing is paid by itself.
    answers['POST identity/customer/email-code'] = {
      status: 202,
      body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
    };
    answers['POST identity/customer/email-code/verify'] = {
      status: 200,
      body: { code: 'signed-in', csrfToken: 'csrf-2' },
    };
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'jo@example.com' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Continue' }));
    const group = await dialog.findByRole('group', { name: '6-digit code' });
    fireEvent.change(within(group).getAllByRole('textbox')[0]!, { target: { value: '482913' } });
    const address = await screen.findByRole('heading', { level: 2, name: 'Delivery address' });
    await waitFor(() => expect(screen.getByRole('dialog').hasAttribute('inert')).toBe(true));
    await waitFor(() => expect(document.activeElement).toBe(address));
    expect(posted('orders/pay')).toHaveLength(1);
  });
});
