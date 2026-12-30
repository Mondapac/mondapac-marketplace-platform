// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { ProductPage } from '../src/product/product-page.tsx';
import { departmentsOf } from '../src/storefront/departments.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import {
  isProductId,
  productDetailOf,
  type ProductDetailBody,
} from '../src/storefront/product-detail.ts';

// The product page on the API's answer (`search/product-detail/:id`): what the API has is shown,
// what it does not have yet (delivery window, seller city, photos, specifications, badges,
// similar products) is left out rather than invented.

afterEach(cleanup);

const PRODUCT = '01990000-0000-7000-8000-000000000900';
const labels = {
  minimum: (amount: string) => `${amount} minimum order`,
  noMinimum: 'No minimum order',
  yes: 'Yes',
  no: 'No',
};

const unit = (
  amount: string,
  stock: ProductDetailBody['offers'][number]['units'][number]['stock'] = {
    status: 'in-stock',
    onlyLeft: null,
  },
) => ({
  variantId: '01990000-0000-7000-8000-000000002001',
  label: null,
  price: { amount, currency: 'AUD' },
  taxInclusive: true,
  special: null,
  stock,
});

const body = (offers: ProductDetailBody['offers']): ProductDetailBody => ({
  productId: PRODUCT,
  name: 'Lamb shoulder',
  shortDescription: 'Bone in',
  description: 'Lamb shoulder from a Queensland farm.',
  categoryIds: ['01990000-0000-7000-8000-0000000000ca'],
  offers,
});

const TWO_SELLERS = body([
  {
    offerId: '01990000-0000-7000-8000-000000001001',
    sellerId: '01990000-0000-7000-8000-000000005001',
    seller: {
      storeName: 'Kedron Butchers',
      storeSlug: 'kedron-butchers',
      minimumOrder: { amount: '3000', currency: 'AUD' },
    },
    units: [unit('1890', { status: 'low', onlyLeft: 2 })],
  },
  {
    offerId: '01990000-0000-7000-8000-000000001002',
    sellerId: '01990000-0000-7000-8000-000000005002',
    seller: { storeName: 'Logan Road Meats', minimumOrder: null },
    units: [unit('2100')],
  },
]);

describe('product detail mapping', () => {
  it('takes only product ids to the API', () => {
    expect(isProductId(PRODUCT)).toBe(true);
    expect(isProductId('whole-chicken')).toBe(false);
  });

  it('maps offers, stock and minimum orders, and leaves out what the API has not', () => {
    const detail = productDetailOf(TWO_SELLERS, 'en', labels)!;
    expect(detail.offers.map((o) => [o.id, o.seller.name, o.price.amount])).toEqual([
      ['01990000-0000-7000-8000-000000001001', 'Kedron Butchers', 1890],
      ['01990000-0000-7000-8000-000000001002', 'Logan Road Meats', 2100],
    ]);
    expect(detail.offers[0].lowStock).toBe(2);
    expect(detail.offers[0].minimumOrder).toBe('A$30 minimum order');
    expect(detail.offers[0].variantId).toBe('01990000-0000-7000-8000-000000002001');
    expect(detail.offers[1]?.lowStock).toBeUndefined();
    expect(detail.offers[1]?.minimumOrder).toBe('No minimum order');
    expect(detail.offers[0].certifications).toEqual([]);
    expect(detail.photos).toEqual([]);
    expect(detail.specifications).toEqual([]);
    expect(detail.similar).toEqual([]);
  });

  it('carries the department of its first category, or none the tree does not know', () => {
    const departments = new Map([['01990000-0000-7000-8000-0000000000ca', 'meat']]);
    expect(productDetailOf(TWO_SELLERS, 'en', labels, null, departments)!.category).toBe('meat');
    // Never the raw category id: the illustration falls back to the general one.
    expect(productDetailOf(TWO_SELLERS, 'en', labels)!.category).toBe('');
  });

  it('makes an out-of-stock offer unbuyable and leaves out an unknown minimum', () => {
    const detail = productDetailOf(
      body([
        {
          offerId: '01990000-0000-7000-8000-000000001001',
          sellerId: '01990000-0000-7000-8000-000000005001',
          seller: { storeName: 'Kedron Butchers' },
          units: [unit('1890', { status: 'out', onlyLeft: null })],
        },
      ]),
      'en',
      labels,
    )!;
    expect(detail.offers[0].lowStock).toBe(0);
    expect(detail.offers[0].minimumOrder).toBeUndefined();
  });

  it('is no product when no offer has a seller name or a usable price', () => {
    expect(
      productDetailOf(
        body([
          {
            offerId: '01990000-0000-7000-8000-000000001001',
            sellerId: '01990000-0000-7000-8000-000000005001',
            seller: { storeName: null },
            units: [unit('1890')],
          },
          {
            offerId: '01990000-0000-7000-8000-000000001002',
            sellerId: '01990000-0000-7000-8000-000000005002',
            seller: { storeName: 'Logan Road Meats' },
            units: [unit('12.5')],
          },
        ]),
        'en',
        labels,
      ),
    ).toBeUndefined();
  });
});

describe('special price on the product page', () => {
  const withSpecial = (special: { endsAt: string } | null) =>
    body([
      {
        offerId: '01990000-0000-7000-8000-000000001001',
        sellerId: '01990000-0000-7000-8000-000000005001',
        seller: { storeName: 'Kedron Butchers', minimumOrder: null },
        units: [{ ...unit('1890'), special }],
      },
    ]);

  it('marks an offer whose unit has a special, with no regular price made up', () => {
    const detail = productDetailOf(
      withSpecial({ endsAt: '2026-12-01T00:00:00.000Z' }),
      'en',
      labels,
    )!;
    expect(detail.offers[0]?.onSpecial).toBe(true);
    expect(detail.offers[0]?.wasPrice).toBeUndefined();
    expect(productDetailOf(withSpecial(null), 'en', labels)!.offers[0]?.onSpecial).toBeUndefined();
  });

  it('shows the Special price label beside the price, and none without a special', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 1000px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    const show = (special: { endsAt: string } | null) =>
      render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreProvider>
            <ProductPage
              product={productDetailOf(withSpecial(special), 'en', labels)!}
              category={undefined}
            />
          </StoreProvider>
        </NextIntlClientProvider>,
      );
    show({ endsAt: '2026-12-01T00:00:00.000Z' });
    const box = screen.getByRole('complementary', { name: 'Buy options' });
    expect(within(box).getByText('Special price')).toBeTruthy();
    expect(within(box).queryByText('Regular price')).toBeNull();
    cleanup();
    show(null);
    expect(screen.queryByText('Special price')).toBeNull();
  });
});

describe('a sale on the product page', () => {
  const aud = (amount: string) => ({ amount, currency: 'AUD' });
  const [first, second] = TWO_SELLERS.offers;
  const onSale = (regularPrice: { amount: string; currency: string } | null) =>
    productDetailOf(
      body([
        {
          ...first!,
          units: [
            {
              ...first!.units[0]!,
              sale: { price: aud('1500'), packDate: { kind: 'USE_BY', date: '2026-12-31' } },
              regularPrice,
            },
          ],
        },
        {
          ...second!,
          units: [
            { ...second!.units[0]!, sale: { price: aud('1700') }, regularPrice: aud('2100') },
          ],
        },
      ]),
      'en',
      labels,
    )!;

  it('is the price of the offer, with the earlier price only when the API sends it', () => {
    expect(onSale(aud('1890')).offers[0]).toMatchObject({
      price: { amount: 1500, currency: 'AUD' },
      wasPrice: { amount: 1890, currency: 'AUD' },
      onSpecial: true,
      cartPrice: { amount: 1890, currency: 'AUD' },
    });
    expect(onSale(null).offers[0]).not.toHaveProperty('wasPrice');
    expect(onSale(null).offers[0]?.onSpecial).toBe(true);
  });

  it('shows the regular price of a special without a sale when the API allows it', () => {
    const detail = productDetailOf(
      body([
        {
          ...first!,
          units: [
            {
              ...unit('1890'),
              special: { endsAt: '2026-12-01T00:00:00.000Z' },
              sale: null,
              regularPrice: aud('2000'),
            },
          ],
        },
      ]),
      'en',
      labels,
    )!;
    expect(detail.offers[0]).toMatchObject({
      price: { amount: 1890, currency: 'AUD' },
      wasPrice: { amount: 2000, currency: 'AUD' },
    });
    expect(detail.offers[0]).not.toHaveProperty('cartPrice');
  });

  it('shows it in the buy box and beside the other sellers', () => {
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage product={onSale(aud('1890'))} category={undefined} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const box = screen.getByRole('complementary', { name: 'Buy options' });
    expect(within(box).getByText('Special price')).toBeTruthy();
    expect(box.querySelector('.bprice b.sp')?.textContent).toBe('A$15.00');
    expect(box.querySelector('.bprice s')?.textContent).toContain('A$18.90');
    // The date on the pack of a near-expiry sale (PR 2.4), with its own price only.
    expect(box.querySelector('.packd')?.textContent).toBe(
      'Use by Dec 31, 2026Limited number at this price',
    );
    expect(document.querySelector('.buybar .packd')?.textContent).toBe('Use by Dec 31, 2026');
    const other = document.querySelector('#others .opr')!;
    expect(other.querySelector('.packd')).toBeNull();
    expect(other.querySelector('b.sp')?.textContent).toBe('Special priceA$17.00');
    expect(other.querySelector('s')?.textContent).toContain('A$21.00');
  });
});

describe('product page on API data', () => {
  it('shows the price, stock and minimum order, without delivery, city or photos', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 1000px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage product={productDetailOf(TWO_SELLERS, 'en', labels)!} category={undefined} />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const box = screen.getByRole('complementary', { name: 'Buy options' });
    expect(within(box).getByText('A$18.90')).toBeTruthy();
    expect(within(box).getByText('Only 2 left')).toBeTruthy();
    expect(within(box).getAllByText('A$30 minimum order').length).toBeGreaterThan(0);
    expect(within(box).queryByText(/delivery/i)).toBeNull();
    expect(screen.queryByText(/selling since/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Similar products' })).toBeNull();
    const others = screen.getByRole('region', { name: 'Other sellers' });
    expect(within(others).getAllByText('No minimum order').length).toBeGreaterThan(0);
  });

  it('leaves out an empty Details section', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage
            product={productDetailOf(
              { ...TWO_SELLERS, description: null, shortDescription: null },
              'en',
              labels,
            )!}
            category={undefined}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    expect(screen.queryByRole('heading', { name: 'Details' })).toBeNull();
  });
});

describe('product category from the live tree', () => {
  const LAMB_ROASTS = TWO_SELLERS.categoryIds[0]!;
  const MEAT = '01990000-0000-7000-8000-0000000000c1';
  const LAMB = '01990000-0000-7000-8000-0000000000c2';
  const TREE = [
    { id: MEAT, parentId: null, slug: 'meat', name: 'Meat' },
    { id: LAMB, parentId: MEAT, slug: 'lamb', name: 'Lamb' },
    { id: LAMB_ROASTS, parentId: LAMB, slug: 'lamb-roasts', name: 'Lamb roasts' },
  ];

  it('never shows the category id: no tree gives no category', () => {
    const detail = productDetailOf(TWO_SELLERS, 'en', labels)!;
    expect(detail.category).toBe('');
    expect(detail.categoryTrail).toBeUndefined();
  });

  it('maps the id to its path, beside the department art', () => {
    const detail = productDetailOf(TWO_SELLERS, 'en', labels, null, departmentsOf(TREE), TREE)!;
    expect(detail.category).toBe('meat');
    expect(detail.categoryTrail).toEqual([
      { code: 'meat', name: 'Meat' },
      { code: 'lamb', name: 'Lamb' },
      { code: 'lamb-roasts', name: 'Lamb roasts' },
    ]);
  });

  it('shows the whole path in the breadcrumb', () => {
    const detail = productDetailOf(TWO_SELLERS, 'en', labels, null, departmentsOf(TREE), TREE)!;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage
            product={detail}
            category={detail.categoryTrail!.at(-1)}
            trail={detail.categoryTrail}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const crumbs = screen.getAllByRole('navigation').find((n) => within(n).queryByText('Lamb'));
    expect(crumbs).toBeDefined();
    const links = within(crumbs!)
      .getAllByRole('link')
      .map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual(
      expect.arrayContaining([
        ['Meat', '/c/meat'],
        ['Lamb', '/c/lamb'],
        ['Lamb roasts', '/c/lamb-roasts'],
      ]),
    );
    expect(screen.queryByText(LAMB_ROASTS)).toBeNull();
  });
});

// The brand of the product (the API's `brand`, untrusted): a link to its page under the title.
describe('the brand on the product page', () => {
  const renderPage = (extra: Partial<ProductDetailBody>) => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 1000px'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage
            product={productDetailOf({ ...TWO_SELLERS, ...extra }, 'en', labels)!}
            category={undefined}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  };

  it('links the brand name to its page, beside the seller line', () => {
    renderPage({ brand: { slug: 'kedron-farms', name: 'Kedron Farms' } });
    const link = screen.getByRole('link', { name: 'Kedron Farms' });
    expect(link.getAttribute('href')).toBe('/brands/kedron-farms');
    expect(link.closest('p')?.textContent).toBe('Brand: Kedron Farms');
    // The "By" line and the buy box's "Sold by" name both go to the seller page.
    const sellers = screen.getAllByRole('link', { name: 'Kedron Butchers' });
    expect(sellers.length).toBeGreaterThanOrEqual(2);
    for (const a of sellers) expect(a.getAttribute('href')).toBe('/s/kedron-butchers');
  });

  it('shows no brand line for a product without a brand or with a malformed one', () => {
    for (const brand of [undefined, null, { slug: 'Bad_Slug', name: 'x' }, { slug: 'ok-slug' }]) {
      renderPage({ brand });
      expect(screen.queryByText(/^Brand:/u)).toBeNull();
      cleanup();
    }
  });

  it('maps a valid brand reference of the answer', () => {
    expect(
      productDetailOf({ ...TWO_SELLERS, brand: { slug: 'a-1', name: 'A1' } }, 'en', labels)?.brand,
    ).toEqual({ slug: 'a-1', name: 'A1' });
  });
});

// Specifications: the API's grouped attribute values are untrusted input. A row with any field
// missing or malformed is dropped whole; numbers keep Latin digits; the page lists them as a table.
describe('specifications from the API', () => {
  const groups = [
    {
      groupCode: 'general',
      specifications: [
        { code: 'origin', name: 'Country of origin', value: { kind: 'text', text: 'Iran' } },
        { code: 'tags', name: 'Diet', value: { kind: 'list', items: ['Halal', 'Vegan'] } },
      ],
    },
    {
      groupCode: 'details',
      specifications: [
        { code: 'weight', name: 'Net weight', value: { kind: 'number', value: '1250.5' } },
        { code: 'organic', name: 'Organic', value: { kind: 'boolean', value: true } },
        { code: 'best-before', name: 'Best before', value: { kind: 'date', value: '2027-03-01' } },
      ],
    },
  ];
  const withGroup = {
    ...labels,
    group: (code: string) => (code === 'details' ? 'Details' : undefined),
  };

  it('maps typed values to the lines a buyer reads, in order, tagged with their group', () => {
    const rows = productDetailOf(
      { ...TWO_SELLERS, specifications: groups },
      'en',
      withGroup,
    )!.specifications;
    expect(rows.map((row) => [row.label, row.value, row.group])).toEqual([
      ['Country of origin', 'Iran', 'general'],
      ['Diet', 'Halal, Vegan', 'general'],
      ['Net weight', '1,250.5', 'details'],
      ['Organic', 'Yes', 'details'],
      ['Best before', 'March 1, 2027', 'details'],
    ]);
    expect(rows[2]?.groupLabel).toBe('Details');
    // A group the page has no word for has no heading; its internal code is never shown.
    expect(rows[0]?.groupLabel).toBeUndefined();
  });

  it('never turns a group code into a heading, even one that reads like a certification', () => {
    const detail = productDetailOf(
      {
        ...TWO_SELLERS,
        specifications: [
          {
            groupCode: 'halal-certified',
            specifications: [
              { code: 'origin', name: 'Origin', value: { kind: 'text', text: 'Iran' } },
            ],
          },
        ],
      },
      'en',
      labels,
    )!;
    expect(detail.specifications?.[0]?.groupLabel).toBeUndefined();
  });

  it('shows digits as Latin digits in a right-to-left language', () => {
    const rows = productDetailOf(
      { ...TWO_SELLERS, specifications: groups },
      'fa',
      labels,
    )!.specifications;
    expect(rows.find((row) => row.label === 'Net weight')?.value).toMatch(/^[0-9٬,.]+$/u);
    expect(rows.find((row) => row.label === 'Net weight')?.value).not.toMatch(/[۰-۹٠-٩]/u);
  });

  it('drops malformed rows whole and treats a missing or wrong-typed list as none', () => {
    const bad = [
      {
        groupCode: 'general',
        specifications: [
          { code: 'a', name: 'Fine', value: { kind: 'text', text: 'ok' } },
          { code: 'b', name: '', value: { kind: 'text', text: 'no name' } },
          { code: 'c', name: 'No value', value: { kind: 'text' } },
          { code: 'd', name: 'Odd kind', value: { kind: 'html', text: '<b>x</b>' } },
          { code: 'e', name: 'Bad number', value: { kind: 'number', value: 'NaN' } },
          { code: 'f', name: 'Bad date', value: { kind: 'date', value: '2027-02-30' } },
          { code: 'a', name: 'Repeated code', value: { kind: 'text', text: 'again' } },
          'not a row',
        ],
      },
      { groupCode: 'Bad Code', specifications: [] },
      'not a group',
    ];
    const rows = (value: unknown) =>
      productDetailOf({ ...TWO_SELLERS, specifications: value }, 'en', labels)!.specifications;
    expect(rows(bad).map((row) => row.label)).toEqual(['Fine']);
    expect(rows(undefined)).toEqual([]);
    expect(rows({})).toEqual([]);
  });

  function renderWith(specifications: unknown, group = withGroup) {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage
            product={productDetailOf({ ...TWO_SELLERS, specifications }, 'en', group)!}
            category={undefined}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  }

  it('lists the rows in a Specifications table with a heading for each of several groups', () => {
    renderWith(groups);
    const section = screen.getByText('Specifications').closest('section')!;
    expect(within(section).getByText('Country of origin').closest('dt, dd')?.tagName).toBe('DT');
    expect(within(section).getByText('Iran').closest('dt, dd')?.tagName).toBe('DD');
    // An English fallback keeps its own direction inside a Persian or Arabic table.
    expect(within(section).getByText('Iran').tagName).toBe('BDI');
    expect(within(section).getByText('Details', { selector: 'h4' })).toBeTruthy();
    // The group with no word for its code has no heading.
    expect(section.querySelectorAll('h4')).toHaveLength(1);
  });

  it('keeps the group heading one level under the section heading', () => {
    // With a description the section is h3 and the groups are h4; without one, h2 and h3.
    renderWith(groups);
    const section = screen.getByText('Specifications').closest('section')!;
    expect(section.querySelectorAll('h3.spec-title, h4.spec-title')).toHaveLength(1);
    expect(section.querySelectorAll('h4.spec-title')).toHaveLength(1);
    cleanup();
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider>
          <ProductPage
            product={productDetailOf(
              { ...TWO_SELLERS, description: null, shortDescription: null, specifications: groups },
              'en',
              withGroup,
            )!}
            category={undefined}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const bare = screen.getByText('Specifications').closest('section')!;
    expect(bare.querySelector('h2')?.textContent).toBe('Specifications');
    expect(bare.querySelectorAll('h3.spec-title')).toHaveLength(1);
    expect(bare.querySelectorAll('h4')).toHaveLength(0);
  });

  it('keeps two attributes with the same name in one group as two rows, without a key warning', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderWith([
      {
        groupCode: 'general',
        specifications: [
          { code: 'a', name: 'Material', value: { kind: 'text', text: 'Cotton' } },
          { code: 'b', name: 'Material', value: { kind: 'text', text: 'Wool' } },
        ],
      },
    ]);
    expect(screen.getAllByText('Material')).toHaveLength(2);
    expect(screen.getByText('Cotton')).toBeTruthy();
    expect(screen.getByText('Wool')).toBeTruthy();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('writes a list with the language separator and a decimal without rounding it', () => {
    const rows = (locale: string) =>
      productDetailOf(
        {
          ...TWO_SELLERS,
          specifications: [
            {
              groupCode: 'general',
              specifications: [
                { code: 'l', name: 'L', value: { kind: 'list', items: ['Halal', 'Vegan'] } },
                {
                  code: 'n',
                  name: 'N',
                  value: { kind: 'number', value: '123456789012345.123456789' },
                },
                { code: 'm', name: 'M', value: { kind: 'number', value: '-0.5' } },
                { code: 'z', name: 'Z', value: { kind: 'number', value: '7' } },
                { code: 'o', name: 'O', value: { kind: 'number', value: '-0' } },
              ],
            },
          ],
        },
        locale,
        labels,
      )!.specifications.map((row) => row.value);
    expect(rows('en')).toEqual(['Halal, Vegan', '123,456,789,012,345.123456789', '-0.5', '7', '0']);
    // Persian writes «،» with a right-to-left mark; the digits stay Latin.
    expect(rows('fa')[0]).toBe('Halal،\u200F Vegan');
    expect(rows('fa')[1]).toMatch(/^123,456,789,012,345[.٫]123456789$/u);
    expect(rows('fa')[2]).toMatch(/^-0[.٫]5$/u);
  });

  it('writes a measure as its number and its unit label, and drops one it cannot write', () => {
    const rows = (locale: string, value: unknown) =>
      productDetailOf(
        {
          ...TWO_SELLERS,
          specifications: [
            {
              groupCode: 'general',
              specifications: [{ code: 'w', name: 'Net weight', value }],
            },
          ],
        },
        locale,
        labels,
      )!.specifications.map((row) => row.value);
    expect(rows('en', { kind: 'measure', value: '1250.5', unitLabel: 'kg' })).toEqual([
      '1,250.5 kg',
    ]);
    // The digits stay Latin and the unit is the label the API sent, in the asked language.
    expect(rows('fa', { kind: 'measure', value: '0.5', unitLabel: 'کیلوگرم' })[0]).toMatch(
      /^0[.٫]5 کیلوگرم$/u,
    );
    expect(rows('en', { kind: 'measure', value: '2' })).toEqual([]);
    expect(rows('en', { kind: 'measure', value: 'NaN', unitLabel: 'kg' })).toEqual([]);
    expect(rows('en', { kind: 'measure', value: '2', unitLabel: '' })).toEqual([]);
  });

  it('shows at most 60 rows and 20 list items', () => {
    const many = Array.from({ length: 70 }, (_, index) => ({
      code: `a${index}`,
      name: `Attribute ${index}`,
      value: { kind: 'text', text: 'x' },
    }));
    const list = {
      groupCode: 'details',
      specifications: [
        {
          code: 'big',
          name: 'Big',
          value: { kind: 'list', items: Array.from({ length: 25 }, (_, i) => `Item${i}`) },
        },
      ],
    };
    const rows = (value: unknown) =>
      productDetailOf({ ...TWO_SELLERS, specifications: value }, 'en', labels)!.specifications;
    expect(rows([{ groupCode: 'general', specifications: many }])).toHaveLength(60);
    expect(rows([list])[0]?.value.split(', ')).toHaveLength(20);
  });

  it('shows one group as one plain table without a heading', () => {
    renderWith([groups[0]]);
    const section = screen.getByText('Specifications').closest('section')!;
    expect(section.querySelectorAll('h4')).toHaveLength(0);
    expect(section.querySelectorAll('dl')).toHaveLength(1);
  });

  it('keys each row by its attribute code, so two attributes with one name give no key warning', () => {
    const rows = productDetailOf(
      {
        ...TWO_SELLERS,
        specifications: [
          {
            groupCode: 'general',
            specifications: [
              { code: 'size-a', name: 'Size', value: { kind: 'text', text: 'Small' } },
              { code: 'size-b', name: 'Size', value: { kind: 'text', text: 'Large' } },
            ],
          },
        ],
      },
      'en',
      labels,
    )!.specifications;
    expect(rows.map((row) => row.code)).toEqual(['size-a', 'size-b']);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderWith([
      {
        groupCode: 'general',
        specifications: [
          { code: 'size-a', name: 'Size', value: { kind: 'text', text: 'Small' } },
          { code: 'size-b', name: 'Size', value: { kind: 'text', text: 'Large' } },
        ],
      },
    ]);
    const warned = error.mock.calls.some((call) => String(call[0]).includes('same key'));
    error.mockRestore();
    expect(warned).toBe(false);
    expect(screen.getByText('Small').closest('dt, dd')?.tagName).toBe('DD');
    expect(screen.getByText('Large').closest('dt, dd')?.tagName).toBe('DD');
  });

  it('leaves out the Specifications section when there is no row', () => {
    renderWith([]);
    expect(screen.queryByText('Specifications')).toBeNull();
  });
});

// Certification badges: the API's `badges` are untrusted input. Each is checked field by field and
// a malformed one is dropped whole; absent means none.
describe('certification badges from the API', () => {
  const GOOD = {
    typeCode: 'halal',
    typeName: 'Halal',
    basis: 'SELLER',
    sellerClaim: false,
    issuerName: 'Brisbane Islamic Council',
    validUntilLocalDate: '2027-03-01',
    verifiedWithIssuer: true,
  };
  const withBadges = (badges: unknown, offers = TWO_SELLERS.offers): ProductDetailBody => ({
    ...TWO_SELLERS,
    offers: offers.map((offer, index) => (index === 0 ? { ...offer, badges } : offer)),
  });
  const certificationsOf = (badges: unknown) =>
    productDetailOf(withBadges(badges), 'en', labels)!.offers[0].certifications;

  it('maps a valid badge: type is the code, label is the name, the rest is kept', () => {
    expect(certificationsOf([GOOD])).toEqual([
      {
        type: 'halal',
        label: 'Halal',
        basis: 'SELLER',
        sellerClaim: false,
        issuer: 'Brisbane Islamic Council',
        validUntil: '2027-03-01',
        verifiedWithIssuer: true,
      },
    ]);
  });

  it('accepts a type the page has no artwork for, and null issuer and date', () => {
    expect(
      certificationsOf([
        {
          ...GOOD,
          typeCode: 'kosher',
          typeName: 'Kosher',
          issuerName: null,
          validUntilLocalDate: null,
        },
      ]),
    ).toEqual([
      {
        type: 'kosher',
        label: 'Kosher',
        basis: 'SELLER',
        sellerClaim: false,
        verifiedWithIssuer: true,
      },
    ]);
  });

  it("keeps the seal artwork key of the type's registry entry, and drops one out of shape", () => {
    expect(certificationsOf([{ ...GOOD, artworkKey: 'vegan' }])[0]?.artwork).toBe('vegan');
    for (const artworkKey of ['Vegan Seal', '', 7, '<svg/>']) {
      const [badge] = certificationsOf([{ ...GOOD, artworkKey }]);
      expect(badge?.type).toBe('halal');
      expect(badge?.artwork).toBeUndefined();
    }
  });

  it('has none when badges are absent, not a list, or empty', () => {
    expect(productDetailOf(TWO_SELLERS, 'en', labels)!.offers[0].certifications).toEqual([]);
    for (const badges of [undefined, null, 'halal', {}, 3, []]) {
      expect(certificationsOf(badges)).toEqual([]);
    }
  });

  it.each([
    ['a type code in the wrong shape', { typeCode: 'Halal Cert' }],
    ['a one-letter type code', { typeCode: 'h' }],
    ['a type code over 32 characters', { typeCode: `a${'b'.repeat(32)}` }],
    ['an empty type name', { typeName: '' }],
    ['a blank type name', { typeName: '   ' }],
    ['a type name over 200 characters', { typeName: 'x'.repeat(201) }],
    ['a type name that is not text', { typeName: 5 }],
    ['an unknown basis', { basis: 'ADMIN' }],
    ['a sellerClaim that is not a boolean', { sellerClaim: 'false' }],
    ['a verifiedWithIssuer that is missing', { verifiedWithIssuer: undefined }],
    ['an issuer name over 200 characters', { issuerName: 'x'.repeat(201) }],
    ['an issuer name that is not text', { issuerName: 7 }],
    ['an empty issuer name', { issuerName: '' }],
    ['a date in another format', { validUntilLocalDate: '01/03/2027' }],
    ['a date that is not a day', { validUntilLocalDate: '2027-02-30' }],
    ['a date with a time', { validUntilLocalDate: '2027-03-01T00:00:00Z' }],
    ['a date that is missing', { validUntilLocalDate: undefined }],
  ])('drops a badge with %s whole, and keeps the valid one beside it', (_label, patch) => {
    const other = { ...GOOD, typeCode: 'vegan', typeName: 'Vegan' };
    expect(certificationsOf([{ ...GOOD, ...patch }, other]).map((c) => c.type)).toEqual(['vegan']);
  });

  it('drops an entry that is not an object, and keeps one badge per type', () => {
    expect(
      certificationsOf([null, 'halal', 4, [], GOOD, { ...GOOD, typeName: 'Halal again' }]).map(
        (c) => c.label,
      ),
    ).toEqual(['Halal']);
  });

  it('keeps at most ten badges', () => {
    const many = Array.from({ length: 15 }, (_, n) => ({ ...GOOD, typeCode: `type-${n}` }));
    expect(certificationsOf(many)).toHaveLength(10);
  });

  it('does not carry fields the page has no use for (a certificate id, extra keys) into the badge', () => {
    const [badge] = certificationsOf([
      { ...GOOD, certificateId: 'cert-123', versionId: 'v-1', documentUrl: 'https://x.test/a.pdf' },
    ]);
    expect(Object.keys(badge!).sort()).toEqual([
      'basis',
      'issuer',
      'label',
      'sellerClaim',
      'type',
      'validUntil',
      'verifiedWithIssuer',
    ]);
    expect(JSON.stringify(badge)).not.toMatch(/cert-123|v-1|documentUrl|x\.test/);
  });

  it('sets the seller card line only for the seller basis and never for a seller claim', () => {
    const certificates = (badges: unknown[]) =>
      productDetailOf(withBadges(badges), 'en', labels)!.offers[0].seller.certificates;
    expect(certificates([GOOD])).toEqual([{ type: 'halal', name: 'Halal' }]);
    expect(certificates([{ ...GOOD, sellerClaim: true }])).toEqual([]);
    expect(certificates([{ ...GOOD, basis: 'MANUFACTURER' }])).toEqual([]);
    expect(certificates([{ ...GOOD, typeName: '' }])).toEqual([]);
  });

  describe('on the page', () => {
    const renderOffer = (badges: unknown, intl: { locale?: string; timeZone?: string } = {}) => {
      window.matchMedia = ((query: string) => ({
        matches: query.includes('min-width: 1000px'),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
      return render(
        <NextIntlClientProvider
          locale={intl.locale ?? 'en'}
          messages={messages}
          timeZone={intl.timeZone ?? 'UTC'}
        >
          <StoreProvider>
            <ProductPage
              product={productDetailOf(withBadges(badges), 'en', labels)!}
              category={undefined}
            />
          </StoreProvider>
        </NextIntlClientProvider>,
      );
    };

    it('shows the certificate, its issuer and a date in the page language', () => {
      renderOffer([GOOD]);
      const section = screen.getByRole('heading', { name: 'Certificates' }).closest('section')!;
      expect(within(section).getByText('Halal')).toBeTruthy();
      expect(
        within(section).getByText(/Issued by Brisbane Islamic Council to Kedron Butchers/),
      ).toBeTruthy();
      expect(within(section).getByText('Valid until Mar 1, 2027')).toBeTruthy();
      expect(within(section).getByText('Confirmed with the issuer')).toBeTruthy();
      // The seal on the photo is for a certificate: it carries the type name.
      expect(screen.getAllByRole('img', { name: 'Halal' }).length).toBeGreaterThan(0);
    });

    it('words the issuer sentence first, then one meta line, and drops the review sentence when confirmed', () => {
      renderOffer([GOOD]);
      const section = screen.getByRole('heading', { name: 'Certificates' }).closest('section')!;
      expect(within(section).queryByText(/Our team checked/)).toBeNull();
      expect(within(section).queryByText('Reviewed by our team')).toBeNull();
      const meta = section.querySelector('.certmeta')!;
      expect(meta.textContent).toBe('Valid until Mar 1, 2027Confirmed with the issuer');
      expect(meta.querySelector('svg')).not.toBeNull();
    });

    it('keeps a short platform-reviewed line when the issuer did not confirm', () => {
      renderOffer([{ ...GOOD, verifiedWithIssuer: false }]);
      const section = screen.getByRole('heading', { name: 'Certificates' }).closest('section')!;
      expect(within(section).queryByText('Confirmed with the issuer')).toBeNull();
      expect(within(section).getByText('Reviewed by our team')).toBeTruthy();
      expect(section.querySelector('.certmeta svg')).toBeNull();
    });

    it("words a manufacturer's certificate as the maker's, with the seal and no declaration text", () => {
      renderOffer([{ ...GOOD, basis: 'MANUFACTURER' }]);
      const section = screen.getByRole('heading', { name: 'Certificates' }).closest('section')!;
      expect(
        within(section).getByText(
          'Issued by Brisbane Islamic Council to the maker of this product.',
        ),
      ).toBeTruthy();
      expect(within(section).queryByText(/Kedron Butchers/)).toBeNull();
      expect(within(section).queryByText(/seller's own declaration/)).toBeNull();
      expect(within(section).queryByText(/declares this themselves/)).toBeNull();
      // A certificate, so the seal is drawn in the box and on the photo.
      expect(section.querySelector('.certbox .cl svg')).not.toBeNull();
      expect(screen.getAllByRole('img', { name: 'Halal' }).length).toBeGreaterThan(0);
    });

    it("words a manufacturer's certificate without an issuer name", () => {
      renderOffer([{ ...GOOD, basis: 'MANUFACTURER', issuerName: null }]);
      expect(screen.getByText('Issued to the maker of this product.')).toBeTruthy();
    });

    it.each([
      ['2027-01-31', 'Pacific/Kiritimati', 'en', 'Valid until Jan 31, 2027'],
      ['2027-01-31', 'America/Los_Angeles', 'en', 'Valid until Jan 31, 2027'],
      ['2027-03-01', 'Pacific/Kiritimati', 'en', 'Valid until Mar 1, 2027'],
      ['2027-03-01', 'America/Los_Angeles', 'en', 'Valid until Mar 1, 2027'],
      ['2027-01-31', 'America/Los_Angeles', 'en-AU', 'Valid until 31 Jan 2027'],
      ['2027-03-01', 'Pacific/Kiritimati', 'en-AU', 'Valid until 1 Mar 2027'],
    ])(
      'shows the calendar date %s unshifted in zone %s and locale %s',
      (validUntilLocalDate, timeZone, locale, text) => {
        renderOffer([{ ...GOOD, validUntilLocalDate }], { locale, timeZone });
        expect(screen.getByText(text)).toBeTruthy();
      },
    );

    it("words a seller's own declaration as a declaration, with no seal", () => {
      renderOffer([{ ...GOOD, sellerClaim: true, issuerName: null, validUntilLocalDate: null }]);
      const section = screen.getByRole('heading', { name: 'Certificates' }).closest('section')!;
      expect(within(section).getByText("Halal (seller's own declaration)")).toBeTruthy();
      expect(
        within(section).getByText(
          /Kedron Butchers declares this themselves\. This is not a certificate/,
        ),
      ).toBeTruthy();
      expect(within(section).queryByText(/Issued/)).toBeNull();
      expect(screen.queryByRole('img', { name: 'Halal' })).toBeNull();
      expect(section.querySelector('.certbox .cl')).toBeNull();
      expect(section.querySelector('.certmeta')).toBeNull();
    });

    it("marks a seller's own declaration in the Other sellers row with a short, neutral chip", () => {
      const other = {
        ...TWO_SELLERS,
        offers: TWO_SELLERS.offers.map((offer, index) =>
          index === 1 ? { ...offer, badges: [{ ...GOOD, sellerClaim: true }] } : offer,
        ),
      };
      window.matchMedia = ((query: string) => ({
        matches: query.includes('min-width: 1000px'),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
      render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreProvider>
            <ProductPage product={productDetailOf(other, 'en', labels)!} category={undefined} />
          </StoreProvider>
        </NextIntlClientProvider>,
      );
      const row = document.querySelector('#others')!;
      const chip = within(row as HTMLElement).getByText("Halal · seller's declaration");
      expect(chip.className).toBe('badge decl');
      expect(chip.className).not.toContain('hl');
    });

    it('shows no Certificates section when every badge is malformed', () => {
      renderOffer([{ ...GOOD, typeCode: 'NOPE' }]);
      expect(screen.queryByRole('heading', { name: 'Certificates' })).toBeNull();
    });
  });
});
