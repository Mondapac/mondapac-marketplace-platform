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
    ['/analytics/seller-map', undefined],
    ['/sign-in', undefined],
  ])('on %s a kept postcode is %s', (pathname, kept) => {
    nav.pathname = pathname;
    keepPostcode('Z1A');
    render(<ForgetKeptPostcode />);
    expect(takePostcode()).toBe(kept);
  });

  it('drops it when the page comes back from the memory of the browser, and after a minute', () => {
    nav.pathname = '/analytics/seller-map';
    render(<ForgetKeptPostcode />);
    keepPostcode('Z1A');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(window.sessionStorage).toHaveLength(0);
    vi.useFakeTimers();
    keepPostcode('Z1A');
    expect(window.sessionStorage).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    vi.useRealTimers();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it('knows the page whose document may reach Mapbox', () => {
    expect(onSellerMap()).toBe(false);
    window.history.replaceState(null, '', '/analytics/seller-map?period=30d');
    expect(onSellerMap()).toBe(true);
  });
});
