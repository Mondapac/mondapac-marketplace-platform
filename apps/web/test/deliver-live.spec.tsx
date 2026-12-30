// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { DeliverModal } from '../src/delivery/deliver-modal.tsx';
import { SEARCH_PAUSE_MS, SearchProblem, liveLookup } from '../src/delivery/lookup.ts';
import {
  PREFILL_TTL_MS,
  takeAddressPrefill,
  writeAddressPrefill,
} from '../src/delivery/address-prefill.ts';
import { clientKey, fixedWindowLimiter } from '../src/delivery/rate-limit.ts';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_DELIVERY_LOCATOR as SOURCE } from '../src/storefront/sample-delivery.ts';
import type {
  CheckoutCustomer,
  DeliveryAreaAnswer,
  SavedAddress,
} from '../src/storefront/types.ts';

const { deliveryAreaFor, push } = vi.hoisted(() => ({
  deliveryAreaFor: vi.fn<(postcode: string) => Promise<DeliveryAreaAnswer>>(),
  push: vi.fn<(href: string) => void>(),
}));
vi.mock('../src/checkout/actions.ts', () => ({ deliveryAreaFor }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push, replace: () => undefined, refresh: () => undefined }),
}));

/** A street address as the API's search answers it. */
const found = (id: string, street: string, suburb: string, postcode: string) => ({
  id,
  street,
  suburb,
  region: 'QLD',
  postcode,
  point: { lat: -27.4, lng: 153.03 },
});

/** What the browser asked, call by call: the path, and the body of a POST. */
const askedOf = (calls: readonly (readonly unknown[])[]) =>
  calls.map(([url, init]) => {
    const { body } = (init ?? {}) as { readonly body?: string };
    return [url, ...(body === undefined ? [] : [JSON.parse(body) as unknown])];
  });

describe('rate limit', () => {
  it('allows the limit per key per window, then refuses until the next window', () => {
    let now = 0;
    const limiter = fixedWindowLimiter(2, 1000, { now: () => now });
    expect([limiter.take('a'), limiter.take('a'), limiter.take('a'), limiter.take('b')]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    now = 1000;
    expect(limiter.take('a')).toBe(true);
  });

  it('puts new keys in one shared bucket once the table is full, without locking out known keys', () => {
    const limiter = fixedWindowLimiter(2, 1000, { maxKeys: 2, now: () => 0 });
    expect([limiter.take('a'), limiter.take('b')]).toEqual([true, true]);
    // c and d share the overflow bucket of 2.
    expect([limiter.take('c'), limiter.take('d'), limiter.take('e')]).toEqual([true, true, false]);
    expect(limiter.take('a')).toBe(true);
  });

  it('caps all keys together per window and reports it', () => {
    let now = 0;
    const onTotalSpent = vi.fn();
    const limiter = fixedWindowLimiter(5, 1000, { total: 3, now: () => now, onTotalSpent });
    expect(['a', 'b', 'c', 'd', 'e'].map((key) => limiter.take(key))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(onTotalSpent).toHaveBeenCalledTimes(1);
    now = 1000;
    expect(limiter.take('d')).toBe(true);
  });

  it('counts IPv6 clients by their /64 and IPv4 by address', () => {
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:db8::5')).toBe('2001:db8:0:0::/64');
    expect(clientKey('203.0.113.9')).toBe('203.0.113.9');
    expect(clientKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(clientKey('::FFFF:198.51.100.1')).toBe('198.51.100.1');
    expect(clientKey('64:ff9b::203.0.113.9')).toBe('64:ff9b:0:0::/64');
    expect(clientKey('2001:db8:1:2::203.0.113.9')).toBe('2001:db8:1:2::/64');
    expect(clientKey('unknown')).toBe('unknown');
  });
});

describe('live lookup in the browser', () => {
  const browserFetch = vi.fn<typeof fetch>();
  const lookup = () => liveLookup({ area: deliveryAreaFor });
  beforeEach(() => {
    browserFetch.mockReset();
    deliveryAreaFor.mockReset();
    vi.stubGlobal('fetch', browserFetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('asks once per typing pause, for the last text only', async () => {
    vi.useFakeTimers();
    browserFetch.mockResolvedValue(
      Response.json({
        places: [found('m1', '12 Example Street', 'Kedron', '4031')],
      }),
    );
    const live = lookup();
    void live.search('12 Ex');
    const last = live.search('12 Example', { lat: -27.46981, lng: 153.02512 });
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect((await last).map((p) => p.street)).toEqual(['12 Example Street']);
    expect(browserFetch).toHaveBeenCalledTimes(1);
    // In the body: an address never lands in an access log. The pin only to about 1 km.
    expect(askedOf(browserFetch.mock.calls)).toEqual([
      [
        '/api/shipping/address-search/places',
        { q: '12 Example', near: { lat: -27.47, lng: 153.03 } },
      ],
    ]);
  });

  it('says why a search has no list: throttled or failed', async () => {
    vi.useFakeTimers();
    const live = lookup();
    browserFetch.mockResolvedValueOnce(new Response('', { status: 429 }));
    const throttled = live.search('12 Example');
    const caught = throttled.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect(await caught).toEqual(new SearchProblem('throttled'));
    browserFetch.mockResolvedValueOnce(new Response('', { status: 503 }));
    const failed = live
      .search('12 Example')
      .catch((error: unknown) => (error as SearchProblem).kind);
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    expect(await failed).toBe('failed');
  });

  it('reads a failed or malformed reverse answer as no result', async () => {
    browserFetch.mockResolvedValueOnce(new Response('', { status: 429 }));
    expect(await lookup().suburbAt({ lat: -27.4, lng: 153 })).toBeNull();
    browserFetch.mockResolvedValueOnce(Response.json({ place: { id: 1 } }));
    expect(await lookup().suburbAt({ lat: -27.4, lng: 153 })).toBeNull();
    browserFetch.mockRejectedValueOnce(new TypeError('offline'));
    expect(await lookup().suburbAt({ lat: -27.4, lng: 153 })).toBeNull();
  });

  it('finds the suburb kept in this browser without its street', async () => {
    browserFetch.mockResolvedValue(
      Response.json({
        places: [
          found('m1', '1 A St', 'Kedron Park', '4030'),
          found('m2', '2 B St', 'Kedron', '4031'),
        ],
      }),
    );
    const place = await lookup().locate({ suburb: 'Kedron', postcode: '4031' });
    expect(place).toMatchObject({ suburb: 'Kedron', postcode: '4031', street: '' });
  });

  it('turns the API delivery-area answer into yes, no or unknown', async () => {
    const live = lookup();
    deliveryAreaFor.mockResolvedValueOnce({ kind: 'in', region: 'QLD' });
    expect(await live.delivers('4031')).toBe(true);
    deliveryAreaFor.mockResolvedValueOnce({ kind: 'out', region: 'QLD' });
    expect(await live.delivers('4350')).toBe(false);
    deliveryAreaFor.mockResolvedValueOnce({ kind: 'off' });
    expect(await live.delivers('4031')).toBeNull();
    deliveryAreaFor.mockRejectedValueOnce(new Error('down'));
    expect(await live.delivers('4031')).toBeNull();
  });
});

describe('Deliver to modal with the live lookup', () => {
  const browserFetch = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    browserFetch.mockReset();
    deliveryAreaFor.mockReset();
    vi.stubGlobal('fetch', browserFetch);
    document.cookie = 'sf-deliver-to=; Max-Age=0; Path=/';
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    Element.prototype.getClientRects = function () {
      return [{}] as unknown as DOMRectList;
    };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function pickAddress(suburb: string, postcode: string, source = SOURCE) {
    browserFetch.mockResolvedValue(
      Response.json({ places: [found('m1', '9 Real Street', suburb, postcode)] }),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider initialDeliverTo={null}>
          <Header delivery={{ label: 'Brisbane 4000' }} />
          <DeliverModal source={{ ...source, live: true }} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Delivery area/ }));
      return Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
        target: { value: '9 Real' },
      });
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });
    await act(() => {
      fireEvent.click(screen.getByRole('option', { name: new RegExp(suburb) }));
      return Promise.resolve();
    });
  }

  it('confirms an address the API delivers to, keeping only suburb and postcode', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    await pickAddress('Kedron', '4031');
    expect(deliveryAreaFor).toHaveBeenCalledWith('4031');
    expect(screen.getByText('We deliver to this area')).toBeTruthy();
    expect(screen.getByText(/come from Mapbox/)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Confirm location' });
    expect(confirm.getAttribute('aria-disabled')).toBe('false');
    await act(() => {
      fireEvent.click(confirm);
      return Promise.resolve();
    });
    expect(document.cookie).toContain('sf-deliver-to=Kedron|4031');
    expect(screen.getByRole('button', { name: /^Delivery area/ }).textContent).toContain(
      'Kedron 4031',
    );
  });

  it('refuses an address the API does not deliver to, even inside the preview boundary', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'out', region: 'QLD' });
    await pickAddress('Kedron', '4031');
    expect(document.querySelector('.lmst.no')?.textContent).toMatch(/We do not deliver here yet/);
    expect(
      screen.getByRole('button', { name: 'Confirm location' }).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('waits for the answer before Confirm works', async () => {
    deliveryAreaFor.mockReturnValue(new Promise(() => undefined));
    await pickAddress('Kedron', '4031');
    const confirm = screen.getByRole('button', { name: 'Confirm location' });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    // A neutral status, not the boundary preview's "We deliver to this area".
    expect(screen.getByText('Checking delivery to this area')).toBeTruthy();
    expect(screen.queryByText('We deliver to this area')).toBeNull();
    expect(confirm.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('keeps the preview but says so when the API could not answer', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'failed' });
    await pickAddress('Kedron', '4031');
    expect(
      screen.getByText('We could not confirm this area. Checkout will check again.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Confirm location' }).getAttribute('aria-disabled'),
    ).toBe('false');
  });

  async function typeLive(value: string) {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider initialDeliverTo={null}>
          <Header delivery={{ label: 'Brisbane 4000' }} />
          <DeliverModal source={{ ...SOURCE, live: true }} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Delivery area/ }));
      return Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
        target: { value },
      });
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });
  }

  it('asks for 3 characters before searching', async () => {
    await typeLive('12');
    expect(screen.getByText('Keep typing: enter at least 3 characters.')).toBeTruthy();
    expect(browserFetch).not.toHaveBeenCalled();
  });

  it('tells a failed or throttled search apart from no match', async () => {
    browserFetch.mockResolvedValue(new Response('', { status: 429 }));
    await typeLive('12 Example');
    expect(screen.getByText('Too many searches. Wait a minute, then try again.')).toBeTruthy();
    expect(
      screen.queryByText('No match. Try the street and suburb, or a 4-digit postcode.'),
    ).toBeNull();
  });

  it('says when the search service failed', async () => {
    browserFetch.mockResolvedValue(new Response('', { status: 503 }));
    await typeLive('12 Example');
    expect(
      screen.getByText('We could not search addresses just now. Please try again in a moment.'),
    ).toBeTruthy();
  });
  it('says it is searching while the answer is on its way, and marks the list busy', async () => {
    let answer: (value: Response) => void = () => undefined;
    browserFetch.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    await typeLive('12 Example');
    const box = screen.getByRole('combobox', { name: 'Search your address' });
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(box.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      answer(Response.json({ places: [] }));
      await Promise.resolve();
    });
    await act(() => Promise.resolve());
    expect(screen.queryByText('Searching…')).toBeNull();
    expect(box.getAttribute('aria-busy')).toBeNull();
    expect(
      screen.getByText('No match. Try the street and suburb, or a 4-digit postcode.'),
    ).toBeTruthy();
  });

  it('says it could not check, never "no", for a place only the API could answer for', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'failed' });
    // No outline either (its read fails too), so nothing says the place is inside or outside.
    await pickAddress('Kedron', '4031', { ...SOURCE, area: { name: null, boundary: [] } });
    expect(
      screen.getAllByText(/We could not check delivery to this area just now/).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/We do not deliver/)).toBeNull();
    // Confirm does not take the place; it asks again.
    const confirm = screen.getByRole('button', { name: 'Confirm location' });
    expect(confirm.getAttribute('aria-disabled')).toBe('false');
    const asked = deliveryAreaFor.mock.calls.length;
    const press = () =>
      act(async () => {
        fireEvent.click(confirm);
        await vi.advanceTimersByTimeAsync(0);
      });
    await press();
    expect(deliveryAreaFor.mock.calls.length).toBe(asked + 1);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(document.cookie).not.toContain('sf-deliver-to=Kedron');
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    await press();
    expect(screen.getByText('We deliver to this area')).toBeTruthy();
    await press();
    expect(document.cookie).toContain('sf-deliver-to=Kedron|4031');
  });

  it('names no area in a "no" when the open areas are not known', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'out', region: 'QLD' });
    await pickAddress('Kedron', '4031', { ...SOURCE, area: { name: null, boundary: [] } });
    expect(document.querySelector('.lmst.no')?.textContent).toBe('We do not deliver here yet.');
  });

  it('announces the settled pick once, not the whole summary box', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    await pickAddress('Kedron', '4031');
    const dialog = screen.getByRole('dialog', { name: 'Choose where to deliver' });
    expect(dialog.querySelector('.lmsel')?.getAttribute('aria-live')).toBeNull();
    const announced = [...dialog.querySelectorAll('[role="status"]')].map((el) => el.textContent);
    expect(announced).toContain('9 Real Street, Kedron QLD 4031. We deliver to this area');
  });

  const customer = (addresses: readonly SavedAddress[] = []): CheckoutCustomer => ({
    firstName: 'Sara',
    fullName: 'Sara Ahmadi',
    email: 'sara@example.test',
    addresses,
  });

  async function openSignedIn(addresses: readonly SavedAddress[] = []) {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider initialDeliverTo={null} initialCustomer={customer(addresses)}>
          <Header delivery={{ label: 'Brisbane 4000' }} />
          <DeliverModal source={{ ...SOURCE, live: true }} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await act(() => {
      fireEvent.click(screen.getByRole('button', { name: /^Delivery area/ }));
      return Promise.resolve();
    });
  }

  it('saves a searched street address through one permanent answer, then opens the Add form', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    push.mockReset();
    sessionStorage.clear();
    await openSignedIn();
    browserFetch.mockResolvedValue(
      Response.json({ places: [found('m1', '9 Real Street', 'Kedron', '4031')] }),
    );
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
        target: { value: '9 Real' },
      });
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });
    await act(() => {
      fireEvent.click(screen.getByRole('option', { name: /Kedron/ }));
      return Promise.resolve();
    });
    browserFetch.mockImplementation((url) =>
      Promise.resolve(
        url === '/api/identity/customer/session'
          ? Response.json({ email: 'sara@example.com', csrfToken: 'token' })
          : Response.json({ place: found('p1', '9 Real Street', 'Kedron', '4031') }),
      ),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add to my addresses…' }));
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(push).toHaveBeenCalled());
    expect(askedOf(browserFetch.mock.calls).at(-1)).toEqual([
      '/api/shipping/address-search/keep',
      { q: '9 Real Street, Kedron QLD 4031' },
    ]);
    expect(push).toHaveBeenCalledWith('/account/addresses');
    expect(screen.queryByText('Opening…')).toBeNull();
    expect(takeAddressPrefill()).toEqual({
      street: '9 Real Street',
      suburb: 'Kedron',
      postcode: '4031',
    });
    // Read once: nothing waits for the next visit.
    expect(takeAddressPrefill()).toBeNull();
  });

  it('says so when the address could not be prepared, and offers no save to a guest', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    push.mockReset();
    await pickAddress('Kedron', '4031');
    expect(screen.queryByRole('button', { name: 'Add to my addresses…' })).toBeNull();
    cleanup();
    await openSignedIn();
    browserFetch.mockResolvedValue(
      Response.json({ places: [found('m1', '9 Real Street', 'Kedron', '4031')] }),
    );
    await act(async () => {
      fireEvent.change(screen.getByRole('combobox', { name: 'Search your address' }), {
        target: { value: '9 Real' },
      });
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });
    await act(() => {
      fireEvent.click(screen.getByRole('option', { name: /Kedron/ }));
      return Promise.resolve();
    });
    browserFetch.mockResolvedValue(new Response('', { status: 429 }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add to my addresses…' }));
      await Promise.resolve();
    });
    await act(() => Promise.resolve());
    expect(screen.getByRole('alert').textContent).toContain(
      'We could not prepare this address just now',
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('shows a saved address that could not be found under the saved addresses', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    await openSignedIn([
      {
        id: 'a1',
        firstName: 'Sara',
        lastName: 'Ahmadi',
        street: '1 Lost Lane',
        line2: null,
        suburb: 'Kedron',
        region: 'QLD',
        postcode: '4031',
        phone: '0400000000',
        deliveryNotes: null,
        isDefault: true,
      },
    ]);
    browserFetch.mockResolvedValue(new Response('', { status: 503 }));
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /1 Lost Lane/ }));
      await vi.advanceTimersByTimeAsync(SEARCH_PAUSE_MS);
    });
    const group = screen.getByRole('group', { name: 'Your saved addresses' });
    expect(group.querySelector('[role="alert"]')?.textContent).toContain(
      'We could not find this address just now',
    );
    // Not the search box's message.
    expect(screen.queryByText(/We could not search addresses just now/)).toBeNull();
  });

  it('marks a suburb row, hints at the street after picking it, and ranks only by a pin the buyer set', async () => {
    deliveryAreaFor.mockResolvedValue({ kind: 'in', region: 'QLD' });
    browserFetch.mockResolvedValue(
      Response.json({
        places: [
          {
            id: '4122:Mount Gravatt',
            street: '',
            suburb: 'Mount Gravatt',
            region: 'QLD',
            postcode: '4122',
            point: { lat: -27.5424, lng: 153.0727 },
          },
        ],
      }),
    );
    await typeLive('Mt Gravatt');
    // The start pin is the sample area's: no near is sent.
    expect(askedOf(browserFetch.mock.calls)[0]).toEqual([
      '/api/shipping/address-search/places',
      { q: 'Mt Gravatt' },
    ]);
    expect(screen.getByText('Suburb · QLD 4122')).toBeTruthy();
    await act(() => {
      fireEvent.click(screen.getByRole('option', { name: /Mount Gravatt/ }));
      return Promise.resolve();
    });
    expect(screen.getByText('Search your street to set the exact address.')).toBeTruthy();
  });
});

describe('the address hand-over', () => {
  it('is dropped after ten minutes, so a later buyer on the tab never sees it', () => {
    writeAddressPrefill({ street: '1 A St', suburb: 'Kedron', postcode: '4031' }, 1_000);
    expect(takeAddressPrefill(1_000 + PREFILL_TTL_MS + 1)).toBeNull();
    writeAddressPrefill({ street: '1 A St', suburb: 'Kedron', postcode: '4031' }, 1_000);
    expect(takeAddressPrefill(1_000 + PREFILL_TTL_MS)).toEqual({
      street: '1 A St',
      suburb: 'Kedron',
      postcode: '4031',
    });
  });
});
