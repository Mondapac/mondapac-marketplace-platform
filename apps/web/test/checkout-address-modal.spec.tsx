// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CheckoutPage } from '../src/checkout/checkout-page.tsx';
import { missingFields, emptyAddress, storable, withUnit } from '../src/checkout/new-address.ts';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';
import { SAMPLE_DELIVERY_LOCATOR } from '../src/storefront/sample-delivery.ts';
import { MAP } from './fake-delivery-map.tsx';
import type {
  CheckoutSource,
  DeliveryAreaAnswer,
  Place,
  SavedAddress,
} from '../src/storefront/types.ts';

// The checkout's address modal: a buyer with no saved address adds one without leaving the page,
// by search, on the map, with the device location or by hand; a buyer with several changes it in
// the same modal. The API's address search is stubbed at `fetch`.

const { deliveryAreaFor, deliveryOptionsFor, payOrder } = vi.hoisted(() => ({
  deliveryAreaFor: vi.fn<(postcode: string) => Promise<DeliveryAreaAnswer>>(),
  deliveryOptionsFor: vi.fn(),
  payOrder: vi.fn(),
}));
vi.mock('../src/checkout/actions.ts', () => ({ deliveryAreaFor, deliveryOptionsFor, payOrder }));
vi.mock('../src/delivery/mapbox-map.tsx', () => import('./fake-delivery-map.tsx'));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const place = (street: string, suburb = 'Kedron', postcode = '4031'): Place => ({
  id: `${street}:${postcode}`,
  street,
  suburb,
  region: 'QLD',
  postcode,
  point: { lat: -27.4, lng: 153.03 },
});

/** What each lookup route answers, by its last path part; every request is recorded. */
let routes: Record<string, () => Response>;
let asked: { readonly path: string; readonly body: string }[];

beforeEach(() => {
  asked = [];
  routes = {};
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      // The CSRF token that the signed-in calls carry.
      if (path === '/api/identity/customer/session') {
        return Promise.resolve(Response.json({ email: 'sara@example.com', csrfToken: 'token' }));
      }
      asked.push({ path, body: typeof init?.body === 'string' ? init.body : '' });
      const answer = routes[path.split('/').at(-1)!];
      return Promise.resolve(answer ? answer() : new Response(null, { status: 404 }));
    }),
  );
  deliveryAreaFor.mockReset();
  deliveryAreaFor.mockImplementation((postcode) =>
    Promise.resolve({ kind: postcode === '4350' ? 'out' : 'in', region: 'QLD' }),
  );
  deliveryOptionsFor.mockReset();
  deliveryOptionsFor.mockImplementation((request: { sellerIds: string[] }) =>
    import('../src/storefront/sample-delivery-options.ts').then(({ sampleDeliveryOptions }) => ({
      kind: 'ok',
      sellers: sampleDeliveryOptions(request.sellerIds),
    })),
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LIVE: CheckoutSource = {
  ...SAMPLE_CHECKOUT,
  areaCheck: 'api',
  locator: { ...SAMPLE_DELIVERY_LOCATOR, live: true, map: MAP },
};

/** A synthetic Market: another currency's cart aside, its own postcodes, region and area name. */
const OTHER_MARKET: CheckoutSource = {
  ...SAMPLE_CHECKOUT,
  serviceArea: {
    name: 'Auckland',
    regionCode: 'AKL',
    postcodes: [{ from: '0600', to: '2699' }],
  },
};

const book = (n: number): SavedAddress[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i}`,
    firstName: `Person${i}`,
    lastName: 'Tester',
    street: `${i + 1} Example Street`,
    line2: null,
    suburb: 'Kedron',
    region: 'QLD',
    postcode: '4031',
    phone: '0400 000 000',
    deliveryNotes: null,
    isDefault: i === 0,
  }));

function SignIn({
  addresses,
  fullName,
}: {
  readonly addresses: SavedAddress[];
  readonly fullName: string;
}) {
  const { setCustomer } = useStore();
  useLayoutEffect(
    () => setCustomer({ ...SAMPLE_CHECKOUT.customer, fullName, addresses }),
    [setCustomer, addresses, fullName],
  );
  return null;
}

function renderCheckout(
  source: CheckoutSource,
  {
    addresses = [],
    fullName = 'Alex Nguyen',
    locale = 'en',
  }: { addresses?: SavedAddress[]; fullName?: string; locale?: string } = {},
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialCart={{
          brisket: { quantity: 1, unitPrice: SAMPLE_CART_SOURCE.items.brisket!.price, limit: 12 },
        }}
      >
        <SignIn addresses={addresses} fullName={fullName} />
        <CheckoutPage source={source} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const section = () => document.getElementById('checkout-address')!;
const button = (name: string) => screen.getByRole('button', { name });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openAdd = () => fireEvent.click(button('Add delivery address'));
const save = () => fireEvent.click(button('Save and deliver here'));
const requests = (route: string) =>
  asked.filter(({ path }) => path === `/api/shipping/address-search/${route}`);

/** Types in the search and picks its first suggestion. */
async function pick(text: string) {
  fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
    target: { value: text },
  });
  fireEvent.click((await screen.findAllByRole('option'))[0]!);
}

describe('a buyer with no saved address', () => {
  it('sees a message and one button, and adds an address without leaving the page', async () => {
    renderCheckout(SAMPLE_CHECKOUT);
    expect(within(section()).getByText('You have no saved address yet')).toBeTruthy();
    expect(
      within(section()).getByText('Delivery is available in Greater Brisbane only for now.'),
    ).toBeTruthy();
    expect(within(section()).queryByRole('textbox')).toBeNull();
    openAdd();
    expect(screen.getByRole('dialog', { name: 'Add a delivery address' })).toBeTruthy();
    const search = screen.getByRole('combobox', { name: 'Search your address' });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: '12 example' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    // The address is read, not typed; the name is the account's; the mobile is next.
    expect(screen.getByText('12 Example Street')).toBeTruthy();
    expect(screen.getByText('We deliver here')).toBeTruthy();
    expect(screen.queryByLabelText('Street address')).toBeNull();
    expect(screen.getByLabelText('Full name')).toHaveProperty('value', 'Alex Nguyen');
    expect(document.activeElement).toBe(screen.getByLabelText('Mobile number'));
    type('Mobile number', '0400 111 222');
    type('Unit (optional)', '3');
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(section()).getByText('3/12 Example Street, Kedron QLD 4031')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(button('Change')));
    expect(deliveryOptionsFor).toHaveBeenLastCalledWith(
      expect.objectContaining({ address: { kind: 'saved', id: 'new-1' } }),
    );
  });

  it('keeps Save on, says what is missing beside each field and goes to the first', async () => {
    renderCheckout(SAMPLE_CHECKOUT, { fullName: 'Alex' });
    openAdd();
    await pick('12 example');
    // One word is no first and last name: it is not filled in.
    expect(screen.getByLabelText('Full name')).toHaveProperty('value', '');
    save();
    expect(screen.getByText("Enter the recipient's first and last name.")).toBeTruthy();
    expect(screen.getByText('Enter a mobile number.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Full name'));
    type('Full name', 'Alex Nguyen');
    expect(screen.queryByText("Enter the recipient's first and last name.")).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps what was typed when the modal is closed by accident', async () => {
    renderCheckout(SAMPLE_CHECKOUT);
    openAdd();
    await pick('12 example');
    type('Mobile number', '0400 111 222');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    openAdd();
    expect(screen.getByText('12 Example Street')).toBeTruthy();
    expect(screen.getByLabelText('Mobile number')).toHaveProperty('value', '0400 111 222');
  });

  it("types the address by hand in a synthetic Market, against that Market's postcodes", async () => {
    renderCheckout(OTHER_MARKET);
    openAdd();
    fireEvent.click(button('Enter address manually'));
    expect(screen.getByLabelText('State')).toHaveProperty('readOnly', true);
    save();
    for (const text of [
      'Enter the street address.',
      'Enter the suburb.',
      'Enter the postcode.',
      'Enter a mobile number.',
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Street address'));
    type('Street address', '1 Queen Street');
    type('Suburb', 'Central');
    type('Mobile number', '0210 000 000');
    type('Postcode', '4031');
    expect(
      screen.getByText('We do not deliver to 4031 yet. We currently deliver to Auckland.'),
    ).toBeTruthy();
    save();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Postcode')));
    type('Postcode', '1010');
    expect(screen.getByLabelText('State')).toHaveProperty('value', 'AKL');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Saving…' })).toBeNull());
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(section()).getByText('1 Queen Street, Central AKL 1010')).toBeTruthy();
  });

  it('asks the API about each whole postcode once, and says what it could not check', async () => {
    deliveryAreaFor.mockImplementation((postcode) =>
      Promise.resolve(
        postcode === '4000'
          ? { kind: 'failed' }
          : { kind: postcode === '4210' ? 'out' : 'in', region: 'QLD' },
      ),
    );
    renderCheckout({ ...SAMPLE_CHECKOUT, areaCheck: 'api' });
    openAdd();
    fireEvent.click(button('Enter address manually'));
    type('Postcode', '4210');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'We do not deliver to 4210 yet. We currently deliver to Greater Brisbane.',
    );
    type('Postcode', '4000');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'We could not check this postcode just now. Please try again in a moment.',
    );
    // Short of four characters, nothing is asked.
    type('Postcode', '40');
    type('Postcode', ' 4031 ');
    expect(await screen.findByText('We deliver here')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(deliveryAreaFor.mock.calls.map(([value]) => value)).toEqual(['4210', '4000', '4031']);
  });

  it('has only the typed form, and no map, when there is no address lookup, and saves it', async () => {
    renderCheckout({
      ...SAMPLE_CHECKOUT,
      areaCheck: 'api',
      locator: { ...SAMPLE_DELIVERY_LOCATOR, addresses: [], suburbs: [] },
    });
    openAdd();
    expect(screen.getByLabelText('Street address')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.querySelector('.lmmap')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search for the address instead' })).toBeNull();
    expect(screen.queryByText(/Mapbox/)).toBeNull();
    type('Street address', '1 Own Street');
    type('Suburb', 'Kedron');
    type('Postcode', '4031');
    type('Mobile number', '0400 111 222');
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(section()).getByText('1 Own Street, Kedron QLD 4031')).toBeTruthy();
  });
});

describe('the live lookup', () => {
  it('saves the permanent answer of a searched address, asked only at the save', async () => {
    routes.places = () => Response.json({ places: [place('12 Gympie Road')] });
    routes.keep = () => Response.json({ place: place('12 Gympie Road') });
    renderCheckout(LIVE);
    openAdd();
    await pick('12 Gympie');
    type('Mobile number', '0400 111 222');
    type('Unit (optional)', '3');
    expect(requests('keep')).toHaveLength(0);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requests('keep').map(({ body }) => JSON.parse(body) as unknown)).toEqual([
      { q: '12 Gympie Road, Kedron QLD 4031' },
    ]);
    expect(within(section()).getByText('3/12 Gympie Road, Kedron QLD 4031')).toBeTruthy();
    // Neither the recipient, the mobile nor the unit reaches the lookup.
    expect(JSON.stringify(asked)).not.toMatch(/Nguyen|0400|3\/12/);
  });

  it('never stores an answer it may not keep: the buyer types the address', async () => {
    routes.places = () => Response.json({ places: [place('12 Gympie Road')] });
    routes.keep = () => new Response(null, { status: 503 });
    renderCheckout(LIVE);
    openAdd();
    await pick('12 Gympie');
    type('Mobile number', '0400 111 222');
    save();
    expect(
      await screen.findByText('We could not prepare this address just now. Type it below.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '');
    expect(screen.getByLabelText('Mobile number')).toHaveProperty('value', '0400 111 222');
  });

  it('offers another address, and no Save, outside the delivery area', async () => {
    routes.places = () =>
      Response.json({ places: [place('80 Ruthven Street', 'Toowoomba City', '4350')] });
    renderCheckout(LIVE);
    openAdd();
    await pick('80 Ruthven');
    expect((await screen.findAllByText(/We do not deliver to 4350 yet/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Save and deliver here' })).toBeNull();
    expect((await screen.findByTestId('map')).dataset['outside']).toBe('true');
    fireEvent.click(button('Choose another address'));
    expect(screen.getByRole('combobox', { name: 'Search your address' })).toBeTruthy();
  });

  it('asks the address once the pin rests, and lets the buyer correct its number', async () => {
    routes.address = () => Response.json({ place: place('14 Gympie Road') });
    routes.keep = () => Response.json({ place: place('16 Gympie Road') });
    renderCheckout(LIVE);
    openAdd();
    // No pin before the buyer sets one.
    const map = await screen.findByTestId('map');
    expect(map.dataset['pin']).toBe('set');
    for (const at of [10, 20, 30]) fireEvent.click(map, { clientX: at, clientY: at });
    const street = await screen.findByLabelText('Street address');
    expect(requests('address')).toHaveLength(1);
    expect(street).toHaveProperty('value', '14 Gympie Road');
    expect(screen.getByText('The closest address we found. Check the number.')).toBeTruthy();
    type('Street address', '14A Gympie Road');
    type('Mobile number', '0400 111 222');
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(section()).getByText('14A Gympie Road, Kedron QLD 4031')).toBeTruthy();
  });

  it('says when there is no address at the pin', async () => {
    routes.address = () => Response.json({ place: null });
    renderCheckout(LIVE);
    openAdd();
    fireEvent.click(await screen.findByTestId('map'), { clientX: 10, clientY: 10 });
    expect(
      (await screen.findAllByText('We could not find an address there.')).length,
    ).toBeGreaterThan(0);
    fireEvent.click(button('Enter address manually'));
    expect(screen.getByLabelText('Suburb')).toBeTruthy();
  });

  it('asks the device location only on a tap, and says when it is blocked', () => {
    const getCurrentPosition = vi.fn((_ok: unknown, fail: (error: unknown) => void) =>
      fail({ code: 1, PERMISSION_DENIED: 1 }),
    );
    vi.stubGlobal('navigator', { ...navigator, onLine: true, geolocation: { getCurrentPosition } });
    renderCheckout(LIVE);
    openAdd();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(button('Use my current location'));
    expect(screen.getByRole('alert').textContent).toContain('Location access is blocked');
    expect(screen.getByRole('combobox', { name: 'Search your address' })).toBeTruthy();
  });
});

describe('a newer choice wins', () => {
  /** The device's answer, given by hand. */
  function slowDevice() {
    let answer!: (position: unknown) => void;
    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      geolocation: { getCurrentPosition: (ok: (position: unknown) => void) => (answer = ok) },
    });
    return () => act(() => answer({ coords: { latitude: -27.5, longitude: 153.1 } }));
  }

  it('drops a device location that comes after a picked address', async () => {
    const arrives = slowDevice();
    routes.places = () => Response.json({ places: [place('12 Gympie Road')] });
    routes.address = () => Response.json({ place: place('99 Device Street') });
    renderCheckout(LIVE);
    openAdd();
    fireEvent.click(button('Use my current location'));
    await pick('12 Gympie');
    arrives();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(requests('address')).toHaveLength(0);
    expect(screen.getByText('12 Gympie Road')).toBeTruthy();
  });

  it('drops a device location that comes while the address is typed by hand', async () => {
    const arrives = slowDevice();
    renderCheckout(LIVE);
    openAdd();
    fireEvent.click(button('Use my current location'));
    fireEvent.click(button('Enter address manually'));
    type('Street address', '1 Own Street');
    arrives();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(requests('address')).toHaveLength(0);
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '1 Own Street');
  });

  it('shows the last pin when the answer about an earlier one comes last', async () => {
    const answers: ((response: Response) => void)[] = [];
    const others = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) =>
      typeof input === 'string' && input.endsWith('/address-search/address')
        ? new Promise((resolve) => answers.push(resolve))
        : others(input, init),
    );
    renderCheckout(LIVE);
    openAdd();
    const map = await screen.findByTestId('map');
    for (const [n, x] of [10, 60].entries()) {
      fireEvent.click(map, { clientX: x, clientY: 10 });
      await waitFor(() => expect(answers).toHaveLength(n + 1));
    }
    answers[1]!(Response.json({ place: place('2 Second Street') }));
    expect(await screen.findByLabelText('Street address')).toHaveProperty(
      'value',
      '2 Second Street',
    );
    answers[0]!(Response.json({ place: place('1 First Street') }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByLabelText('Street address')).toHaveProperty('value', '2 Second Street');
  });
});

describe('the keyboard', () => {
  it('goes to Choose another address when the answer takes the focused field away', async () => {
    let answer!: (area: DeliveryAreaAnswer) => void;
    deliveryAreaFor.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    routes.places = () =>
      Response.json({ places: [place('80 Ruthven Street', 'Toowoomba City', '4350')] });
    renderCheckout(LIVE);
    openAdd();
    await pick('80 Ruthven');
    expect(document.activeElement).toBe(screen.getByLabelText('Mobile number'));
    answer({ kind: 'out', region: 'QLD' });
    await waitFor(() => expect(document.activeElement).toBe(button('Choose another address')));
  });

  it('never sends the address chosen before on Enter in the list search', () => {
    renderCheckout(SAMPLE_CHECKOUT, { addresses: book(8) });
    fireEvent.click(button('Change'));
    const search = screen.getByLabelText('Search your addresses');
    fireEvent.change(search, { target: { value: 'Person3' } });
    // False: the browser's own answer to Enter, sending the form, is prevented.
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
  });
});

it('leaves a typed address alone when the map is tapped', async () => {
  renderCheckout(LIVE);
  openAdd();
  fireEvent.click(button('Enter address manually'));
  type('Street address', '1 Own Street');
  const map = await screen.findByTestId('map');
  expect(map.dataset['pin']).toBe('none');
  fireEvent.click(map, { clientX: 10, clientY: 10 });
  expect(screen.getByLabelText('Street address')).toHaveProperty('value', '1 Own Street');
  expect(screen.getByText('Filled in from your postcode.')).toBeTruthy();
});

describe('a buyer with saved addresses', () => {
  it('looks nothing up for a map that is not there, and does not speak of one', () => {
    renderCheckout(
      { ...LIVE, locator: { ...SAMPLE_DELIVERY_LOCATOR, live: true } },
      { addresses: book(2) },
    );
    fireEvent.click(button('Change'));
    expect(screen.getByRole('dialog').classList.contains('nomap')).toBe(true);
    expect(requests('places')).toHaveLength(0);
    expect(screen.queryByText(/\bmap\b|\bpin\b/i)).toBeNull();
  });

  it('shows the chosen address on the map with one search each, and still offers one not found', async () => {
    routes.places = () =>
      Response.json({
        places: asked.at(-1)!.body.includes('2 Example') ? [] : [place('1 Example Street')],
      });
    renderCheckout(LIVE, { addresses: book(2) });
    fireEvent.click(button('Change'));
    const pin = () => screen.getByTestId('map').dataset['pin'];
    // The pin only shows the place here.
    await waitFor(() => expect(pin()).toBe('view'));
    fireEvent.click(screen.getByTestId('map'), { clientX: 10, clientY: 10 });
    expect(screen.getByRole('dialog', { name: 'Choose a delivery address' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Person1/ }));
    expect(await screen.findByText(/^We could not show this address on the map/)).toBeTruthy();
    expect(pin()).toBe('none');
    fireEvent.click(screen.getByRole('radio', { name: /Person0/ }));
    expect(requests('places')).toHaveLength(2);
    fireEvent.click(screen.getByRole('radio', { name: /Person1/ }));
    fireEvent.click(button('Deliver here'));
    expect(within(section()).getByText('Person1 Tester')).toBeTruthy();
  });

  it('adds one in the same modal and goes back to the list with what was typed kept', async () => {
    renderCheckout(SAMPLE_CHECKOUT, { addresses: book(2) });
    fireEvent.click(button('Change'));
    fireEvent.click(button('Add a new address'));
    await pick('12 example');
    type('Mobile number', '0400 111 222');
    fireEvent.click(button('Back to my addresses'));
    fireEvent.click(button('Add a new address'));
    expect(screen.getByLabelText('Mobile number')).toHaveProperty('value', '0400 111 222');
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(section()).getByText('12 Example Street, Kedron QLD 4031')).toBeTruthy();
    expect(within(section()).getByText(/^You have 3 saved addresses/)).toBeTruthy();
  });

  it('closes the suggestions on Escape first, then goes back to the list, then closes', async () => {
    renderCheckout(SAMPLE_CHECKOUT, { addresses: book(2) });
    fireEvent.click(button('Change'));
    fireEvent.click(button('Add a new address'));
    const search = screen.getByRole('combobox', { name: 'Search your address' });
    fireEvent.change(search, { target: { value: 'example' } });
    await screen.findAllByRole('option');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Choose a delivery address' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
  });
});

describe('a right-to-left page', () => {
  it('keeps an English address in its own order everywhere', async () => {
    renderCheckout(SAMPLE_CHECKOUT, { locale: 'fa' });
    openAdd();
    const search = screen.getByRole('combobox', { name: 'Search your address' });
    expect(search.getAttribute('dir')).toBeNull();
    fireEvent.change(search, { target: { value: '12 example' } });
    const option = (await screen.findAllByRole('option'))[0]!;
    expect(option.textContent).toBe('\u206812 Example Street\u2069\u2068Kedron QLD 4031\u2069');
    expect(search.getAttribute('dir')).toBe('auto');
    act(() => fireEvent.click(option) as unknown as void);
    expect(screen.getByText('\u206812 Example Street\u2069')).toBeTruthy();
    expect(screen.getByLabelText('Full name').getAttribute('dir')).toBe('auto');
  });
});

describe('the new address', () => {
  it('writes the unit before the street', () => {
    expect(withUnit('', ' 12 Example Street ')).toBe('12 Example Street');
    expect(withUnit('3', '12 Example Street')).toBe('3/12 Example Street');
    expect(withUnit('4b', '12 Example Street')).toBe('4b/12 Example Street');
    expect(withUnit('Level 2', '12 Example Street')).toBe('Level 2, 12 Example Street');
  });

  it('keeps only an answer for the same address, or the text the buyer corrected', () => {
    const seen = place('12 Gympie Road');
    expect(storable(seen, '12 gympie road', place('12 Gympie Road'))).toEqual({
      street: '12 Gympie Road',
      suburb: 'Kedron',
      region: 'QLD',
    });
    expect(storable(seen, '12 Gympie Road', place('120 Gympie Road'))).toBeNull();
    expect(storable(seen, '12A Gympie Road', place('12 Gympie Road'))?.street).toBe(
      '12A Gympie Road',
    );
    expect(storable(seen, '12A Gympie Road', place('12 Gympie Road', 'X', '4000'))).toBeNull();
    expect(storable(seen, '12 Gympie Road', null)).toBeNull();
  });

  it('names the missing fields in page order', () => {
    expect(missingFields({ ...emptyAddress('Alex'), step: 'manual' })).toEqual([
      'street',
      'suburb',
      'postcode',
      'name',
      'phone',
    ]);
  });
});
