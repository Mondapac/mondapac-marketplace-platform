// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const csrf = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('../src/account/customer-api.ts', () => ({
  currentCsrfToken: () => Promise.resolve(csrf.token),
}));

const { ProductViewRecorder } = await import('../src/product/product-view-recorder.tsx');

const PRODUCT = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const ON = { personalization: true, analytics: false };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  csrf.token = null;
});

describe('product view recorder', () => {
  it('reports the view once through the relay, with the CSRF token when signed in', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response('{"recorded":true}')));
    vi.stubGlobal('fetch', fetchSpy);
    csrf.token = 'tok';
    const { rerender } = render(<ProductViewRecorder productId={PRODUCT} consent={ON} />);
    rerender(<ProductViewRecorder productId={PRODUCT} consent={ON} />);
    await settle();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [path, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/engagement/events');
    expect(init.headers).toMatchObject({ 'x-csrf-token': 'tok' });
  });

  it('sends nothing with Global Privacy Control on, and draws nothing', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response('{}')));
    vi.stubGlobal('fetch', fetchSpy);
    Object.defineProperty(window.navigator, 'globalPrivacyControl', {
      value: true,
      configurable: true,
    });
    const { container } = render(<ProductViewRecorder productId={PRODUCT} consent={ON} />);
    await settle();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
    Object.defineProperty(window.navigator, 'globalPrivacyControl', {
      value: undefined,
      configurable: true,
    });
  });
});
