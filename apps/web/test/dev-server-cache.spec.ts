import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config.ts';

// With Turbopack's cache kept between two runs of `next dev`, a restart on changed code can leave the
// dev server reloading every open page in a loop (Next.js 16.4, github.com/vercel/next.js/issues/100267).

describe('the dev server keeps no Turbopack cache between runs', () => {
  it('in the buyer site', () => {
    expect(nextConfig.experimental?.turbopackFileSystemCacheForDev).toBe(false);
  });

  it.each(['seller', 'admin', 'agent'])('in the %s app', (app) => {
    const source = readFileSync(new URL(`../../${app}/next.config.ts`, import.meta.url), 'utf8');
    expect(source).toContain('turbopackFileSystemCacheForDev: false');
  });
});
