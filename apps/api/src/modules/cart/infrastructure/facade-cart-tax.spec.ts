import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogFacade } from '../../catalog';
import type { IncludedTaxLineInput, TaxPreviewFacade } from '../../tax';
import type { CartTaxLine } from '../application/ports/cart-tax';
import { FacadeCartTax } from './facade-cart-tax';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const MEAT = id<'Offer'>(1);
const SPICE = id<'Offer'>(2);
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('the included tax of a cart in market %s', (code, currency) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const line = (offerId: Id<'Offer'>, amount: bigint, extra: Partial<CartTaxLine> = {}) => ({
    offerId,
    sellerId: offerId === MEAT ? OTHER_SELLER : SELLER,
    amount: money(amount, currency),
    taxInclusive: true,
    ...extra,
  });
  let categories: CatalogFacade['offerTaxCategories'];
  let preview: TaxPreviewFacade['includedTax'];
  let asked: { ids: readonly string[][]; lines: (readonly IncludedTaxLineInput[])[] };
  const includedTax = (lines: readonly CartTaxLine[]) =>
    new FacadeCartTax({ offerTaxCategories: categories }, { includedTax: preview }).includedTax(
      context,
      lines,
    );

  beforeEach(() => {
    const ids: string[][] = [];
    const lines: (readonly IncludedTaxLineInput[])[] = [];
    asked = { ids, lines };
    categories = (ctx, offerIds) => {
      expect(ctx).toBe(context);
      ids.push([...offerIds]);
      return Promise.resolve(
        ok(
          new Map([
            [MEAT, 'free'],
            [SPICE, 'standard'],
          ]),
        ),
      );
    };
    preview = (ctx, input) => {
      expect(ctx).toBe(context);
      lines.push(input);
      return Promise.resolve(ok({ tax: 91n }));
    };
  });

  it("asks with the server's amounts and catalog's codes, each Offer once", async () => {
    await expect(
      includedTax([line(MEAT, 5000n), line(SPICE, 1000n), line(SPICE, 2000n)]),
    ).resolves.toEqual(money(91n, currency));
    expect(asked.ids).toEqual([[MEAT, SPICE]]);
    expect(asked.lines).toEqual([
      [
        { amount: 5000n, categoryCode: 'free', sellerId: OTHER_SELLER },
        { amount: 1000n, categoryCode: 'standard', sellerId: SELLER },
        { amount: 2000n, categoryCode: 'standard', sellerId: SELLER },
      ],
    ]);
  });

  it('keeps a zero: a cart of tax-free products includes no tax, which is known', async () => {
    preview = () => Promise.resolve(ok({ tax: 0n }));
    await expect(includedTax([line(MEAT, 5000n)])).resolves.toEqual(money(0n, currency));
  });

  it.each([
    ['no line', []],
    ['a price that does not include its tax', [line(SPICE, 1n, { taxInclusive: false })]],
    ['a price of unknown basis', [line(SPICE, 1n), line(MEAT, 1n, { taxInclusive: null })]],
    ['mixed currencies', [line(SPICE, 1n), line(MEAT, 1n, { amount: money(1n, 'USD') })]],
  ])('gives none, and asks nobody, for %s', async (_name, lines) => {
    await expect(includedTax(lines)).resolves.toBeNull();
    expect(asked).toEqual({ ids: [], lines: [] });
  });

  it('gives none for the whole cart when one product has no known category', async () => {
    await expect(includedTax([line(SPICE, 1000n), line(id(9), 1000n)])).resolves.toBeNull();
    expect(asked.lines).toEqual([]);
  });

  it('gives none for the whole cart when the seller of a line is not known', async () => {
    await expect(
      includedTax([line(SPICE, 1000n), line(MEAT, 1000n, { sellerId: null })]),
    ).resolves.toBeNull();
    expect(asked.lines).toEqual([]);
  });

  it.each<[string, () => void]>([
    [
      'catalog refuses',
      () => (categories = () => Promise.resolve(err({ code: 'access.denied' } as never))),
    ],
    ['catalog throws', () => (categories = () => Promise.reject(new Error('down')))],
    [
      'tax is unavailable',
      () => (preview = () => Promise.resolve(err({ code: 'tax.unavailable' }))),
    ],
    [
      'a registration cannot be read',
      () => (preview = () => Promise.resolve(err({ code: 'tax.seller-registration-unavailable' }))),
    ],
    ['tax throws', () => (preview = () => Promise.reject(new Error('down')))],
  ])('gives none when %s', async (_name, arrange) => {
    arrange();
    await expect(includedTax([line(SPICE, 1000n)])).resolves.toBeNull();
  });
});
