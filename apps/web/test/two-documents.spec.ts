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
    // No shop route draws checkout: under its address, in a parallel slot or by intercepting it.
    expect(
      all
        .filter((path) =>
          path
            .split('/')
            .slice(0, -1)
            .some((part) => part.startsWith('@') || /^(?:\(\.+\))*checkout$/u.test(part)),
        )
        .filter((path) => !path.startsWith('(checkout)/')),
    ).toEqual([]);
  });

  it('lets only checkout import the card fields and what holds them', () => {
    const web = join(app, '..');
    const code = ['app', 'src'].flatMap((root) =>
      readdirSync(join(web, root), { recursive: true, encoding: 'utf8' })
        .filter((path) => /\.tsx?$/u.test(path))
        .map((path) => `${root}/${path.replaceAll('\\', '/')}`),
    );
    // Static and `import()` alike: any quoted path to the file.
    const users = (file: string) =>
      code.filter((path) => {
        const text = readFileSync(join(web, path), 'utf8');
        return new RegExp(`['"][^'"\\n]*/${file}(?:\\.tsx?)?['"]`, 'u').test(text);
      });
    const outside = (path: string) => !/^(?:src\/checkout|app\/\(checkout\))\//u.test(path);
    for (const file of ['stripe-card', 'payment-section']) {
      expect(users(file).length).toBeGreaterThan(0);
      expect(users(file).filter(outside)).toEqual([]);
    }
    expect(users('checkout-page')).toEqual(['app/(checkout)/checkout/page.tsx']);
  });
});
