import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The included-tax preview is the one tax read a guest's request may reach (docs/design/domain/
// tax.md 5.2, Hassan 2026-12-23): only `cart` may use it, from its adapter, and `cart` may use
// nothing else of tax. These checks read the sources, so a new caller (a controller, an AI tool, a
// subscriber, another module) fails here and the review sees it.

const SRC = path.resolve(__dirname, '../../src');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}
const files = sources(SRC).map((file) => ({
  file: path.relative(SRC, file).split(path.sep).join('/'),
  text: readFileSync(file, 'utf8'),
}));

/** Any name of the preview: its token, facade, use case or types. */
const PREVIEW = /TAX_PREVIEW_FACADE|TaxPreviewFacade|IncludedTaxPreview|included-tax-preview/;
const naming = (pattern: RegExp) =>
  files
    .filter(({ text }) => pattern.test(text))
    .map(({ file }) => file)
    .sort();

describe('who may call the included-tax preview', () => {
  it('is only the cart adapter, outside the tax module', () => {
    expect(naming(PREVIEW).filter((file) => !file.startsWith('modules/tax/'))).toEqual([
      'modules/cart/infrastructure/cart-providers.ts',
      'modules/cart/infrastructure/facade-cart-tax.ts',
    ]);
  });

  it('reaches no controller of the tax module', () => {
    const controllers = files.filter(({ file }) => /^modules\/tax\/.*\.controller\.ts$/.test(file));
    expect(controllers.length).toBeGreaterThan(0);
    expect(controllers.filter(({ text }) => PREVIEW.test(text))).toEqual([]);
  });

  it('is all that cart uses of tax', () => {
    const cart = files.filter(({ file }) => file.startsWith('modules/cart/'));
    expect(cart.length).toBeGreaterThan(20);
    expect(
      cart
        .filter(({ text }) => /\bTAX_FACADE\b|\bTaxFacade\b|calculateTax|categoryRates/.test(text))
        .map(({ file }) => file),
    ).toEqual([]);
  });

  it('is never what an order is taxed by', () => {
    // The cart's figure is for display: `ordering` reads neither it nor the preview.
    const ordering = files.filter(({ file }) => file.startsWith('modules/ordering/'));
    expect(ordering.some(({ text }) => text.includes('calculateTax'))).toBe(true);
    expect(ordering.filter(({ text }) => PREVIEW.test(text))).toEqual([]);
  });
});
