import { describe, expect, it } from 'vitest';
import { config } from './proxy.ts';

// The portal proxy sets the nonce and the security headers of PAGES. It must not run for the BFF
// relay: for each request it matches, Next buffers the body before the relay's own cap
// (Hassan I-585-5 on the admin panel).

const matches = (path: string): boolean => {
  const source = config.matcher[0]?.source;
  if (source === undefined) throw new Error('no matcher');
  return new RegExp(`^${source}$`).test(path);
};

describe('proxy matcher', () => {
  it('covers pages', () => {
    for (const path of ['/', '/sign-in', '/sign-in?notice=session-ended', '/session-ended']) {
      expect(matches(path)).toBe(true);
    }
  });

  it('leaves the BFF relay and the static assets out', () => {
    for (const path of [
      '/api/identity/agent/sign-in',
      '/api/identity/agent/session',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/favicon.ico',
    ]) {
      expect(matches(path)).toBe(false);
    }
  });
});
