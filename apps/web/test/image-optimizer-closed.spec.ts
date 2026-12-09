import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config.ts';

// Product image studio, phase 0: the Next.js image optimizer is closed (it has had several
// denial-of-service and remote-code-execution advisories, and no page uses it).

const { proxy, isImageOptimizerPath } = await import('../proxy.ts');
const request = (path: string) => new NextRequest(`http://shop.example${path}`);

describe('image optimizer is closed', () => {
  it('turns the built-in optimizer off in the config', () => {
    expect(nextConfig.images?.unoptimized).toBe(true);
  });

  it.each([
    '/_next/image',
    '/_next/image?url=%2Fa.png&w=64&q=75',
    '/_next/image/',
    '/_next/Image?url=%2Fa.png&w=64&q=75',
    '/_next//image?url=%2Fa.png&w=64&q=75',
  ])('answers 404 for %s', async (path) => {
    const response = await proxy(request(path));
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('leaves other paths alone', () => {
    expect(isImageOptimizerPath('/_next/static/chunk.js')).toBe(false);
    expect(isImageOptimizerPath('/_next/imagery')).toBe(false);
    expect(isImageOptimizerPath('/p/lamb')).toBe(false);
  });
});
