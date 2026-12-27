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

describe('who may call the tax facade (tax design 5.2, H1 condition b; ADR-0073)', () => {
  // `calculateTax` and `categoryRates` say, by a 0, that a seller is not registered: a new caller
  // (an AI tool, a job, a controller) fails here even inside a module that may import tax.
  it('is only these files, outside the tax module', () => {
    const outside = (pattern: RegExp) =>
      naming(pattern).filter((file) => !file.startsWith('modules/tax/'));
    expect(outside(/\bTAX_FACADE\b/)).toEqual([
      'modules/ordering/ordering.module.ts',
      'modules/pricing/pricing.module.ts',
      'modules/promotions/infrastructure/promotions-providers.ts',
    ]);
    expect(outside(/\.(calculateTax|categoryRates)\(/)).toEqual([
      'modules/ordering/application/checkout-pricing.ts',
      'modules/ordering/application/delivery-quotes-flow.ts',
      'modules/pricing/infrastructure/facade-own-commission.ts',
      'modules/promotions/infrastructure/facade-seller-campaign-reads.ts',
    ]);
  });
});

describe('who may ask which adviser topics are open (ADR-0073 decision 4)', () => {
  const reads = (pattern: RegExp) =>
    naming(pattern).filter((file) => !file.startsWith('modules/tax/'));

  it('is one provider file and one adapter for each reader', () => {
    expect(reads(/ADVISER_TOPICS_FACADE/)).toEqual([
      'modules/commission-payouts/infrastructure/commission-payouts-providers.ts',
      'modules/loyalty/infrastructure/loyalty-providers.ts',
      'modules/marketing/infrastructure/marketing-providers.ts',
      'modules/memberships/infrastructure/memberships-providers.ts',
      'modules/ordering/infrastructure/ordering-providers.ts',
      'modules/promotions/infrastructure/promotions-providers.ts',
      'modules/reporting/infrastructure/own-tax-providers.ts',
      'modules/sellers/seller-tax-topics.module.ts',
    ]);
  });

  it('is for Mondapac`s own figures on the dashboard one caller: its highlight', () => {
    expect(naming(/\.marketplaceOwnTax\(/)).toEqual([
      'modules/dashboard/application/analytics-highlights.ts',
    ]);
  });

  it('is the only lock: the old flag of the Market settings is gone', () => {
    expect(naming(/gstRulingConfirmed/)).toEqual([]);
  });
});

describe("who may read Mondapac's own tax status (ADR-0073 decision 6)", () => {
  const outside = (pattern: RegExp) =>
    naming(pattern).filter((file) => !file.startsWith('modules/tax/'));

  it('is the payout run and the tax report; checkout reads it in the tax answer', () => {
    expect(outside(/OWN_TAX_STATUS_FACADE/)).toEqual([
      'modules/commission-payouts/infrastructure/commission-payouts-providers.ts',
      'modules/reporting/infrastructure/own-tax-providers.ts',
    ]);
    expect(outside(/\.ownTaxStatus\(/)).toEqual([
      'modules/commission-payouts/infrastructure/own-tax-status-prerequisite.ts',
    ]);
    // The periods with their days, for the report of Mondapac's own GST.
    expect(outside(/\.ownRegistrations\(/)).toEqual([
      'modules/reporting/infrastructure/facade-own-tax-sources.ts',
    ]);
  });

  it("is the seller ledger's adapter only, for the tax on the commission (decision 7)", () => {
    expect(outside(/COMMISSION_TAX_FACADE|commission-tax\.contract/)).toEqual([
      'modules/commission-payouts/infrastructure/commission-payouts-providers.ts',
      'modules/commission-payouts/infrastructure/facade-commission-tax.ts',
    ]);
  });

  it('asks one module of ordering for the number of placed orders', () => {
    expect(outside(/\bTAX_PLACED_ORDERS\b/)).toEqual([
      'modules/ordering/placed-orders-binding.module.ts',
    ]);
  });
});

describe('the general commission rate for admin screens (ADR-0077)', () => {
  it('is asked by these files only, outside commission-payouts', () => {
    const outside = naming(/COMMISSION_PAYOUTS_GENERAL_RATE_FACADE/).filter(
      (file) => !file.startsWith('modules/commission-payouts/'),
    );
    expect(outside).toEqual([
      'modules/marketing/infrastructure/marketing-providers.ts',
      'modules/promotions/infrastructure/promotions-providers.ts',
    ]);
  });
});

describe('the usual commission of "Try an amount" (ADR-0077)', () => {
  it('is given to tax by one module, which uses nothing else of tax', () => {
    const outside = naming(/\bTAX_USUAL_COMMISSION\b/).filter(
      (file) => !file.startsWith('modules/tax/'),
    );
    expect(outside).toEqual(['modules/commission-payouts/usual-commission-binding.module.ts']);
    const { text } = files.find(({ file }) => file === outside[0])!;
    const names = /import \{([^}]*)\} from '\.\.\/tax';/.exec(text)![1]!;
    expect(names.split(',').map((name) => name.replace('type', '').trim())).toEqual([
      'TAX_USUAL_COMMISSION',
      'TaxModule',
      'LateBoundUsualCommission',
    ]);
  });
});

describe('what sellers tells tax of a registration (tax design 6.1, H4)', () => {
  it('is a yes or no and an opaque period id: no number, name or date', () => {
    const contract = files.find(
      ({ file }) => file === 'modules/sellers/contracts/seller-tax-registration.contract.ts',
    )!.text;
    const answer = /export type SellerTaxRegistration =([\s\S]*?);\n\n/.exec(contract)![1]!;
    expect([...answer.matchAll(/(\w+)\??:/g)].map(([, field]) => field)).toEqual([
      'registered',
      'periodId',
      'registered',
      'periodId',
    ]);
  });
});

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
