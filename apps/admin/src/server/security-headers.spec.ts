import { describe, expect, it } from 'vitest';
import {
  contentSecurityPolicy,
  emailImageSource,
  previewFrameSource,
  securityHeaders,
} from './security-headers.ts';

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
      'https://*.shop.example',
      'http://*.localhost',
      '*',
      'nope',
    ]) {
      expect(previewFrameSource('/content', bad)).toBeNull();
    }
  });

  it('shows pictures of the buyer site only on the Emails pages (preview of an email)', () => {
    const origin = 'https://shop.example';
    expect(contentSecurityPolicy('n', false)).toContain("img-src 'self' data:;");
    const policy = (source: string | null) =>
      securityHeaders('n', false, null, false, source)['content-security-policy']!;
    expect(policy(origin)).toContain(`img-src 'self' data: ${origin};`);
    // Nothing else of the page opens with it: no script, no frame, no connection.
    expect(policy(origin).replace(` ${origin}`, '')).toBe(policy(null));
    expect(emailImageSource('/settings/emails', origin)).toBe(origin);
    expect(emailImageSource('/settings/emails/ordering.order.confirmation', origin)).toBe(origin);
    expect(emailImageSource('/settings/emailsx', origin)).toBeNull();
    expect(emailImageSource('/content', origin)).toBeNull();
    expect(emailImageSource('/settings/emails', 'http://shop.example')).toBeNull();
    expect(emailImageSource('/settings/emails', undefined)).toBeNull();
    // A wildcard would let every host under it send pictures.
    expect(emailImageSource('/settings/emails', 'https://*.example')).toBeNull();
  });
});
