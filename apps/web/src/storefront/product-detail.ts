import { formatDate } from '../format/date.ts';
import { formatMoney } from '../format/money.ts';
import { formatNumber } from '../format/number.ts';
import { intlLocale } from '../i18n/locale.ts';
import { isBrandSlug } from './brands.ts';
import { categoryTrailOf, type CategoryNode } from './category-path.ts';
import { imageRefsOf, photoSetOf, zoomPhotoOf, type PhotoUrl } from './photos.ts';
import { storeLogoOf } from './real-sellers.ts';
import { defaultVariantOf } from './variants.ts';
import { isShowableSale, packDateOf } from './pack-date.ts';
import { onSale } from './sale.ts';
import type {
  CertificationBadge,
  Money,
  ProductDetail,
  ProductOffer,
  ProductSpecification,
  ProductVariant,
  ProductVariantType,
} from './types.ts';

// The product page's read of the API (`GET search/product-detail/:productId`, PR #450) and its
// mapping to the page's own shape. What the API does not have yet stays empty and the page hides
// it: similar products, the seller's city, "selling since", ratings and delivery window.

/** Money as the API sends it: minor units as a decimal string. */
interface MoneyBody {
  readonly amount: string;
  readonly currency: string;
}

export interface ProductDetailBody {
  readonly productId: string;
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
  readonly categoryIds: readonly string[];
  /** The product's active brand (`slug`, `name`) or null; untrusted, read through {@link brandRefOf}. */
  readonly brand?: unknown;
  /** Attribute values grouped by family group; untrusted, read through {@link specificationsOf}. */
  readonly specifications?: unknown;
  /** Photo references (`imageId`, size, alt), at most 8; read through {@link imageRefsOf}. */
  readonly images?: unknown;
  /** Photos a Variant shows (`variantId`, `imageIds`); untrusted, read through {@link variantPhotosOf}. */
  readonly variantImages?: unknown;
  /** How the Variants are chosen; untrusted (and absent from an older API), read through {@link choicesOf}. */
  readonly variantTypes?: unknown;
  readonly offers: readonly {
    readonly offerId: string;
    readonly sellerId: string;
    readonly seller: {
      readonly storeName: string | null;
      /** The URL slug of the seller's public page; absent when the store has none. */
      readonly storeSlug?: string;
      /** The published store's logo; untrusted, read through `storeLogoOf`. */
      readonly logo?: unknown;
      readonly minimumOrder?: MoneyBody | null;
    };
    /** Certification badges (live from certification); untrusted, read through {@link badgesOf}. */
    readonly badges?: unknown;
    readonly units: readonly {
      readonly variantId: string;
      readonly label: string | null;
      /** The Variant's option on each variant type; untrusted, read through {@link choicesOf}. */
      readonly axes?: unknown;
      readonly price: MoneyBody;
      readonly taxInclusive: boolean;
      readonly special: { readonly endsAt: string } | null;
      /** What the unit costs now while a sale lowers it (absent from an older API). */
      readonly sale?: { readonly price: MoneyBody; readonly packDate?: unknown } | null;
      /** The earlier price the was-price rule allows to strike through (absent: an older API). */
      readonly regularPrice?: MoneyBody | null;
      readonly stock: {
        readonly status: 'in-stock' | 'low' | 'out';
        readonly onlyLeft: number | null;
      };
    }[];
  }[];
}

/** The texts the mapping needs, in the page's language. */
export interface ProductDetailLabels {
  readonly minimum: (amount: string) => string;
  readonly noMinimum: string;
  /** The "Yes" and "No" of a yes/no specification. */
  readonly yes?: string;
  readonly no?: string;
  /** The heading of a specification group by its code (a code the page has no word for: undefined). */
  readonly group?: (code: string) => string | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Whether a path id can name a product of the API (catalog ids are UUIDs). */
export const isProductId = (id: string): boolean => UUID.test(id);

const TYPE_CODE = /^[a-z][a-z0-9-]{1,31}$/u;
const ARTWORK_KEY = /^[a-z][a-z0-9-]{0,63}$/u;
const ISO_DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/u;
const MAX_BADGES = 10;
const MAX_TEXT = 200;

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TEXT;

/** A real calendar date written `YYYY-MM-DD`. */
function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/**
 * One badge of the API, checked field by field: a badge with any field missing, of the wrong type
 * or out of shape is dropped whole, never shown in part.
 */
function badgeOf(raw: unknown): CertificationBadge | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.typeCode !== 'string' || !TYPE_CODE.test(b.typeCode)) return null;
  if (!isText(b.typeName)) return null;
  if (b.basis !== 'SELLER' && b.basis !== 'MANUFACTURER') return null;
  if (typeof b.sellerClaim !== 'boolean' || typeof b.verifiedWithIssuer !== 'boolean') return null;
  if (b.issuerName !== null && !isText(b.issuerName)) return null;
  if (b.validUntilLocalDate !== null && !isIsoDate(b.validUntilLocalDate)) return null;
  // The seal artwork is display only: a key out of shape (or none) draws the seal by its type.
  const artwork =
    typeof b.artworkKey === 'string' && ARTWORK_KEY.test(b.artworkKey) ? b.artworkKey : undefined;
  return {
    type: b.typeCode,
    label: b.typeName,
    ...(artwork === undefined ? {} : { artwork }),
    basis: b.basis,
    sellerClaim: b.sellerClaim,
    verifiedWithIssuer: b.verifiedWithIssuer,
    ...(b.issuerName === null ? {} : { issuer: b.issuerName }),
    ...(b.validUntilLocalDate === null ? {} : { validUntil: b.validUntilLocalDate }),
  };
}

/**
 * The badges of an offer from the untrusted body: absent or not a list is none; a malformed badge
 * is dropped; one badge per type (the first), at most {@link MAX_BADGES}.
 */
export function badgesOf(raw: unknown): CertificationBadge[] {
  if (!Array.isArray(raw)) return [];
  const out: CertificationBadge[] = [];
  for (const item of raw as unknown[]) {
    const badge = badgeOf(item);
    if (badge === null || out.some((seen) => seen.type === badge.type)) continue;
    out.push(badge);
    if (out.length === MAX_BADGES) break;
  }
  return out;
}

/**
 * The brand of the product from the untrusted body: a slug of the brand page's shape and a name, or
 * none (absent, null or malformed is no brand, never half a link).
 */
export function brandRefOf(raw: unknown): ProductDetail['brand'] {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { slug, name } = raw as Record<string, unknown>;
  return isBrandSlug(slug) && isText(name) ? { slug, name } : undefined;
}

const MAX_SPECS = 60;
const MAX_LIST = 20;
const GROUP_CODE = /^[a-z][a-z0-9_-]{0,63}$/u;
const DECIMAL = /^-?[0-9]{1,15}(\.[0-9]{1,9})?$/u;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A decimal string (up to 15 integer and 9 fraction digits) as the language writes it, Latin
 * digits, without passing through a floating point number: the digits shown are the digits stored.
 */
function decimalText(value: string, locale: string): string {
  const negative = value.startsWith('-');
  const [whole = '0', fraction] = (negative ? value.slice(1) : value).split('.');
  const text = formatNumber(BigInt(whole), locale) + (fraction === undefined ? '' : `.${fraction}`);
  // "-0" and "-0.0" are zero, not a negative number.
  const zero = /^0*(\.0*)?$/u.test(value.replace('-', ''));
  return negative && !zero ? `-${text}` : text;
}

/** One specification value as the line a buyer reads; null when it is malformed (never half a row). */
function specificationValueOf(
  raw: unknown,
  locale: string,
  labels: ProductDetailLabels,
): string | null {
  if (!isRecord(raw)) return null;
  switch (raw.kind) {
    case 'text':
      return isText(raw.text) ? raw.text : null;
    case 'list': {
      if (!Array.isArray(raw.items)) return null;
      const items = (raw.items as unknown[]).filter(isText).slice(0, MAX_LIST);
      // The language's own separator, with no "and" (a Persian list uses «،»).
      return items.length === 0
        ? null
        : new Intl.ListFormat(intlLocale(locale), { style: 'short', type: 'unit' }).format(items);
    }
    case 'number':
      return typeof raw.value === 'string' && DECIMAL.test(raw.value)
        ? decimalText(raw.value, locale)
        : null;
    case 'measure':
      // The number as the language writes it, then the unit's own label (never its code).
      return typeof raw.value === 'string' && DECIMAL.test(raw.value) && isText(raw.unitLabel)
        ? `${decimalText(raw.value, locale)} ${raw.unitLabel}`
        : null;
    case 'boolean':
      return typeof raw.value === 'boolean'
        ? raw.value
          ? (labels.yes ?? 'Yes')
          : (labels.no ?? 'No')
        : null;
    case 'date':
      return isIsoDate(raw.value) ? formatDate(raw.value, locale, { dateStyle: 'long' }) : null;
    default:
      return null;
  }
}

/**
 * The specification rows of the product page from the untrusted body, in the API's order: one row
 * per attribute, tagged with its group's code. A row with any field missing, of the wrong type or
 * out of shape is dropped whole; a group's heading is for the page to show when there are several.
 */
export function specificationsOf(
  raw: unknown,
  locale: string,
  labels: ProductDetailLabels,
): ProductSpecification[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductSpecification[] = [];
  const seen = new Set<string>();
  for (const group of raw as unknown[]) {
    if (!isRecord(group) || typeof group.groupCode !== 'string') continue;
    if (!GROUP_CODE.test(group.groupCode) || !Array.isArray(group.specifications)) continue;
    const heading = labels.group?.(group.groupCode);
    for (const item of group.specifications as unknown[]) {
      if (out.length >= MAX_SPECS) return out;
      if (!isRecord(item) || typeof item.code !== 'string' || seen.has(item.code)) continue;
      const value = specificationValueOf(item.value, locale, labels);
      if (!isText(item.name) || value === null) continue;
      seen.add(item.code);
      out.push({
        code: item.code,
        label: item.name,
        value,
        group: group.groupCode,
        ...(heading === undefined ? {} : { groupLabel: heading }),
      });
    }
  }
  return out;
}

/** API money as the page's; null when the amount is not a safe whole number of minor units. */
function moneyOf(body: MoneyBody): Money | null {
  if (!/^[0-9]{1,15}$/u.test(body.amount)) return null;
  return { amount: Number(body.amount), currency: body.currency };
}

type BodyOffer = ProductDetailBody['offers'][number];
type BodyUnit = BodyOffer['units'][number];

const STORE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** The slug of a seller page as the API gave it, or undefined when it is not a usable one. */
function storeSlugOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 50 && STORE_SLUG.test(value)
    ? value
    : undefined;
}

/** One offer shown with one of its units (its priced Variant); null when it cannot be shown. */
function offerOf(
  offer: BodyOffer,
  unit: BodyUnit,
  locale: string,
  labels: ProductDetailLabels,
): ProductOffer | null {
  const name = offer.seller.storeName;
  const slug = storeSlugOf(offer.seller.storeSlug);
  // The picture's address is under the store's own page, so a store without one shows the tile.
  const logoImage = slug === undefined ? undefined : storeLogoOf(slug, offer.seller.logo);
  const price = moneyOf(unit.price);
  if (price === null || name === null) return null;
  const minimum = offer.seller.minimumOrder;
  const badges = badgesOf(offer.badges);
  const sale = unit.sale === undefined || unit.sale === null ? null : moneyOf(unit.sale.price);
  const was =
    unit.regularPrice === undefined || unit.regularPrice === null
      ? null
      : moneyOf(unit.regularPrice);
  const minimumMoney = minimum === undefined || minimum === null ? null : moneyOf(minimum);
  const shown: ProductOffer = {
    id: offer.offerId,
    variantId: unit.variantId,
    // The card line "<type> certificate checked" is for a certificate the platform checked, not a
    // seller's own declaration, and not a manufacturer's.
    seller: {
      id: offer.sellerId,
      ...(slug === undefined ? {} : { slug }),
      name,
      ...(logoImage === undefined ? {} : { logoImage }),
      certificates: badges
        .filter((badge) => badge.basis === 'SELLER' && badge.sellerClaim !== true)
        .map((badge) => ({ type: badge.type, name: badge.label })),
    },
    price,
    ...(unit.special === null || unit.special === undefined ? {} : { onSpecial: true }),
    ...(was === null || was.currency !== price.currency || was.amount <= price.amount
      ? {}
      : { wasPrice: was }),
    certifications: badges,
    ...(unit.stock.status === 'out'
      ? { lowStock: 0 }
      : unit.stock.status === 'low' && unit.stock.onlyLeft !== null
        ? { lowStock: unit.stock.onlyLeft }
        : {}),
    ...(minimum === null
      ? { minimumOrder: labels.noMinimum }
      : minimumMoney === null
        ? {}
        : { minimumOrder: labels.minimum(formatMoney(minimumMoney, locale, { whole: true })) }),
  };
  return onSale(
    shown,
    sale === null || !isShowableSale(unit.sale?.packDate)
      ? undefined
      : {
          price: sale,
          was: was ?? undefined,
          varies: false,
          packDate: packDateOf(unit.sale?.packDate),
        },
  );
}

/**
 * The Variants of the answer in the owner's order (the order they first appear, offer by offer,
 * unit by unit), each with its offers. A single Variant keeps the API's offer order (the featured
 * offer first); with several, a Variant's sellers are listed in stock first, then lowest price first.
 */
function variantsOf(
  body: ProductDetailBody,
  locale: string,
  labels: ProductDetailLabels,
): ProductVariant[] {
  const order: string[] = [];
  const names = new Map<string, string | undefined>();
  const offersOf = new Map<string, ProductOffer[]>();
  for (const offer of body.offers) {
    for (const unit of offer.units) {
      const shown = offerOf(offer, unit, locale, labels);
      if (shown === null) continue;
      if (!offersOf.has(unit.variantId)) {
        order.push(unit.variantId);
        offersOf.set(unit.variantId, []);
        names.set(unit.variantId, isText(unit.label) ? unit.label.trim() : undefined);
      }
      const list = offersOf.get(unit.variantId)!;
      // One row per seller and Variant: the first unit wins.
      if (!list.some((seen) => seen.id === shown.id)) list.push(shown);
    }
  }
  const several = order.length > 1;
  return order.flatMap((id): ProductVariant[] => {
    const list = offersOf.get(id)!;
    // A seller that has stock comes before one that has not, then the lowest price.
    const sorted = several
      ? list.toSorted(
          (a, b) =>
            Number(a.lowStock === 0) - Number(b.lowStock === 0) || a.price.amount - b.price.amount,
        )
      : list;
    const [first, ...rest] = sorted;
    if (first === undefined) return [];
    const label = names.get(id);
    return [
      {
        id,
        ...(label === undefined ? {} : { label }),
        inStock: sorted.some((o) => o.lowStock !== 0),
        offers: [first, ...rest],
      },
    ];
  });
}

/**
 * The Variant a `?v=` value names, or undefined when it names none of the product's Variants
 * (absent, repeated, malformed or unknown: the page then opens on its default).
 */
export function variantFromParam(
  product: Pick<ProductDetail, 'variants'>,
  raw: string | readonly string[] | undefined,
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const wanted = raw.toLowerCase();
  return product.variants?.find((variant) => variant.id.toLowerCase() === wanted)?.id;
}

/**
 * The seller a `?s=` value names, or undefined when it names none of the product's sellers
 * (absent, repeated, malformed or unknown: the buy box then shows the default offer).
 */
export function sellerFromParam(
  product: Pick<ProductDetail, 'offers' | 'variants'>,
  raw: string | readonly string[] | undefined,
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const wanted = raw.toLowerCase();
  const offers = [...product.offers, ...(product.variants ?? []).flatMap((v) => v.offers)];
  return offers.find((o) => o.seller.id.toLowerCase() === wanted)?.seller.id;
}

/**
 * The positions in `shown` of the photos each Variant picked: a Variant id to indexes, main photo
 * first. An entry that is not the expected shape, a photo that is not one of the product's shown
 * photos and a repeated photo are dropped on their own; a Variant left with none is absent (it
 * shows the product's photos).
 */
function variantPhotosOf(raw: unknown, shown: readonly string[]): Map<string, number[]> {
  const found = new Map<string, number[]>();
  if (!Array.isArray(raw)) return found;
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { variantId, imageIds } = entry as { variantId?: unknown; imageIds?: unknown };
    if (typeof variantId !== 'string' || !Array.isArray(imageIds)) continue;
    const indexes: number[] = [];
    for (const id of imageIds as unknown[]) {
      const at = typeof id === 'string' ? shown.indexOf(id) : -1;
      if (at >= 0 && !indexes.includes(at)) indexes.push(at);
    }
    if (indexes.length > 0) found.set(variantId, indexes);
  }
  return found;
}

const OPTION_CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
const SWATCH = /^#[0-9A-Fa-f]{6}$/u;
const DISPLAY_STYLES = ['buttons', 'swatches', 'dropdown'] as const;
const MAX_VARIANT_TYPES = 5;

/** One variant type from the untrusted body, or null when any part a choice needs is malformed. */
function variantTypeOf(raw: unknown): ProductVariantType | null {
  if (!isRecord(raw) || typeof raw.code !== 'string' || !OPTION_CODE.test(raw.code)) return null;
  if (!isText(raw.name) || !Array.isArray(raw.options)) return null;
  const options: ProductVariantType['options'][number][] = [];
  for (const option of raw.options as unknown[]) {
    if (!isRecord(option) || typeof option.code !== 'string') return null;
    if (!OPTION_CODE.test(option.code) || !isText(option.label)) return null;
    // The colour reaches a style attribute: anything but six hex digits is no colour.
    const swatch =
      typeof option.swatch === 'string' && SWATCH.test(option.swatch) ? option.swatch : undefined;
    options.push({
      code: option.code,
      label: option.label.trim(),
      ...(swatch === undefined ? {} : { swatch }),
    });
  }
  return {
    code: raw.code,
    name: raw.name.trim(),
    // A style this page does not know yet shows as buttons.
    displayStyle: DISPLAY_STYLES.find((style) => style === raw.displayStyle) ?? 'buttons',
    options,
  };
}

/**
 * The variant types of the page and each shown Variant's option on them, or undefined when they do
 * not name every shown Variant exactly once (an older API, a malformed or partial answer): the
 * picker then lists the Variants by label, never a choice that hides one. Options no shown Variant
 * has are left out.
 */
function choicesOf(
  body: ProductDetailBody,
  shown: readonly ProductVariant[],
):
  | { readonly types: ProductVariantType[]; readonly of: ReadonlyMap<string, readonly string[]> }
  | undefined {
  if (!Array.isArray(body.variantTypes) || shown.length < 2) return undefined;
  const raw = body.variantTypes as unknown[];
  if (raw.length === 0 || raw.length > MAX_VARIANT_TYPES) return undefined;
  const types = raw.flatMap((type) => variantTypeOf(type) ?? []);
  if (types.length !== raw.length || new Set(types.map((t) => t.code)).size !== types.length) {
    return undefined;
  }
  const axesOf = new Map(
    body.offers.flatMap((offer) => offer.units.map((unit) => [unit.variantId, unit.axes] as const)),
  );
  const of = new Map<string, readonly string[]>();
  for (const { id } of shown) {
    const axes = axesOf.get(id);
    if (!Array.isArray(axes) || axes.length !== types.length) return undefined;
    const choice = types.flatMap((type) => {
      const axis = (axes as unknown[]).find((a) => isRecord(a) && a.typeCode === type.code);
      const code = isRecord(axis) ? axis.optionCode : undefined;
      return type.options.filter((option) => option.code === code).map((option) => option.code);
    });
    if (choice.length !== types.length) return undefined;
    of.set(id, choice);
  }
  const all = [...of.values()];
  if (new Set(all.map((choice) => choice.join(' '))).size !== all.length) return undefined;
  return {
    types: types.map((type, i) => ({
      ...type,
      options: type.options.filter((option) => all.some((choice) => choice[i] === option.code)),
    })),
    of,
  };
}

/**
 * The page's product from the API answer, or undefined when no offer can be shown. Each Variant
 * keeps the sellers that sell it; the page opens on the default Variant ({@link defaultVariantOf}).
 * A seller without a public store name is left out. "Only N left" is the API's `onlyLeft` in the
 * low band; out of stock is a limit of 0, so Add to cart is disabled.
 */
export function productDetailOf(
  body: ProductDetailBody,
  locale: string,
  labels: ProductDetailLabels,
  photo: PhotoUrl | null = null,
  /** The department slug of each category id (./departments.ts); empty without the tree. */
  departments: ReadonlyMap<string, string> = new Map(),
  /** The live category tree, for the breadcrumb's path (./category-path.ts); empty without it. */
  tree: readonly CategoryNode[] = [],
): ProductDetail | undefined {
  const refs = photo === null ? [] : imageRefsOf(body.images);
  // Both sizes or neither: an id the builder refuses drops that photo from all lists.
  const shots = refs.flatMap((ref) => {
    const large = photo?.(body.productId, ref.imageId, 'large');
    const thumb = photo?.(body.productId, ref.imageId, 'thumb');
    const set = photo === null ? undefined : photoSetOf(photo, body.productId, ref, 'large');
    const zoom = photo === null ? undefined : zoomPhotoOf(photo, body.productId, ref);
    return large === undefined || thumb === undefined || set === undefined || zoom === undefined
      ? []
      : [{ id: ref.imageId, large, thumb, set, zoom }];
  });
  // The link preview is the first photo's (the one the page shows first).
  const preview =
    photo === null || shots[0] === undefined ? undefined : photo(body.productId, shots[0].id, 'og');
  const picks = variantPhotosOf(
    body.variantImages,
    shots.map((shot) => shot.id),
  );
  const shown = variantsOf(body, locale, labels);
  const choices = choicesOf(body, shown);
  const all = shown.map((variant) => {
    const photoIndexes = picks.get(variant.id);
    const choice = choices?.of.get(variant.id);
    return {
      ...variant,
      ...(photoIndexes === undefined ? {} : { photoIndexes }),
      ...(choice === undefined ? {} : { choice }),
    };
  });
  const [firstVariant, secondVariant, ...restVariants] = all;
  if (firstVariant === undefined) return undefined;
  const variants =
    secondVariant === undefined
      ? undefined
      : ([firstVariant, secondVariant, ...restVariants] as const);
  const offers = variants === undefined ? firstVariant.offers : defaultVariantOf(variants).offers;
  // The API sends category ids; the tree turns them into the breadcrumb's path. A tree that knows
  // none of them (or did not answer) gives no path, never the raw id.
  const trail = categoryTrailOf(tree, body.categoryIds);
  return {
    id: body.productId,
    name: body.name,
    // The department of the product's first category: its illustration without photos. An id
    // the tree does not know gives none.
    category: departments.get(body.categoryIds[0] ?? '') ?? '',
    ...(trail === undefined ? {} : { categoryTrail: trail }),
    description: body.description ?? body.shortDescription ?? '',
    specifications: specificationsOf(body.specifications, locale, labels),
    ...(brandRefOf(body.brand) === undefined ? {} : { brand: brandRefOf(body.brand)! }),
    photos: shots.map((shot) => shot.large),
    ...(shots.length > 0 ? { photoSets: shots.map((shot) => shot.set) } : {}),
    ...(shots.length > 0 ? { photoZooms: shots.map((shot) => shot.zoom) } : {}),
    ...(preview === undefined ? {} : { previewImage: preview }),
    ...(shots.length > 1 ? { photoThumbs: shots.map((shot) => shot.thumb) } : {}),
    offers,
    ...(variants === undefined ? {} : { variants }),
    ...(choices === undefined ? {} : { variantTypes: choices.types }),
    similar: [],
  };
}
