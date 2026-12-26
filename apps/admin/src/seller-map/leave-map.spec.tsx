// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

import { keepPostcode, takePostcode } from '../sellers/seller-map-filters.ts';
import { ForgetKeptPostcode, onSellerMap } from './leave-map.tsx';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('leaving the seller map', () => {
  it.each([
    ['/orders', undefined],
    ['/sellers/s-1', undefined],
    ['/sellers', 'Z1A'],
    ['/analytics/seller-map', 'Z1A'],
  ])('on %s a kept postcode is %s', (pathname, kept) => {
    nav.pathname = pathname;
    keepPostcode('Z1A');
    render(<ForgetKeptPostcode />);
    expect(takePostcode()).toBe(kept);
  });

  it('knows the page whose document may reach Mapbox', () => {
    expect(onSellerMap()).toBe(false);
    window.history.replaceState(null, '', '/analytics/seller-map?period=30d');
    expect(onSellerMap()).toBe(true);
  });
});
