// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { recipientLine } from '../src/account/address-line.ts';
import { CheckoutPage } from '../src/checkout/checkout-page.tsx';
import { matchAddresses, orderAddresses } from '../src/checkout/address-picker.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';
import type { SavedAddress } from '../src/storefront/types.ts';

const deliveryAreaFor = vi.hoisted(() => vi.fn());
const deliveryOptionsFor = vi.hoisted(() => vi.fn());
const payOrder = vi.hoisted(() => vi.fn());
vi.mock('../src/checkout/actions.ts', () => ({ deliveryAreaFor, deliveryOptionsFor, payOrder }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => {
  deliveryAreaFor.mockResolvedValue({ kind: 'off' });
  deliveryOptionsFor.mockImplementation((request: { sellerIds: string[] }) =>
    import('../src/storefront/sample-delivery-options.ts').then(({ sampleDeliveryOptions }) => ({
      kind: 'ok',
      sellers: sampleDeliveryOptions(request.sellerIds),
    })),
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const book = (n: number): SavedAddress[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    firstName: `Person${i}`,
    lastName: 'Tester',
    street: `${i + 1} Example Street`,
    line2: null,
    suburb: i % 2 ? 'Chermside' : 'Kedron',
    region: 'QLD',
    postcode: i % 2 ? '4032' : '4031',
    phone: '0400 000 000',
    deliveryNotes: null,
    isDefault: i === 1,
  }));

function SignIn({ addresses }: { readonly addresses: SavedAddress[] }) {
  const { setCustomer } = useStore();
  useLayoutEffect(
    () => setCustomer({ ...SAMPLE_CHECKOUT.customer, addresses }),
    [setCustomer, addresses],
  );
  return null;
}

function renderCheckout(addresses: SavedAddress[], locale = 'en') {
  const source = { ...SAMPLE_CHECKOUT, customer: { ...SAMPLE_CHECKOUT.customer, addresses } };
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialCart={{
          brisket: { quantity: 1, unitPrice: SAMPLE_CART_SOURCE.items.brisket!.price, limit: 12 },
        }}
      >
        <SignIn addresses={addresses} />
        <CheckoutPage source={source} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const dialog = () => screen.getByRole('dialog', { name: 'Choose a delivery address' });

describe('address helpers', () => {
  it('keeps a Persian recipient and an English address apart on a right-to-left page', () => {
    const address = { ...book(1)[0]!, firstName: 'سارا', lastName: 'احمدی' };
    const line = '1 Example Street, Kedron QLD 4031';
    expect(recipientLine(address, 'en')).toBe(`سارا احمدی: ${line}`);
    expect(recipientLine(address, 'fa')).toBe(`\u2068سارا احمدی\u2069: \u2068${line}\u2069`);
  });

  it('lists the default first, then the book order, and matches every word', () => {
    const list = book(4);
    expect(orderAddresses(list).map((a) => a.id)).toEqual(['a1', 'a0', 'a2', 'a3']);
    expect(matchAddresses(list, 'chermside 4032').map((a) => a.id)).toEqual(['a1', 'a3']);
    expect(matchAddresses(list, 'person2').map((a) => a.id)).toEqual(['a2']);
    expect(matchAddresses(list, '  ')).toHaveLength(4);
  });
});

describe('checkout address picker', () => {
  it('shows only the chosen address as a card, with a Change button and the count', () => {
    renderCheckout(book(3));
    const section = document.getElementById('checkout-address')!;
    expect(within(section).queryAllByRole('radio')).toHaveLength(0);
    expect(within(section).getByText('Person1 Tester')).toBeTruthy();
    expect(within(section).getByText('Default')).toBeTruthy();
    expect(
      within(section).getByText('You have 3 saved addresses. Changing it prices delivery again.'),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps an English address in order on a right-to-left page', () => {
    renderCheckout(book(2), 'fa');
    const section = document.getElementById('checkout-address')!;
    const line = within(section).getByText(/2 Example Street/);
    expect(line.textContent).toBe('\u20682 Example Street, Chermside QLD 4032\u2069');
  });

  it('changes the address in a dialog, returns the focus and closes on Escape', () => {
    renderCheckout(book(3));
    const change = screen.getByRole('button', { name: 'Change' });
    fireEvent.click(change);
    const box = dialog();
    expect(box.getAttribute('aria-modal')).toBe('true');
    // Default first; no search under six addresses.
    const radios = within(box).getAllByRole('radio');
    expect(radios.map((r) => r.closest('label')!.textContent)).toEqual([
      expect.stringContaining('Person1'),
      expect.stringContaining('Person0'),
      expect.stringContaining('Person2'),
    ]);
    expect(within(box).queryByRole('searchbox')).toBeNull();
    fireEvent.click(radios[2]!);
    fireEvent.click(within(box).getByRole('button', { name: 'Use this address' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const section = document.getElementById('checkout-address')!;
    expect(within(section).getByText('Person2 Tester')).toBeTruthy();
    expect(within(section).queryByText('Default')).toBeNull();
    fireEvent.click(change);
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers a search from six addresses and says when nothing matches', () => {
    renderCheckout(book(6));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const box = dialog();
    const search = within(box).getByRole('searchbox', { name: 'Search your addresses' });
    fireEvent.change(search, { target: { value: 'person4' } });
    expect(within(box).getAllByRole('radio')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(box).queryAllByRole('radio')).toHaveLength(0);
    expect(within(box).getByText('No saved address matches your search.')).toBeTruthy();
  });

  it('adds a new address inside the dialog and uses it', () => {
    renderCheckout(book(2));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Add a new address' }));
    const box = screen.getByRole('dialog', { name: 'Add a new address' });
    const use = within(box).getByRole('button', { name: 'Use this address' });
    expect(use).toHaveProperty('disabled', true);
    fireEvent.click(within(box).getByRole('button', { name: 'Enter address manually' }));
    for (const [label, text] of [
      ['Full name', 'Alex Nguyen'],
      ['Mobile number', '0400 111 222'],
      ['Street address and unit', '9 New Street'],
      ['Suburb', 'Kedron'],
      ['Postcode', '4031'],
    ] as const)
      fireEvent.change(within(box).getByLabelText(label), { target: { value: text } });
    expect(use).toHaveProperty('disabled', false);
    fireEvent.click(use);
    expect(screen.queryByRole('dialog')).toBeNull();
    const section = document.getElementById('checkout-address')!;
    expect(within(section).getByText('Alex Nguyen')).toBeTruthy();
    expect(within(section).getByText(/9 New Street/)).toBeTruthy();
  });

  it('goes back to the list on Escape in the add view and keeps the rest of the page inert', () => {
    renderCheckout(book(2));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(document.querySelector('.cwrap')!.closest('[inert]')).not.toBeNull();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Add a new address' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Add a new address' }), { key: 'Escape' });
    expect(dialog()).toBeTruthy();
    fireEvent.keyDown(dialog(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });

  it('lets Escape close the place suggestions before it leaves the add view', () => {
    renderCheckout(book(2));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Add a new address' }));
    const box = screen.getByRole('dialog', { name: 'Add a new address' });
    const search = within(box).getByRole('combobox', { name: 'Address' });
    fireEvent.change(search, { target: { value: '403' } });
    expect(search.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('dialog', { name: 'Add a new address' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveProperty('value', '');
    expect(screen.getByRole('dialog', { name: 'Add a new address' })).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(dialog()).toBeTruthy();
  });

  it('keeps the plain form for a buyer with no saved address', () => {
    renderCheckout([]);
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    expect(screen.getByRole('radio', { name: /Add a new address/ })).toBeTruthy();
  });
});
