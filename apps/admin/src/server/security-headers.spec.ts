import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, previewFrameSource, securityHeaders } from './security-headers.ts';

describe('security headers', () => {
  it('uses the nonce and no unsafe-eval in production', () => {
    const csp = contentSecurityPolicy('abc', false);
    expect(csp).toContain("'nonce-abc'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('allows eval only in development', () => {
    expect(contentSecurityPolicy('abc', true)).toContain('unsafe-eval');
  });

  it('reaches Mapbox only when asked, and only for connections', () => {
    const directives = (csp: string) =>
      new Map(csp.split('; ').map((one) => [one.split(' ')[0], one] as const));
    const off = directives(contentSecurityPolicy('n', false));
    expect(off.get('connect-src')).toBe("connect-src 'self'");
    expect([...off.values()].join()).not.toContain('mapbox');
    const on = directives(contentSecurityPolicy('n', false, null, true));
    expect(on.get('connect-src')).toBe(
      "connect-src 'self' https://api.mapbox.com https://events.mapbox.com",
    );
    for (const [name, value] of on) {
      if (name !== 'connect-src') expect(value).toBe(off.get(name));
      expect(value).not.toContain('blob:');
    }
    expect(on.get('worker-src')).toBe("worker-src 'self'");
    expect(securityHeaders('n', false, null, true)['content-security-policy']).toContain('mapbox');
  });

  it('sends HSTS only outside development', () => {
    expect(securityHeaders('n', false)['strict-transport-security']).toBeDefined();
    expect(securityHeaders('n', true)['strict-transport-security']).toBeUndefined();
  });

  it('lets a frame load only the buyer site, only on the Content pages (page preview)', () => {
    expect(contentSecurityPolicy('n', false)).not.toContain('frame-src');
    expect(contentSecurityPolicy('n', false, 'https://shop.example')).toContain(
      'frame-src https://shop.example;',
    );
    expect(
      securityHeaders('n', false, 'https://shop.example')['content-security-policy'],
    ).toContain("frame-ancestors 'none'");
    const origin = 'https://shop.example';
    expect(previewFrameSource('/content', origin)).toBe(origin);
    expect(previewFrameSource('/content/pages/home', origin)).toBe(origin);
    expect(previewFrameSource('/contentx', origin)).toBeNull();
    expect(previewFrameSource('/catalog/brands', origin)).toBeNull();
    expect(previewFrameSource('/content', 'http://storefront.localhost:3003')).toBe(
      'http://storefront.localhost:3003',
    );
    for (const bad of [
      undefined,
      '',
      'http://shop.example',
      'https://shop.example/x',
      '*',
      'nope',
    ]) {
      expect(previewFrameSource('/content', bad)).toBeNull();
    }
  });
});
