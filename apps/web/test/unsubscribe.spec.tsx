// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { unsubscribeByLink } from '../src/email/unsubscribe-actions.ts';
import { checkUnsubscribeLink, unsubscribe } from '../src/email/unsubscribe-source.ts';
import { Unsubscribe } from '../src/email/unsubscribe.tsx';
import type * as StorefrontConfig from '../src/storefront/config.ts';

// The page a marketing mail's unsubscribe link opens (marketing plan PR 5.1): opening it changes
// nothing, the button withdraws, and the token goes only to the API of the host's own Market.

const TOKEN = `u1.01990000-0000-7000-8000-0000000000a1.${'A'.repeat(43)}`;

interface World {
  host: string;
  config: unknown;
  calls: { url: string; method: string; market: string | null }[];
  answer: { status: number; body: unknown };
}
const world = vi.hoisted((): World => ({
  host: 'shop.localhost:3003',
  config: null,
  calls: [],
  answer: { status: 200, body: {} },
}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: world.host })),
}));
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<typeof StorefrontConfig>()),
  storefrontApiConfig: () => world.config,
}));
vi.mock('../src/email/unsubscribe-actions.ts', { spy: true });

beforeEach(async () => {
  const { parseStorefrontApiConfig } = await import('../src/storefront/config.ts');
  world.host = 'shop.localhost:3003';
  world.config = parseStorefrontApiConfig({
    API_BASE_URL: 'http://127.0.0.1:3000',
    STOREFRONT_HOSTS: 'http://shop.localhost:3003=AU,http://zz.localhost:3003=ZZ',
  });
  world.calls = [];
  world.answer = { status: 200, body: {} };
  vi.stubGlobal('fetch', (url: string | URL, init: RequestInit = {}) => {
    world.calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      market: new Headers(init.headers).get('x-market-id'),
    });
    return Promise.resolve(Response.json(world.answer.body, { status: world.answer.status }));
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = (link: 'ok' | 'invalid' | 'failed') =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Unsubscribe token={TOKEN} link={link} />
    </NextIntlClientProvider>,
  );
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Unsubscribe' }));

describe('the calls to the API', () => {
  it.each([
    ['shop.localhost:3003', 'AU'],
    ['zz.localhost:3003', 'ZZ'],
  ])('checks with a GET and withdraws with a POST, in the Market of %s', async (host, market) => {
    world.host = host;
    expect(await checkUnsubscribeLink(TOKEN)).toBe('ok');
    expect(await unsubscribe(TOKEN)).toBe('ok');
    const url = `http://127.0.0.1:3000/notifications/unsubscribe/${market}?token=${TOKEN}`;
    expect(world.calls).toEqual([
      { url, method: 'GET', market },
      { url, method: 'POST', market },
    ]);
  });

  it('tells a refused link from an API that could not say', async () => {
    world.answer = { status: 400, body: { code: 'notifications.unsubscribe-link-invalid' } };
    expect(await unsubscribe(TOKEN)).toBe('invalid');
    for (const status of [429, 500, 503]) {
      world.answer = { status, body: {} };
      expect(await unsubscribe(TOKEN)).toBe('failed');
    }
  });

  it('never logs the token', async () => {
    world.answer = { status: 500, body: {} };
    await unsubscribe(TOKEN);
    expect(vi.mocked(console.log).mock.calls.length).toBeGreaterThan(0);
    expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain(TOKEN);
  });

  it.each([undefined, '', ['a', 'b'], 'u1.x', `${TOKEN}&a=1`, `../${TOKEN}`])(
    'sends nothing for the malformed token %j',
    async (token) => {
      expect(await checkUnsubscribeLink(token)).toBe('invalid');
      expect(await unsubscribe(token)).toBe('invalid');
      expect(world.calls).toEqual([]);
    },
  );
});

describe('the page', () => {
  it('stops nothing until the button is pressed, then says so and moves the focus', async () => {
    vi.mocked(unsubscribeByLink).mockResolvedValue('ok');
    show('ok');
    expect(screen.getByRole('heading', { name: 'Stop marketing emails' })).toBeTruthy();
    expect(unsubscribeByLink).not.toHaveBeenCalled();
    press();
    const done = await screen.findByRole('heading', { name: 'You are unsubscribed' });
    expect(document.activeElement).toBe(done);
    const form = vi.mocked(unsubscribeByLink).mock.calls[0]![1];
    expect(form.get('token')).toBe(TOKEN);
    expect(screen.getByRole('link', { name: 'Go to settings' }).getAttribute('href')).toBe(
      '/account/settings',
    );
  });

  it('offers no button on a link that does not work', () => {
    show('invalid');
    expect(screen.getByRole('heading', { name: 'This link does not work' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('still offers the button when the link could not be checked', () => {
    show('failed');
    expect(screen.getByText(/could not check your link/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unsubscribe' })).toBeTruthy();
  });

  it('keeps the button after a failure, to try again', async () => {
    vi.mocked(unsubscribeByLink).mockResolvedValue('failed');
    show('ok');
    press();
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not unsubscribe you/);
    expect(screen.getByRole('button', { name: 'Unsubscribe' })).toBeTruthy();
  });
});
