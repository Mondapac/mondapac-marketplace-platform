import 'server-only';
import { sellerHref } from '../storefront/links.ts';
import type {
  Brand,
  CertificationBadge,
  Money,
  ProductDetail,
  ProductOffer,
} from '../storefront/types.ts';
import { plainText } from './defaults.ts';
import { imageUrl } from './metadata.ts';
import type { SiteOrganization } from './seo-settings.ts';

// Structured data (JSON-LD) of the buyer site (SEO plan, package 3). Pure builders that return
// plain schema.org nodes from the same read object the page renders, so the price and the
// availability in the markup can never differ from what the buyer sees. The page decides whether
// markup is given at all: only on a listed host (an origin is known) and only on an indexable page.

/** A schema.org node; `@context` is added once by {@link jsonLdText}. */
export type JsonLdNode = { readonly '@type': string } & Readonly<Record<string, unknown>>;

const SCHEMA = 'https://schema.org';

/** Google reads at most this many characters of a description; longer is cut, never refused. */
const DESCRIPTION_MAX = 5000;

/**
 * The business facts of the OnlineStore node (SEO settings, phase 3). The names, address and ABN
 * come from Settings › General › Business details and the social links from the Social media
 * settings, both through the footer's answer, so the footer and the markup never differ; the
 * contact email and phone from the SEO settings; the logo from the Market's site icon. Every value
 * has already been checked by its reader (`seo-settings.ts`, `footer-details.ts`).
 */
export interface StoreBusinessInfo {
  readonly organization?: SiteOrganization;
  /** Eleven digits. */
  readonly abn?: string | null;
  /** The enabled social links, https on their network's own host. */
  readonly sameAs?: readonly string[];
  /**
   * An absolute https URL of a square picture of at least 112 px (Google's minimum for `logo`):
   * the uploaded site icon at 512 px. The header logo is at most 80 px high, so it is not used.
   */
  readonly logo?: string;
}

/** The node's business properties; only what is known, nothing empty. */
function businessProperties(business: StoreBusinessInfo, name: string): Record<string, unknown> {
  const org = business.organization;
  const out: Record<string, unknown> = {};
  if (business.logo !== undefined) out.logo = business.logo;
  if (org?.tradingName != null && org.tradingName !== name) out.alternateName = org.tradingName;
  if (org?.legalName != null) out.legalName = org.legalName;
  if (business.abn != null) out.taxID = business.abn;
  const address = org?.postalAddress;
  if (address != null) {
    out.address = {
      '@type': 'PostalAddress',
      streetAddress: address.street,
      addressLocality: address.city,
      addressRegion: address.state,
      postalCode: address.postcode,
      addressCountry: address.country,
    };
  }
  if (org?.contactEmail != null) out.email = org.contactEmail;
  if (org?.contactPhone != null) out.telephone = org.contactPhone;
  if (business.sameAs !== undefined && business.sameAs.length > 0)
    out.sameAs = [...business.sameAs];
  return out;
}

/**
 * The JSON text for a `<script type="application/ld+json">`: one node, or several as `@graph`.
 * `<`, `>` and `&` are written as `<`, `>` and `&`, so no page, seller or admin text
 * can close the script or open a comment; U+2028 and U+2029 likewise. The JSON value is the same.
 */
export function jsonLdText(data: JsonLdNode | readonly JsonLdNode[]): string {
  const body = Array.isArray(data)
    ? { '@context': SCHEMA, '@graph': data }
    : { '@context': SCHEMA, ...(data as JsonLdNode) };
  return JSON.stringify(body).replace(
    /[<>&\u2028\u2029]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Minor units as a decimal string ("12.50"), with the currency's own number of digits. */
export function decimalPrice(money: Money): string {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency: money.currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  if (digits === 0) return String(money.amount);
  const whole = Math.trunc(money.amount / 10 ** digits);
  const fraction = String(money.amount % 10 ** digits).padStart(digits, '0');
  return `${whole}.${fraction}`;
}

/** A site path on the origin as an absolute URL; segments are already encoded by the caller. */
const absolute = (path: string, origin: string): string => new URL(path, origin).href;

/**
 * A certificate for `hasCertification`: only an outside body's certificate from the offer's
 * badges, which certification builds from evaluateClaim (ADR-0012, CAT-41). A seller's own
 * declaration is not a certificate; a badge without an issuer cannot name `issuedBy`, so it is
 * left out. Product text never feeds this.
 */
function certificationOf(badge: CertificationBadge): JsonLdNode | null {
  if (badge.sellerClaim !== false || badge.issuer === undefined) return null;
  return {
    '@type': 'Certification',
    name: badge.label,
    issuedBy: { '@type': 'Organization', name: badge.issuer },
    ...(badge.validUntil === undefined ? {} : { expires: badge.validUntil }),
  };
}

/** The one Offer node of an offer; the caller checks the price is positive. */
function offerNode(offer: ProductOffer, url: string, origin: string): JsonLdNode {
  const price = decimalPrice(offer.price);
  return {
    '@type': 'Offer',
    url,
    price,
    priceCurrency: offer.price.currency,
    // Every price on the page is shown "including GST" (inferred in the plan; see the PR).
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      price,
      priceCurrency: offer.price.currency,
      valueAddedTaxIncluded: true,
    },
    // Same rule as the buy button: a limit of 0 units is out of stock.
    availability: `${SCHEMA}/${offer.lowStock === 0 ? 'OutOfStock' : 'InStock'}`,
    itemCondition: `${SCHEMA}/NewCondition`,
    seller: {
      '@type': 'Organization',
      name: offer.seller.name,
      ...(sellerHref(offer.seller.slug) === undefined
        ? {}
        : { url: absolute(sellerHref(offer.seller.slug)!, origin) }),
    },
  };
}

const hasPrice = (offer: ProductOffer): boolean =>
  Number.isSafeInteger(offer.price.amount) && offer.price.amount > 0;

/** The most `additionalProperty` entries of a Product node. */
const MAX_PROPERTIES = 30;

/**
 * The listed specifications as `additionalProperty` (name and value as the page shows them, in
 * plain text); a row whose name or value is empty once cleaned is left out.
 */
function propertiesOf(product: ProductDetail): JsonLdNode[] {
  return product.specifications
    .flatMap((row): JsonLdNode[] => {
      const name = plainText(row.label);
      const value = plainText(row.value);
      return name === '' || value === '' ? [] : [{ '@type': 'PropertyValue', name, value }];
    })
    .slice(0, MAX_PROPERTIES);
}

/**
 * The Product node of a product page (merchant listing): ONE Offer, the buy box's offer, never an
 * AggregateOffer. None when that offer has no positive price.
 *
 * A product with several Variants is a `ProductGroup`: the group carries the shared facts, and
 * `hasVariant` holds one Product per Variant with its own link (`?v=`) and its lowest-priced
 * offer. The page's own canonical link stays without `?v=`. Variants with no positive price are
 * left out; with none left there is no node.
 *
 * @param url the page's absolute canonical URL
 */
export function productStructuredData(
  product: ProductDetail,
  origin: string,
  url: string,
): JsonLdNode | null {
  const variants = product.variants;
  const [offer] = product.offers;
  if (variants === undefined && !hasPrice(offer)) return null;
  const images = product.photos.flatMap((photo) => imageUrl(photo, origin) ?? []);
  const description = Array.from(plainText(product.description)).slice(0, DESCRIPTION_MAX).join('');
  const properties = propertiesOf(product);
  const shared = {
    name: plainText(product.name),
    ...(images.length === 0 ? {} : { image: images }),
    ...(description === '' ? {} : { description }),
    // The brand entity of the product (its active brand's page), never a text a seller typed.
    ...(product.brand === undefined
      ? {}
      : {
          brand: {
            '@type': 'Brand',
            name: plainText(product.brand.name),
            url: absolute(`/brands/${encodeURIComponent(product.brand.slug)}`, origin),
          },
        }),
    ...(properties.length === 0 ? {} : { additionalProperty: properties }),
  };
  const certificationsOf = (of: ProductOffer) => {
    const list = of.certifications.flatMap((badge) => certificationOf(badge) ?? []);
    return list.length === 0 ? {} : { hasCertification: list };
  };
  if (variants === undefined) {
    return {
      '@type': 'Product',
      ...shared,
      ...certificationsOf(offer),
      offers: offerNode(offer, url, origin),
    };
  }
  const has = variants.flatMap((variant, index): JsonLdNode[] => {
    const best =
      variant.offers.find((o) => hasPrice(o) && o.lowStock !== 0) ?? variant.offers.find(hasPrice);
    if (best === undefined) return [];
    const link = `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(variant.id)}`;
    return [
      {
        '@type': 'Product',
        name: plainText(`${product.name} - ${variant.label ?? `Option ${index + 1}`}`),
        ...certificationsOf(best),
        offers: offerNode(best, link, origin),
      },
    ];
  });
  if (has.length === 0) return null;
  return {
    '@type': 'ProductGroup',
    productGroupID: product.id,
    ...shared,
    // The axis is the unit label until variants have typed axes (size today).
    variesBy: [`${SCHEMA}/size`],
    hasVariant: has,
  };
}

/** One visible crumb: a page of the site, or the current page (no path). */
export interface BreadcrumbStep {
  readonly name: string;
  readonly path?: string;
}

/**
 * The BreadcrumbList of the visible crumbs, in order. The last step may have no path; a list of
 * fewer than two steps is none. "Browse products" opens a panel, not a page: callers leave it out.
 */
export function breadcrumbStructuredData(
  steps: readonly BreadcrumbStep[],
  origin: string,
): JsonLdNode | null {
  if (steps.length < 2) return null;
  return {
    '@type': 'BreadcrumbList',
    itemListElement: steps.map((step, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: plainText(step.name),
      ...(step.path === undefined ? {} : { item: absolute(step.path, origin) }),
    })),
  };
}

/**
 * A category page as a schema.org CollectionPage (categories C6): its name, its canonical URL and
 * its description, as plain text. Given only on an indexable page of a listed host.
 */
export function collectionPageStructuredData(page: {
  readonly name: string;
  readonly description: string;
  readonly url: string;
}): JsonLdNode {
  return {
    '@type': 'CollectionPage',
    name: plainText(page.name),
    url: page.url,
    description: plainText(page.description).slice(0, DESCRIPTION_MAX),
  };
}

/**
 * A product page's nodes: the Product and its BreadcrumbList. None at all when the product has
 * no Product node (no positive price).
 */
export function productPageStructuredData(
  product: ProductDetail,
  crumbs: readonly BreadcrumbStep[],
  origin: string,
  url: string,
): JsonLdNode[] {
  const node = productStructuredData(product, origin, url);
  if (node === null) return [];
  const trail = breadcrumbStructuredData(crumbs, origin);
  return trail === null ? [node] : [node, trail];
}

/** The home page's WebSite and OnlineStore nodes, with the business facts that are known. */
export function homeStructuredData(
  store: string,
  origin: string,
  business: StoreBusinessInfo = {},
): JsonLdNode[] {
  const url = absolute('/', origin);
  return [
    { '@type': 'WebSite', name: store, url },
    { '@type': 'OnlineStore', name: store, url, ...businessProperties(business, store) },
  ];
}

/**
 * A brand page's nodes: the Brand and its BreadcrumbList. The brand's `url` is its canonical page;
 * `logo` only when the brand has a logo an https or site image can be built for.
 *
 * @param url the page's absolute canonical URL
 */
export function brandPageStructuredData(
  brand: Brand,
  crumbs: readonly BreadcrumbStep[],
  origin: string,
  url: string,
): JsonLdNode[] {
  const logo = imageUrl(brand.logo?.src, origin);
  const description = brand.summary === undefined ? '' : plainText(brand.summary);
  const node: JsonLdNode = {
    '@type': 'Brand',
    name: plainText(brand.name),
    url,
    ...(description === '' ? {} : { description }),
    ...(logo === undefined ? {} : { logo }),
  };
  const trail = breadcrumbStructuredData(crumbs, origin);
  return trail === null ? [node] : [node, trail];
}
