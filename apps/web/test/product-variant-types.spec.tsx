// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { ProductPage } from '../src/product/product-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { productDetailOf, type ProductDetailBody } from '../src/storefront/product-detail.ts';

// The variant types an admin sets up (display style, option order, colours) on the product page:
// what is read of the API's answer, one and two choices, a pair nobody sells, and the fallback to
// the list of labels.

const labels = { minimum: (a: string) => `${a} minimum`, noMinimum: 'No minimum' };
const id = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;

interface UnitSpec {
  n: number;
  axes: Record<string, string>;
  amount: string;
  out?: boolean;
}
const unit = ({ n, axes, amount, out }: UnitSpec) => ({
  variantId: id(n),
  label: Object.values(axes).join(' · '),
  axes: Object.entries(axes).map(([typeCode, optionCode]) => ({ typeCode, optionCode })),
  price: { amount, currency: 'AUD' },
  taxInclusive: true,
  special: null,
  stock: { status: out === true ? ('out' as const) : ('in-stock' as const), onlyLeft: null },
});
const bodyOf = (units: UnitSpec[], variantTypes: unknown): ProductDetailBody => ({
  productId: id(900),
  name: 'Shirt',
  shortDescription: null,
  description: null,
  categoryIds: [],
  variantTypes,
  offers: [
    {
      offerId: id(1001),
      sellerId: id(5001),
      seller: { storeName: 'Kedron Clothing' },
      units: units.map(unit),
    },
  ],
});

const option = (code: string, label: string, swatch: unknown = null) => ({ code, label, swatch });
const COLOUR = {
  code: 'colour',
  name: 'Colour',
  displayStyle: 'swatches',
  options: [option('red', 'Red', '#CC0000'), option('blue', 'Blue', '#0000CC')],
};
const SIZE = {
  code: 'size',
  name: 'Size',
  displayStyle: 'buttons',
  options: [option('s', 'Small'), option('m', 'Medium'), option('l', 'Large')],
};
// Red comes in S and L, blue in M and (sold out) L.
const SHIRT = [
  { n: 1, axes: { colour: 'red', size: 's' }, amount: '1000' },
  { n: 2, axes: { colour: 'red', size: 'l' }, amount: '1200' },
  { n: 3, axes: { colour: 'blue', size: 'm' }, amount: '1500' },
  { n: 4, axes: { colour: 'blue', size: 'l' }, amount: '1700', out: true },
];
const PACKS = [
  { n: 1, axes: { size: 'l' }, amount: '1000' },
  { n: 2, axes: { size: 's' }, amount: '500' },
  { n: 3, axes: { size: 'm' }, amount: '700', out: true },
];
const detailOf = (units: UnitSpec[], types: unknown) =>
  productDetailOf(bodyOf(units, types), 'en', labels)!;

afterEach(cleanup);
beforeEach(() => {
  window.history.replaceState(null, '', '/p/shirt');
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 1000px'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

const show = (units: UnitSpec[], types: unknown) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <ProductPage product={detailOf(units, types)} category={undefined} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
const box = () => within(screen.getByRole('complementary', { name: 'Buy options' }));
const group = (name: string) => within(box().getByRole('radiogroup', { name }));
const checked = (name: string) =>
  group(name)
    .getAllByRole('radio')
    .find((radio) => radio.getAttribute('aria-checked') === 'true')?.textContent;

describe('variant types from the API answer', () => {
  it('keeps the API order and gives each Variant its option per type', () => {
    const detail = detailOf(SHIRT, [COLOUR, SIZE]);
    expect(detail.variantTypes?.map((type) => type.options.map((o) => o.code))).toEqual([
      ['red', 'blue'],
      ['s', 'm', 'l'],
    ]);
    expect(detail.variants?.map((v) => v.choice)).toEqual([
      ['red', 's'],
      ['red', 'l'],
      ['blue', 'm'],
      ['blue', 'l'],
    ]);
  });

  it('drops a colour that is not six hex digits, and an option nobody sells', () => {
    const bad = {
      ...COLOUR,
      options: [
        option('red', 'Red', 'red;background:url(//x)'),
        option('blue', 'Blue', '#00f'),
        option('green', 'Green', '#00FF00'),
      ],
    };
    const [colour] = detailOf(SHIRT, [bad, SIZE]).variantTypes!;
    expect(colour?.options).toEqual([
      { code: 'red', label: 'Red' },
      { code: 'blue', label: 'Blue' },
    ]);
  });

  it('shows a style it does not know as buttons', () => {
    const [size] = detailOf(PACKS, [{ ...SIZE, displayStyle: 'wheel' }]).variantTypes!;
    expect(size?.displayStyle).toBe('buttons');
  });

  it.each([
    ['an older API', undefined],
    ['none', []],
    ['not a list', 'x'],
    ['a malformed type', [COLOUR, { ...SIZE, name: 7 }]],
    ['a malformed option', [COLOUR, { ...SIZE, options: [null] }]],
    ['an option missing', [COLOUR, { ...SIZE, options: SIZE.options.slice(1) }]],
    ['one axis of two', [COLOUR]],
    ['a type twice', [COLOUR, COLOUR]],
  ])('falls back to the labels for %s', (_why, types) => {
    const detail = detailOf(SHIRT, types);
    expect(detail.variantTypes).toBeUndefined();
    expect(detail.variants).toHaveLength(4);
    expect(detail.variants?.every((v) => v.choice === undefined)).toBe(true);
    show(SHIRT, types);
    expect(group('Choose an option').getAllByRole('radio')).toHaveLength(4);
  });
});

describe('one choice', () => {
  it('names the type, keeps the admin order and locks an option that is out of stock', () => {
    show(PACKS, [SIZE]);
    const radios = group('Size').getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual(['Small', 'Medium Out of stock', 'Large']);
    expect(checked('Size')).toBe('Large');
    fireEvent.click(radios[1]!);
    expect(checked('Size')).toBe('Large');
    // The arrow keys skip it.
    fireEvent.keyDown(box().getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(checked('Size')).toBe('Small');
    expect(document.activeElement?.textContent).toBe('Small');
    expect(box().getByText('A$5.00')).toBeTruthy();
  });

  it('is a labelled dropdown when the admin chose one', () => {
    show(PACKS, [{ ...SIZE, displayStyle: 'dropdown' }]);
    const select = box().getByRole('combobox', { name: 'Size' }) as HTMLSelectElement;
    expect([...select.options].map((o) => [o.text, o.disabled])).toEqual([
      ['Small', false],
      ['Medium (Out of stock)', true],
      ['Large', false],
    ]);
    fireEvent.change(select, { target: { value: 's' } });
    expect(box().getByText('A$5.00')).toBeTruthy();
    expect(window.location.search).toBe(`?v=${id(2)}`);
  });
});

describe('two choices', () => {
  it('shows a colour with its name, and marks what the other choice rules out', () => {
    show(SHIRT, [COLOUR, SIZE]);
    const red = group('Colour').getByRole('radio', { name: 'Red' });
    expect(red.querySelector<HTMLElement>('.vpick-dot')?.style.background).toBe('rgb(204, 0, 0)');
    expect(group('Size').getByRole('radio', { name: 'Medium Not available' })).toBeTruthy();
    expect(group('Colour').getByRole('radio', { name: 'Blue Not available' })).toBeTruthy();
    expect(group('Size').getByRole('radio', { name: 'Large' })).toBeTruthy();
  });

  it('never switches the other choice: a pair nobody sells is said and cannot be bought', () => {
    show(SHIRT, [COLOUR, SIZE]);
    const blue = group('Colour').getByRole('radio', { name: /Blue/ });
    blue.focus();
    fireEvent.click(blue);
    expect([checked('Colour'), checked('Size')]).toEqual([
      'Blue Not available',
      'Small Not available',
    ]);
    // The same element keeps the focus, and the message is announced.
    expect(document.activeElement).toBe(blue);
    expect(box().getByRole('status').textContent).toBe(
      "These options aren't sold together. Change one of them.",
    );
    expect(box().getByRole('button', { name: 'Not available' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
    expect(box().queryByText('A$10.00')).toBeNull();
    expect(document.querySelector('.buybar')?.textContent).toBe(
      'Choose other optionsNot available',
    );
    expect(window.location.search).toBe('');
    // Changing the size then reaches the blue one.
    fireEvent.click(group('Size').getByRole('radio', { name: 'Medium' }));
    expect(box().getByText('A$15.00')).toBeTruthy();
    expect(box().getByRole('status').textContent).toBe('');
    expect(window.location.search).toBe(`?v=${id(3)}`);
  });

  it('chooses a sold-out pair, which stays off sale', () => {
    show(SHIRT, [COLOUR, SIZE]);
    fireEvent.click(group('Size').getByRole('radio', { name: 'Large' }));
    fireEvent.click(group('Colour').getByRole('radio', { name: 'Blue Out of stock' }));
    expect(checked('Size')).toBe('Large Out of stock');
    expect(box().getByRole('button', { name: 'Out of stock' }).hasAttribute('disabled')).toBe(true);
  });

  it('moves with the arrow keys inside one choice only', () => {
    show(SHIRT, [COLOUR, SIZE]);
    fireEvent.keyDown(box().getByRole('radiogroup', { name: 'Size' }), { key: 'ArrowLeft' });
    expect([checked('Colour'), checked('Size')]).toEqual(['Red', 'Large']);
    expect(document.activeElement?.textContent).toBe('Large');
  });
});
