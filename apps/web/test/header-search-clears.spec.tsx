// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';

const place = vi.hoisted(() => ({ path: '/', q: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => place.path,
  useSearchParams: () => new URLSearchParams(place.q ? { q: place.q } : {}),
}));

const tree = () => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCart={{}}>
      <Header delivery={{ label: 'Brisbane 4000' }} />
    </StoreProvider>
  </NextIntlClientProvider>
);
const box = () => screen.getByRole('combobox') as HTMLInputElement;

beforeEach(() => {
  place.path = '/';
  place.q = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('header search box across pages', () => {
  it('is empty on another page after words were typed on Home', () => {
    const view = render(tree());
    fireEvent.change(box(), { target: { value: 'mea' } });
    expect(box().value).toBe('mea');
    place.path = '/p/p1';
    view.rerender(tree());
    expect(box().value).toBe('');
    place.path = '/';
    view.rerender(tree());
    expect(box().value).toBe('');
  });

  it('keeps the searched words on the results page and empties on Home', () => {
    place.path = '/search';
    place.q = 'mea';
    const view = render(tree());
    expect(box().value).toBe('mea');
    place.path = '/';
    place.q = '';
    view.rerender(tree());
    expect(box().value).toBe('');
  });
});
