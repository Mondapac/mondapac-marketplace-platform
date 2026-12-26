import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Guest sign-up PR 4.1a. The card fields must never share a document with a script a shop page
// loaded (PCI DSS 4.0 6.4.3). Next.js loads a new page between two root layouts, whatever took the
// buyer there; one layout above both groups, or one page in the wrong group, ends that silently.
const app = join(import.meta.dirname, '../app');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [relative(app, join(dir, entry.name))],
  );
const all = files(app).map((path) => path.replaceAll('\\', '/'));

describe('checkout is a document of its own', () => {
  it('has two root layouts and none above them', () => {
    expect(all.filter((path) => /^layout\.\w+$/u.test(path))).toEqual([]);
    expect(existsSync(join(app, '(shop)/layout.tsx'))).toBe(true);
    expect(existsSync(join(app, '(checkout)/layout.tsx'))).toBe(true);
  });

  it('keeps every page in one of the two groups, and in (checkout) only /checkout', () => {
    const pages = all.filter((path) => /(^|\/)page\.tsx$/u.test(path));
    expect(pages.filter((path) => !/^\((shop|checkout)\)\//u.test(path))).toEqual([]);
    expect(pages.filter((path) => path.startsWith('(checkout)/')).sort()).toEqual([
      '(checkout)/checkout/confirmation/page.tsx',
      '(checkout)/checkout/not-completed/page.tsx',
      '(checkout)/checkout/page.tsx',
      '(checkout)/checkout/success/page.tsx',
    ]);
    // No other group answers an address under /checkout.
    expect(all.filter((path) => /^\(shop\)\/(?:\([^)]*\)\/)*checkout\//u.test(path))).toEqual([]);
  });

  it('keeps the card fields in the checkout folder', () => {
    const src = join(import.meta.dirname, '../src');
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.tsx?$/u.test(path))
      .filter((path) =>
        /from '[^']*\/stripe-card\.ts'/u.test(readFileSync(join(src, path), 'utf8')),
      );
    expect(users.length).toBeGreaterThan(0);
    expect(users.filter((path) => !/^checkout[\\/]/u.test(path))).toEqual([]);
  });
});
