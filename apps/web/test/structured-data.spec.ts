import { createTranslator } from 'next-intl';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { CertificationBadge, ProductDetail, ProductOffer } from '../src/storefront/types.ts';

// The request: its Host header and whether hosts are listed (none on sample data).
const request = vi.hoisted((): { host: string | null; listed: boolean } => ({
  host: 'shop.example',
  listed: true,
}));
// The product the route reads; undefined falls back to the sample.
const read = vi.hoisted((): { product?: unknown } => ({}));

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers(request.host === null ? {} : { host: request.host })),
  // No consent cookie: the page records no product view (personal showcases, phase 5).
  cookies: () => Promise.resolve({ get: () => undefined, getAll: () => [] }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () =>
    request.listed
      ? {
          apiBaseUrl: 'https://api.shop.example',
          hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
          clientAddressKey: null,
        }
      : null,
}));
vi.mock('../src/storefront/source.ts', async (importOriginal) => {
  const actual = await importOriginal<object>();
  const { sampleProduct } = await import('../src/storefront/sample-product.ts');
  const { sampleUnavailableProduct } = await import('../src/storefront/sample-unavailable.ts');
  const { sampleBrandIndex, sampleBrandPage } = await import('../src/storefront/sample-brands.ts');
  const { SAMPLE_CONTENT } = await import('../src/storefront/sample-home.ts');
  return {
    ...actual,
    // The shell's categories are the fixture here: with the API on, a failed read shows none.
    loadStorefrontContent: () => Promise.resolve(SAMPLE_CONTENT),
    loadProduct: (id: string) => Promise.resolve(read.product ?? sampleProduct(id)),
    loadUnavailableProduct: (id: string) => Promise.resolve(sampleUnavailableProduct(id)),
    loadBrands: () => Promise.resolve(sampleBrandIndex()),
    loadBrand: (slug: string, page = 1, all = false) =>
      Promise.resolve(sampleBrandPage(slug, page, all ? 24 : 8, all)),
  };
});
vi.mock('../src/storefront/listing-source.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  liveCategory: () => Promise.resolve(undefined),
  liveProductsFilled: () => Promise.resolve(undefined),
}));

const {
  brandPageStructuredData,
  breadcrumbStructuredData,
  decimalPrice,
  homeStructuredData,
  jsonLdText,
  productPageStructuredData,
  productStructuredData,
} = await import('../src/seo/structured-data.ts');
const { JsonLd } = await import('../src/seo/json-ld.tsx');

const ORIGIN = 'https://shop.example';
const URL_ = `${ORIGIN}/p/lamb`;

const HALAL: CertificationBadge = {
  type: 'halal',
  label: 'Halal certified',
  basis: 'SELLER',
  sellerClaim: false,
  issuer: 'Halal Authority Australia',
  validUntil: '2027-03-31',
  verifiedWithIssuer: true,
};

function offer(over: Partial<ProductOffer> = {}): ProductOffer {
  return {
    id: 'o1',
    seller: { id: 'kedron', slug: 'kedron', name: 'Kedron Halal Butcher', certificates: [] },
    price: { amount: 2450, currency: 'AUD' },
    certifications: [],
    ...over,
  };
}

function product(
  over: Partial<ProductDetail> = {},
  first: Partial<ProductOffer> = {},
): ProductDetail {
  return {
    id: 'lamb',
    name: 'Lamb shoulder',
    category: 'meat',
    description: 'Fresh lamb shoulder from local farms.',
    specifications: [],
    photos: ['/s/kedron/images/a/large', 'https://cdn.example/b.jpg', 'javascript:alert(1)'],
    offers: [offer(first), offer({ id: 'o2', price: { amount: 1999, currency: 'AUD' } })],
    similar: [],
    ...over,
  };
}

type Node = Record<string, unknown>;
const offersOf = (node: Node | null) => node?.offers as Node;

/** The JSON-LD of a rendered element tree, or null when it renders no script. */
function scriptOf(element: ReactNode): Node | null {
  const html = renderToStaticMarkup(element as ReactElement);
  const match = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/u.exec(html);
  return match ? (JSON.parse(match[1]!) as Node) : null;
}

/** The JsonLd element a route returns first in its fragment, if any. */
function jsonLdOf(page: unknown): ReactNode {
  if (!isValidElement(page)) return null;
  const children = (page.props as { children?: unknown }).children;
  const first = Array.isArray(children) ? (children[0] as unknown) : null;
  return isValidElement(first) && first.type === JsonLd ? first : null;
}

describe('Product structured data', () => {
  it('gives the required fields and ONE Offer for the buy-box offer', () => {
    const node = productStructuredData(product(), ORIGIN, URL_)!;
    expect(node['@type']).toBe('Product');
    expect(node.name).toBe('Lamb shoulder');
    expect(node.description).toBe('Fresh lamb shoulder from local farms.');
    // Absolute photos only; a bad scheme is dropped.
    expect(node.image).toEqual([
      'https://shop.example/s/kedron/images/a/large',
      'https://cdn.example/b.jpg',
    ]);
    const o = offersOf(node);
    expect(Array.isArray(o)).toBe(false);
    expect(o['@type']).toBe('Offer');
    expect(JSON.stringify(node)).not.toContain('AggregateOffer');
    expect(o).toMatchObject({
      url: URL_,
      price: '24.50',
      priceCurrency: 'AUD',
      availability: 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      priceSpecification: { price: '24.50', priceCurrency: 'AUD', valueAddedTaxIncluded: true },
      seller: { '@type': 'Organization', name: 'Kedron Halal Butcher', url: `${ORIGIN}/s/kedron` },
    });
    // No brand, GTIN or SKU: the read has none.
    expect(node).not.toHaveProperty('brand');
    expect(node).not.toHaveProperty('gtin');
    expect(node).not.toHaveProperty('sku');
  });

  it('matches the visible price of the buy box, in the currency of the offer', () => {
    // The page shows offers[0].price; the markup reads the same field.
    const p = product({}, { price: { amount: 105, currency: 'AUD' } });
    expect(offersOf(productStructuredData(p, ORIGIN, URL_)).price).toBe('1.05');
    // A currency without minor units is not divided.
    const yen = product({}, { price: { amount: 1200, currency: 'JPY' } });
    expect(offersOf(productStructuredData(yen, ORIGIN, URL_))).toMatchObject({
      price: '1200',
      priceCurrency: 'JPY',
    });
    expect(decimalPrice({ amount: 7, currency: 'NZD' })).toBe('0.07');
  });

  it('says out of stock when the buy-box offer has no units, in stock otherwise', () => {
    const out = productStructuredData(product({}, { lowStock: 0 }), ORIGIN, URL_);
    expect(offersOf(out).availability).toBe('https://schema.org/OutOfStock');
    const low = productStructuredData(product({}, { lowStock: 2 }), ORIGIN, URL_);
    expect(offersOf(low).availability).toBe('https://schema.org/InStock');
  });

  it('gives nothing at all for a product without a positive price', () => {
    for (const amount of [0, -100]) {
      const p = product({}, { price: { amount, currency: 'AUD' } });
      expect(productStructuredData(p, ORIGIN, URL_)).toBeNull();
      expect(
        productPageStructuredData(p, [{ name: 'Home', path: '/' }, { name: 'x' }], ORIGIN, URL_),
      ).toEqual([]);
    }
  });
});

describe('Product brand', () => {
  it('names the brand entity of the product and its page, not a text a seller typed', () => {
    const node = productStructuredData(
      product({ brand: { slug: 'saffron-co', name: 'Saffron & Co' } }),
      ORIGIN,
      URL_,
    )!;
    expect(node.brand).toEqual({
      '@type': 'Brand',
      name: 'Saffron & Co',
      url: `${ORIGIN}/brands/saffron-co`,
    });
  });

  it('has no brand for a product without one, and plain text in the name', () => {
    expect(productStructuredData(product(), ORIGIN, URL_)).not.toHaveProperty('brand');
    const node = productStructuredData(
      product({ brand: { slug: 'x-y', name: 'Two\n  words\t' } }),
      ORIGIN,
      URL_,
    )!;
    expect((node.brand as Node).name).toBe('Two words');
  });
});

describe('Product additionalProperty', () => {
  it('lists the specifications as PropertyValue nodes in plain text, in page order', () => {
    const node = productStructuredData(
      product({
        specifications: [
          { label: 'Country of origin', value: 'Iran', group: 'details' },
          { label: 'Pack\n size', value: '500  g' },
          { label: '  ', value: 'blank name' },
        ],
      }),
      ORIGIN,
      URL_,
    )!;
    expect(node.additionalProperty).toEqual([
      { '@type': 'PropertyValue', name: 'Country of origin', value: 'Iran' },
      { '@type': 'PropertyValue', name: 'Pack size', value: '500 g' },
    ]);
  });

  it('has none for a product without specifications', () => {
    expect(productStructuredData(product(), ORIGIN, URL_)).not.toHaveProperty('additionalProperty');
  });
});

describe('Brand page structured data', () => {
  const brand = {
    slug: 'saffron-co',
    name: 'Saffron & Co',
    summary: 'Family spice mill.\nSince 1998.',
    originCountry: 'AU',
    productCount: 14,
  };
  const crumbs = [
    { name: 'Home', path: '/' },
    { name: 'Brands', path: '/brands' },
    { name: 'Saffron & Co' },
  ];

  it('gives the Brand with its canonical URL and a plain-text description', () => {
    const [node, trail] = brandPageStructuredData(
      brand,
      crumbs,
      ORIGIN,
      `${ORIGIN}/brands/saffron-co`,
    );
    expect(node).toEqual({
      '@type': 'Brand',
      name: 'Saffron & Co',
      url: `${ORIGIN}/brands/saffron-co`,
      description: 'Family spice mill. Since 1998.',
    });
    expect(trail).toMatchObject({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Brands', item: `${ORIGIN}/brands` },
        { position: 3, name: 'Saffron & Co' },
      ],
    });
    expect((trail!.itemListElement as Node[])[2]).not.toHaveProperty('item');
  });

  it('adds the logo only when it is a site path or an https URL, and no description when empty', () => {
    const [withLogo] = brandPageStructuredData(
      { ...brand, summary: undefined, logo: { src: '/l.png', width: 1, height: 1, alt: 'x' } },
      crumbs,
      ORIGIN,
      URL_,
    );
    expect(withLogo).toMatchObject({ logo: `${ORIGIN}/l.png` });
    expect(withLogo).not.toHaveProperty('description');
    const [bad] = brandPageStructuredData(
      { ...brand, logo: { src: 'javascript:alert(1)', width: 1, height: 1, alt: 'x' } },
      crumbs,
      ORIGIN,
      URL_,
    );
    expect(bad).not.toHaveProperty('logo');
  });

  it('escapes a hostile brand name in the script', () => {
    const html = renderToStaticMarkup(
      JsonLd({
        data: brandPageStructuredData({ ...brand, name: '</script><b>' }, crumbs, ORIGIN, URL_),
      }) as ReactElement,
    );
    expect(/<script[^>]*>([\s\S]*)<\/script>/u.exec(html)![1]).not.toMatch(/[<>&]/u);
    expect(html.match(/<script/gu)).toHaveLength(1);
  });
});

describe('hasCertification', () => {
  it('lists only the certified badges of the buy-box offer', () => {
    const node = productStructuredData(product({}, { certifications: [HALAL] }), ORIGIN, URL_)!;
    expect(node.hasCertification).toEqual([
      {
        '@type': 'Certification',
        name: 'Halal certified',
        issuedBy: { '@type': 'Organization', name: 'Halal Authority Australia' },
        expires: '2027-03-31',
      },
    ]);
  });

  it('never comes from product text, a declaration, a badge without issuer, or another offer', () => {
    const text = product({
      name: 'Halal lamb shoulder',
      description: 'Certified halal by a halal authority. HALAL.',
    });
    expect(productStructuredData(text, ORIGIN, URL_)).not.toHaveProperty('hasCertification');
    const declared = product({}, { certifications: [{ ...HALAL, sellerClaim: true }] });
    expect(productStructuredData(declared, ORIGIN, URL_)).not.toHaveProperty('hasCertification');
    // Sample badges carry no sellerClaim: unknown is not certified (fail closed).
    const unknown = product({}, { certifications: [{ type: 'halal', label: 'Halal certified' }] });
    expect(productStructuredData(unknown, ORIGIN, URL_)).not.toHaveProperty('hasCertification');
    const { issuer, ...noIssuer } = HALAL;
    expect(issuer).toBeDefined();
    const anonymous = product({}, { certifications: [noIssuer] });
    expect(productStructuredData(anonymous, ORIGIN, URL_)).not.toHaveProperty('hasCertification');
    const other = product({
      offers: [offer(), offer({ id: 'o2', certifications: [HALAL] })],
    });
    expect(productStructuredData(other, ORIGIN, URL_)).not.toHaveProperty('hasCertification');
  });
});

describe('BreadcrumbList', () => {
  it('numbers the steps, gives absolute items and leaves the last item without a link', () => {
    const node = breadcrumbStructuredData(
      [{ name: 'Home', path: '/' }, { name: 'Meat', path: '/c/meat' }, { name: 'Lamb' }],
      ORIGIN,
    );
    expect(node).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Meat', item: `${ORIGIN}/c/meat` },
        { '@type': 'ListItem', position: 3, name: 'Lamb' },
      ],
    });
  });

  it('gives nothing for fewer than two steps', () => {
    expect(breadcrumbStructuredData([{ name: 'Home', path: '/' }], ORIGIN)).toBeNull();
  });
});

describe('Home structured data', () => {
  it('gives the WebSite and OnlineStore nodes, with no logo or business facts without settings', () => {
    const [site, store] = homeStructuredData('Mondapac', ORIGIN);
    expect(site).toEqual({ '@type': 'WebSite', name: 'Mondapac', url: `${ORIGIN}/` });
    expect(store).toEqual({ '@type': 'OnlineStore', name: 'Mondapac', url: `${ORIGIN}/` });
  });

  it('adds the business facts that are known, and nothing empty', () => {
    const [, store] = homeStructuredData('Mondapac', ORIGIN, {
      organization: {
        tradingName: 'Monda Pac',
        legalName: 'MONDA PAC PTY LTD',
        postalAddress: {
          street: 'U 10 80 Hornibrook Esp',
          city: 'Clontarf',
          state: 'QLD',
          postcode: '4019',
          country: 'AU',
        },
        contactEmail: 'support@mondapac.com.au',
        contactPhone: '+61712345678',
      },
      abn: '53004085616',
      sameAs: ['https://www.instagram.com/mondapac'],
      logo: 'https://img.shop.example/storefront/site-icons/AU/v/icon-512.png',
    });
    expect(store).toEqual({
      '@type': 'OnlineStore',
      name: 'Mondapac',
      url: `${ORIGIN}/`,
      logo: 'https://img.shop.example/storefront/site-icons/AU/v/icon-512.png',
      alternateName: 'Monda Pac',
      legalName: 'MONDA PAC PTY LTD',
      taxID: '53004085616',
      address: {
        '@type': 'PostalAddress',
        streetAddress: 'U 10 80 Hornibrook Esp',
        addressLocality: 'Clontarf',
        addressRegion: 'QLD',
        postalCode: '4019',
        addressCountry: 'AU',
      },
      email: 'support@mondapac.com.au',
      telephone: '+61712345678',
      sameAs: ['https://www.instagram.com/mondapac'],
    });
  });

  it('gives no alternate name equal to the name, and no empty sameAs', () => {
    const [, store] = homeStructuredData('Mondapac', ORIGIN, {
      organization: {
        tradingName: 'Mondapac',
        legalName: null,
        postalAddress: null,
        contactEmail: null,
        contactPhone: null,
      },
      abn: null,
      sameAs: [],
    });
    expect(store).toEqual({ '@type': 'OnlineStore', name: 'Mondapac', url: `${ORIGIN}/` });
  });
});

describe('Escaping', () => {
  const attack = '</script><script>alert(1)</script><!-- & \u2028';

  it('keeps any text inside the JSON: no `<`, `>` or `&` reaches the script', () => {
    const text = jsonLdText(productStructuredData(product({ name: attack }), ORIGIN, URL_)!);
    expect(text).not.toMatch(/[<>&\u2028\u2029]/u);
    expect((JSON.parse(text) as Node).name).toBe(attack.replace(/\s+/gu, ' ').trim());
  });

  it('renders one script whose body parses back to the same value', () => {
    const html = renderToStaticMarkup(
      JsonLd({ data: productStructuredData(product({ name: attack }), ORIGIN, URL_) }),
    );
    // The script body itself holds no `<`, `>` or `&`, whatever React does with script text.
    expect(/<script[^>]*>([\s\S]*)<\/script>/u.exec(html)![1]).not.toMatch(/[<>&]/u);
    expect(html.match(/<script/gu)).toHaveLength(1);
    expect(html.match(/<\/script>/gu)).toHaveLength(1);
    expect(html).not.toContain('alert(1)</script>');
    expect(
      (scriptOf(JsonLd({ data: [{ '@type': 'WebSite', name: attack }] })) as Node)['@graph'],
    ).toEqual([{ '@type': 'WebSite', name: attack }]);
  });

  it('renders nothing for no data', () => {
    expect(JsonLd({ data: null })).toBeNull();
    expect(JsonLd({ data: [] })).toBeNull();
  });
});

describe('Routes', () => {
  beforeEach(() => {
    request.host = 'shop.example';
    request.listed = true;
    read.product = undefined;
  });

  const productRoute = async (id: string, query?: { v?: string | string[] }) => {
    const { default: route } = await import('../app/(shop)/p/[id]/page.tsx');
    const shell = (await route({
      params: Promise.resolve({ id }),
      ...(query === undefined ? {} : { searchParams: Promise.resolve(query) }),
    })) as ReactElement<{ children: ReactElement<unknown> }>;
    // The page decides first and reads the rest inside a Suspense boundary: render that part.
    const content = shell.props.children as unknown as {
      type: (props: unknown) => Promise<ReactElement>;
      props: unknown;
    };
    return content.type(content.props);
  };
  const categoryRoute = async (params: { slug: string }, query = {}) => {
    const { default: route } = await import('../app/(shop)/c/[slug]/page.tsx');
    return route({ params: Promise.resolve(params), searchParams: Promise.resolve(query) });
  };

  it('gives a product page its Product and the visible crumbs, from the same read', async () => {
    read.product = product({ id: 'lamb-shoulder' });
    const data = scriptOf(jsonLdOf(await productRoute('lamb-shoulder')))!;
    const [node, crumbs] = data['@graph'] as Node[];
    expect(node!['@type']).toBe('Product');
    expect(offersOf(node!)).toMatchObject({ price: '24.50', url: `${ORIGIN}/p/lamb-shoulder` });
    // Home, the category, the product: "Browse products" is a button, not a page.
    expect(crumbs).toMatchObject({
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Meat', item: `${ORIGIN}/c/meat` },
        { position: 3, name: 'Lamb shoulder' },
      ],
    });
    expect(JSON.stringify(crumbs)).not.toContain('Browse');
  });

  it('opens on the Variant of ?v= and keeps the canonical link without it', async () => {
    const v = (id: string, label: string, amount: number) => ({
      id,
      label,
      inStock: true,
      offers: [offer({ id: `o-${id}`, price: { amount, currency: 'AUD' } })] as [ProductOffer],
    });
    const variants = [v('v-1kg', '1 kg', 900), v('v-5kg', '5 kg', 3500)] as const;
    read.product = product({ id: 'rice', offers: variants[0].offers, variants });
    const route = await productRoute('rice', { v: 'v-5kg' });
    const page = (route as ReactElement<{ children: ReactElement[] }>).props
      .children[1] as ReactElement<{ initialVariantId?: string }>;
    expect(page.props.initialVariantId).toBe('v-5kg');
    const [node] = scriptOf(jsonLdOf(route))!['@graph'] as Node[];
    expect(node!['@type']).toBe('ProductGroup');
    // An unknown ?v= opens the default.
    const other = await productRoute('rice', { v: 'nope' });
    const otherPage = (other as ReactElement<{ children: ReactElement[] }>).props
      .children[1] as ReactElement<{ initialVariantId?: string }>;
    expect(otherPage.props.initialVariantId).toBeUndefined();
    const { generateMetadata } = await import('../app/(shop)/p/[id]/page.tsx');
    const meta = await generateMetadata({ params: Promise.resolve({ id: 'rice' }) });
    expect(JSON.stringify(meta.alternates)).not.toContain('v=');
  });

  it('gives no script for a product without a price, a removed product or an unknown host', async () => {
    read.product = product({ id: 'free' }, { price: { amount: 0, currency: 'AUD' } });
    expect(scriptOf(jsonLdOf(await productRoute('free')))).toBeNull();
    read.product = undefined;
    // A removed product is a 404 (its body is the not-found page's), with no fragment or script.
    await expect(productRoute('lamb-leg-roast')).rejects.toThrow('not found');
    read.product = product({ id: 'lamb-shoulder' });
    request.host = 'evil.example';
    expect(scriptOf(jsonLdOf(await productRoute('lamb-shoulder')))).toBeNull();
    // No listed hosts at all (sample data).
    request.host = 'shop.example';
    request.listed = false;
    expect(scriptOf(jsonLdOf(await productRoute('lamb-shoulder')))).toBeNull();
  });

  const brandRoute = async (slug: string, query = {}) => {
    const { default: route } = await import('../app/(shop)/brands/[slug]/page.tsx');
    return route({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(query) });
  };

  it('gives a brand page its Brand and the visible crumbs, from the same read', async () => {
    const data = scriptOf(jsonLdOf(await brandRoute('saffron-co')))!;
    const [node, crumbs] = data['@graph'] as Node[];
    expect(node).toMatchObject({
      '@type': 'Brand',
      name: 'Saffron & Co',
      url: `${ORIGIN}/brands/saffron-co`,
    });
    expect(crumbs).toMatchObject({
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Brands', item: `${ORIGIN}/brands` },
        { position: 3, name: 'Saffron & Co' },
      ],
    });
  });

  it('gives the brands page its crumbs, and nothing for the full list, an unknown host or sample data', async () => {
    const { default: brands } = await import('../app/(shop)/brands/page.tsx');
    expect(scriptOf(jsonLdOf(await brands()))).toMatchObject({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Brands' },
      ],
    });
    expect(scriptOf(jsonLdOf(await brandRoute('saffron-co', { all: '1' })))).toBeNull();
    request.host = 'evil.example';
    expect(scriptOf(jsonLdOf(await brandRoute('saffron-co')))).toBeNull();
    expect(scriptOf(jsonLdOf(await brands()))).toBeNull();
    request.host = 'shop.example';
    request.listed = false;
    expect(scriptOf(jsonLdOf(await brandRoute('saffron-co')))).toBeNull();
  });

  it('is a 404 for a brand that does not exist', async () => {
    await expect(brandRoute('no-such-brand')).rejects.toThrow('not found');
  });

  it('puts the brand into the Product node of the product page', async () => {
    read.product = product({
      id: 'lamb-shoulder',
      brand: { slug: 'kedron-farms', name: 'Kedron Farms' },
    });
    const data = scriptOf(jsonLdOf(await productRoute('lamb-shoulder')))!;
    const [node] = data['@graph'] as Node[];
    expect(node!.brand).toMatchObject({
      name: 'Kedron Farms',
      url: `${ORIGIN}/brands/kedron-farms`,
    });
  });

  it('gives a category and a subcategory a CollectionPage and their visible crumbs', async () => {
    const top = scriptOf(jsonLdOf(await categoryRoute({ slug: 'meat' })))!;
    const [page, crumbs] = top['@graph'] as Node[];
    expect(page).toMatchObject({
      '@type': 'CollectionPage',
      name: 'Meat',
      url: `${ORIGIN}/c/meat`,
    });
    expect(crumbs).toMatchObject({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Meat' },
      ],
    });
    expect((crumbs!.itemListElement as Node[])[1]).not.toHaveProperty('item');
    // A subcategory has its own one-segment address; its parent is a crumb.
    const sub = scriptOf(jsonLdOf(await categoryRoute({ slug: 'lamb' })))!;
    const [subPage, subCrumbs] = sub['@graph'] as Node[];
    expect(subPage).toMatchObject({ '@type': 'CollectionPage', url: `${ORIGIN}/c/lamb` });
    expect(subCrumbs).toMatchObject({
      itemListElement: [
        { position: 1, name: 'Home', item: `${ORIGIN}/` },
        { position: 2, name: 'Meat', item: `${ORIGIN}/c/meat` },
        { position: 3, name: 'Lamb' },
      ],
    });
  });

  it('gives no crumbs on a filtered or re-ordered listing (noindex) or an unknown host', async () => {
    expect(scriptOf(jsonLdOf(await categoryRoute({ slug: 'meat' }, { special: '1' })))).toBeNull();
    expect(
      scriptOf(jsonLdOf(await categoryRoute({ slug: 'meat' }, { sort: 'price-asc' }))),
    ).toBeNull();
    expect(scriptOf(jsonLdOf(await categoryRoute({ slug: 'meat' }, { page: '2' })))).toBeNull();
    request.host = 'evil.example';
    expect(scriptOf(jsonLdOf(await categoryRoute({ slug: 'meat' })))).toBeNull();
  });

  it('gives the home page WebSite and OnlineStore on a listed host only', async () => {
    const { default: home } = await import('../app/(shop)/(home)/page.tsx');
    const data = scriptOf(jsonLdOf(await home()))!;
    expect((data['@graph'] as Node[]).map((n) => n['@type'])).toEqual(['WebSite', 'OnlineStore']);
    expect(JSON.stringify(data)).not.toMatch(/legalName|taxID|address|contactPoint/u);
    request.host = 'evil.example';
    expect(scriptOf(jsonLdOf(await home()))).toBeNull();
  });
});
