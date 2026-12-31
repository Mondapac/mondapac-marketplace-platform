import 'server-only';
import type { Invoice } from '@mondapac/ui';
import { cookies, headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { friendOfferOf, type FriendOffer } from '../invite/friend-offer.ts';
import { apiGet, apiGetBytes, READ_TIMEOUT_MS, type ApiRead } from './api.ts';
import { hasSessionCookie, sessionGet } from './session.ts';
import { sessionCookieNames } from './session-relay.ts';
import { isProductId, productDetailOf, type ProductDetailBody } from './product-detail.ts';
import { loadPageStoreHours } from '../store-hours/store-hours-source.ts';
import {
  publicStoreOf,
  publicStorePageOf,
  directoryOf,
  directoryResultsOf,
  sellerResultsOf,
  shopOf,
  type Directory,
  type DirectoryStore,
  type PublicStore,
} from './real-sellers.ts';
import { validChatUrl, validSupportEmail, type AssistantBase } from '../assistant/assistant.ts';
import { liveCartOf, type LiveCart } from '../cart/live-cart.ts';
import { categoriesOf, loadHome, type HomeContent } from './home-source.ts';
import { readOnce, treeOf } from './category-tree.ts';
import { departmentsOf } from './departments.ts';
import { brandImages, photoUrls } from './photo-source.ts';
import { tileBackgroundOf } from './tile-background.ts';
import {
  offersChunkOf,
  offersFacetsOf,
  offersPath,
  type OffersPage,
  type StoreOffers,
  withCurrentChoices,
} from './offers.ts';
import { storeOfferLinesOf } from './store-offers.ts';
import { withOffersChoice, type OffersFilter } from '../offers/offers-filter.ts';
import { sampleOffers } from './sample-offers.ts';
import { sampleSuggestions } from './sample-suggest.ts';
import { suggestOf } from './suggest-source.ts';
import type { SuggestAnswer } from '../search/suggest-types.ts';
import { loadSlides as readSlides, type SlideScope } from './slides-source.ts';
import { loadShellContent, SUPPORT_CONTACT_PATH, supportEmailOf } from './shell-source.ts';
import { STORE_PAGE_SIZE, storeProductsPath } from './store-products.ts';
import type { ProductPage } from './catalog.ts';
import { productsPage, walkPage, WALK_CHUNK } from './product-walk.ts';
import {
  BRAND_PAGE_SIZE,
  BRAND_PREVIEW_SIZE,
  brandIndexOf,
  brandMoveOf,
  brandOf,
  brandPageOf,
  brandProductsPath,
  brandReadPath,
  isBrandSlug,
} from './brands.ts';
import { sampleBrandIndex, sampleBrandPage } from './sample-brands.ts';
import { SAMPLE_ACCOUNT } from './sample-account.ts';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from './sample-cart.ts';
import { sampleDeliveryOptions } from './sample-delivery-options.ts';
import { SAMPLE_DELIVERY_LOCATOR } from './sample-delivery.ts';
import { openAreaNames } from '../delivery/open-areas.ts';
import { readMapConfigWith, readSearchCountryWith } from '../delivery/map-key-source.ts';
import { sampleProduct } from './sample-product.ts';
import { sampleSeller } from './sample-seller.ts';
import { SAMPLE_SELLER_SIGN_UP } from './sample-seller-sign-up.ts';
import {
  cardSetup,
  stripeMode,
  cardSetupOf,
  storefrontApiConfig,
  storefrontHostFor,
} from './config.ts';
import { LOCAL_HOST } from './hosts.ts';
import { sellerSignInUrls } from './seller-sign-in.ts';
import {
  callSellerSignUp,
  signUpRulesOf,
  type SellerSignUpCall,
  type SellerSignUpRules,
} from './seller-sign-up-api.ts';
import {
  callAreaWaiting,
  callAreaWaitingLink,
  type AreaWaitingAnswer,
  type AreaWaitingInput,
  type AreaWaitingLinkAnswer,
  type AreaWaitingStep,
} from '../sell/area-waiting-api.ts';
import { callSupportMessage, type SupportMessageAnswer } from '../help/support-message-api.ts';
import type { ContactInput } from '../help/contact-rules.ts';
import { DEFAULT_SELLER_SORT } from '../sellers/sellers-state.ts';
import { sampleSellers } from './sample-sellers.ts';
import { sampleClosedStore, sampleUnavailableProduct } from './sample-unavailable.ts';
import { localeParam } from '../i18n/locale.ts';
import { categoriesPath, productDetailPath } from './language-query.ts';
import { loadSellerRings } from '../reviews/reviews-source.ts';
import { SELLER_RATINGS_SHOWN } from './features.ts';
import { withSellerRings } from './seller-rings.ts';
import {
  keepAreaMapAnswer,
  keepCardFormAnswer,
  keepBrandAnswer,
  keepProductAnswer,
  keepStoreAnswer,
} from './page-read-cache.ts';
import { orderReferencesOf } from '../account/customer-api.ts';
import { isTimeZone } from '../format/instant.ts';
import {
  accountOrderOf,
  accountOrdersOf,
  isOrderId,
  orderTabCountsOf,
  shipToLine,
  toCollect,
  withPickupAddresses,
} from '../account/live-orders.ts';
import type {
  AreaCheckSource,
  AccountOrder,
  AccountSource,
  BrandIndex,
  BrandMove,
  BrandPage,
  CartSource,
  CheckoutSource,
  ClosedStore,
  DeliveryAreaAnswer,
  DeliveryLocatorSource,
  DeliveryOptionsAnswer,
  PayAnswer,
  PayRequest,
  ProductDetail,
  QuoteAddress,
  SellerQuery,
  SellerResults,
  SellerShop,
  SellerAreaAnswer,
  SellerSignUpAnswer,
  SellerSignUpSetup,
  SlideSet,
  StorefrontContent,
  StoreProducts,
  UnavailableProduct,
  UpcomingCashback,
} from './types.ts';

/**
 * True while any read in this file returns sample data. It turns false only when every read here
 * calls the API. It is the indexing lock: search engines cannot be let in while it is true
 * (src/seo/indexing.ts).
 *
 * Still true because, with the API on, these reads answer sample values: the shell's sellers, the
 * home and slides fallbacks, `loadCartSource`, `loadCheckout`'s customer, the start place of the
 * delivery locator, and the seller sign-up page's Market values except its area (see
 * docs/modules/storefront/storefront.md, "Delivery area on the buyer site").
 */
export const SAMPLE_DATA: boolean = true;

/**
 * The shell's content: delivery area, popular searches and the drawer categories. With API_BASE_URL set the
 * categories come from the published Browse menu and the live category tree, and the popular searches
 * from the site search settings; the delivery area is the names of the areas open for delivery, and
 * the shell holds no sellers. See ./shell-source.ts.
 */
export async function loadStorefrontContent(): Promise<StorefrontContent> {
  const content = loadShellContent(readOnce, await getLocale());
  if (storefrontApiConfig() === null) return content;
  const [shell, label] = await Promise.all([content, loadOpenAreaNames()]);
  return { ...shell, delivery: { label } };
}

/**
 * The background of a product tile behind its photo (`GET catalog/photo-tile`, photo studio 3j):
 * the Market's studio colour as #RRGGBB, or null while the studio is off, the API is off, or the
 * read fails (the tile keeps its own colour).
 */
export async function loadTileBackground(): Promise<string | null> {
  const read = await readOnce('catalog/photo-tile');
  return read.kind === 'ok' ? tileBackgroundOf(read.body) : null;
}

/**
 * The home page middle: the published home layout, the live category tree and the product
 * shelves when API_BASE_URL is set, with nothing where they answer nothing. Sample only without the
 * URL. See ./home-source.ts.
 */
export async function loadHomeContent(): Promise<HomeContent> {
  return loadHome(undefined, undefined, undefined, undefined, await getLocale());
}

/**
 * The slides of one slider position for a page (`GET storefront/slides`), each checked here: plain
 * text, site-path links, images from this app or our media origin only. Sample slides stand in
 * only while API_BASE_URL is empty; a failed read gives none. See
 * ./slides-source.ts. The home hero is read with the home page (loadHomeContent).
 */
export async function loadSlides(position: string, scope?: SlideScope): Promise<SlideSet> {
  return readSlides(position, scope);
}

/**
 * The product page's read: the product, its sellable offers and similar products, or undefined
 * when there is no such product. With the API on it asks `search/product-detail/:id` (a path id
 * that is not a product id is no product); with it off, the sample. An outage throws, so the
 * page shows the error page rather than "not found".
 */
export async function loadProduct(id: string): Promise<ProductDetail | undefined> {
  // Only the sample has paths that are not product ids; with the API on they are no product.
  if (!isProductId(id)) return storefrontApiConfig() === null ? sampleProduct(id) : undefined;
  // Shared with the proxy's existence check through the page-read cache: one API read per view.
  const locale = await getLocale();
  const read = await apiGet<ProductDetailBody>(productDetailPath(id, locale), {
    share: keepProductAnswer,
  });
  if (read.kind === 'off') return sampleProduct(id);
  if (read.kind === 'failed') {
    if (read.status === 404) return undefined;
    throw new Error('product detail unavailable');
  }
  const [t, tp, photo, tree] = await Promise.all([
    getTranslations('seller'),
    getTranslations('product'),
    photoUrls(),
    // The same read the shell makes for the menu (one per request): the product's department
    // and its breadcrumb path. A failed tree gives a page without a category.
    readOnce(categoriesPath(locale)),
  ]);
  const rows = (tree.kind === 'ok' ? treeOf(tree.body) : null) ?? [];
  const detail = productDetailOf(
    read.body,
    locale,
    {
      minimum: (amount) => t('minimum', { amount }),
      noMinimum: t('no-minimum'),
      yes: tp('spec-yes'),
      no: tp('spec-no'),
      group: (code) => (tp.has(`spec-group-${code}`) ? tp(`spec-group-${code}`) : undefined),
    },
    photo,
    departmentsOf(rows),
    rows,
  );
  return detail === undefined
    ? detail
    : withSellerRings(detail, SELLER_RATINGS_SHOWN ? loadSellerRings : () => Promise.resolve(null));
}

/**
 * The department slug of every category id, for the picture of a cart or order line. The same
 * category read the shell makes (one per request); empty when it fails, so a line then shows the
 * general icon.
 */
export async function loadDepartments(): Promise<Readonly<Record<string, string>>> {
  if (!storefrontIsLive()) return {};
  const tree = await readOnce(categoriesPath(await getLocale()));
  return Object.fromEntries(departmentsOf((tree.kind === 'ok' ? treeOf(tree.body) : null) ?? []));
}

/**
 * The sample cart's line details and each seller's delivery terms, while the API is off. With
 * the API on, the cart comes from `loadLiveCart`.
 */
export async function loadCartSource(): Promise<CartSource> {
  return Promise.resolve(SAMPLE_CART_SOURCE);
}

/**
 * The buyer's real cart for this page (`GET /cart` with the buyer's cookies), or null while the
 * API is off or when the read fails (the browser then reads it once the page is up).
 */
export async function loadLiveCart(): Promise<LiveCart | null> {
  const [read, photo, departments] = await Promise.all([
    sessionGet<unknown>('cart'),
    photoUrls(),
    loadDepartments(),
  ]);
  return read.kind === 'ok' ? liveCartOf(read.body, photo, departments) : null;
}

const AREA_MAP_PATH = 'shipping/delivery-area-map';

/** The names of the areas open for delivery, in the buyer's language; null when none is known. */
async function loadOpenAreaNames(): Promise<string | null> {
  const [read, locale] = await Promise.all([
    apiGet<unknown>(AREA_MAP_PATH, { share: keepAreaMapAnswer }),
    getLocale(),
  ]);
  return read.kind === 'ok' ? openAreaNames(read.body, locale) : null;
}

/** The delivery area of the address forms: with the API, its names; each postcode is asked. */
async function loadServiceArea(): Promise<AreaCheckSource> {
  const sample = SAMPLE_CHECKOUT.serviceArea;
  if (storefrontApiConfig() === null) return { areaCheck: 'sample', serviceArea: sample };
  return {
    areaCheck: 'api',
    serviceArea: { ...sample, name: await loadOpenAreaNames(), regionCode: null, postcodes: [] },
  };
}

/**
 * The checkout's customer, address book and delivery area. The customer is sample data until the
 * buyer's session reaches the API; with API_BASE_URL set, the area's names, a new address's region
 * and whether its postcode is delivered to come from the API. Every page's document reads it, so the
 * address dialog's search and map (`locator`) are the checkout page's own read.
 */
export async function loadCheckout(): Promise<Omit<CheckoutSource, 'locator'>> {
  const config = storefrontApiConfig();
  const [area, read] = await Promise.all([
    loadServiceArea(),
    apiGet<unknown>('checkout/card-form', { share: keepCardFormAnswer }),
  ]);
  const card = cardSetupOf(read, cardSetup(), stripeMode());
  // The Market's country (its code, a two-letter ISO country code) is where the card fields start.
  let country: string | undefined;
  if (config !== null && card.kind === 'stripe') {
    country = storefrontHostFor(config, (await headers()).get('host'))?.marketId;
  }
  return {
    ...SAMPLE_CHECKOUT,
    ...area,
    card: country === undefined || card.kind !== 'stripe' ? card : { ...card, country },
  };
}

/** What the API's postcode rule accepts (shipping `delivery-area`): printable ASCII, 1 to 16. */
const POSTCODE = /^[\x20-\x7e]{1,16}$/u;

/** A region code as the API sends it (ISO 3166-2 suffix): 1 to 3 capital letters or digits. */
const REGION = /^[A-Z0-9]{1,3}$/u;

/** The answer of a `shipping/delivery-area` read; anything but a yes or a no is `failed`. */
export function deliveryAreaAnswer(
  read: ApiRead<{ readonly delivers?: unknown; readonly region?: unknown }>,
): DeliveryAreaAnswer {
  if (read.kind !== 'ok') return { kind: read.kind };
  const { delivers, region } = read.body;
  if (typeof delivers !== 'boolean') return { kind: 'failed' };
  // An API older than the field does not send the region: the buyer is then asked for it.
  const known = typeof region === 'string' && REGION.test(region) ? region : null;
  return { kind: delivers ? 'in' : 'out', region: known };
}

/**
 * Whether the Market delivers to a postcode (shipping `GET delivery-area`, anonymous). Checkout
 * asks the same before it takes an order, so this only spares the buyer a refused order.
 */
export async function checkDeliveryArea(postcode: string): Promise<DeliveryAreaAnswer> {
  const value = postcode.trim();
  if (!POSTCODE.test(value)) return { kind: 'out', region: null };
  return deliveryAreaAnswer(
    await apiGet<{ readonly delivers?: unknown; readonly region?: unknown }>(
      `shipping/delivery-area?postcode=${encodeURIComponent(value)}`,
    ),
  );
}

/**
 * SAMPLE delivery options, for a checkout whose session is not live. With the API configured the
 * browser asks `POST orders/delivery-quotes` through the same-origin session relay, which is the
 * storefront's BFF to the real quotes; this stand-in is used only without it.
 */
export async function sampleDeliveryOptionsFor(
  _address: QuoteAddress,
  sellerIds: readonly string[],
): Promise<DeliveryOptionsAnswer> {
  if (storefrontApiConfig() !== null) return Promise.resolve({ kind: 'failed' });
  return Promise.resolve({ kind: 'ok', sellers: sampleDeliveryOptions(sellerIds) });
}

/**
 * The SAMPLE Pay of the local preview (API_BASE_URL empty): checks the order against the sample
 * delivery prices and stock and charges nothing. With the API configured, Pay goes from the
 * browser through the session relay to `orders/pay` (src/checkout/live-pay.ts), so this answers `failed`: a real cart never gets a sample "paid".
 */
export function takePayment(request: PayRequest): Promise<PayAnswer> {
  if (storefrontApiConfig() !== null) return Promise.resolve({ kind: 'failed' });
  return Promise.resolve(samplePayment(request));
}

function samplePayment(request: PayRequest): PayAnswer {
  const source = SAMPLE_CART_SOURCE;
  const sellerIds = Object.keys(request.delivery);
  const options = sampleDeliveryOptions(sellerIds);
  const changes = sellerIds.flatMap((id) => {
    const choice = request.delivery[id];
    const price = options[id]?.methods.find((m) => m.method === choice?.method)?.price;
    if (!choice || !price) return [];
    const now = price.state === 'quoted' ? price.total : { ...choice.total, amount: 0 };
    if (now.amount === choice.total.amount && now.currency === choice.total.currency) return [];
    return [{ sellerId: id, was: choice.total, now }];
  });
  // A method that is off or cannot be priced now: nothing is charged.
  if (
    sellerIds.some((id) => {
      const choice = request.delivery[id];
      const found = options[id]?.methods.find((m) => m.method === choice?.method);
      return (
        !found?.available || (found.price?.state !== 'quoted' && found.price?.state !== 'free')
      );
    })
  )
    return { kind: 'failed' };
  if (changes.length > 0) return { kind: 'price-changed', changes, options };
  const known = (id: string) => Object.hasOwn(source.items, id);
  if (Object.keys(request.lines).some((id) => !known(id))) return { kind: 'failed' };
  const stock = Object.entries(request.lines).flatMap(([id, quantity]) => {
    const left = source.items[id]?.lowStock;
    return left !== undefined && quantity > left ? [{ itemId: id, was: quantity, now: left }] : [];
  });
  if (stock.length > 0) return { kind: 'stock-changed', changes: stock };
  if (request.confirmationToken !== null) return { kind: 'failed' };
  return { kind: 'paid', reference: SAMPLE_CHECKOUT.orderReference, parts: {}, orderId: null };
}

/**
 * The Deliver to modal's service area and map extent (from the launch-area config in
 * ./sample-delivery.ts until the map provider PR), and whether its address lookup is live: the
 * API searches addresses for this host's Market. Otherwise the stubbed lookup. The made-up addresses and suburbs of the sample are offered only without the
 * API; with it on they are left out, so the stub finds no address and names no suburb (the modal
 * says "No match") instead of presenting made-up places as real.
 */
export async function loadDeliveryLocator(): Promise<DeliveryLocatorSource> {
  const incoming = await headers();
  const config = storefrontApiConfig();
  const live = (await readSearchCountryWith(config, incoming)) !== null;
  const map = live ? await readMapConfigWith(config, incoming) : null;
  // With the API, the outline is the real ServiceArea one, fetched by the modal when it opens
  // (FE-098); the sample shape is never shown next to real answers.
  const base: DeliveryLocatorSource =
    config === null
      ? SAMPLE_DELIVERY_LOCATOR
      : {
          ...SAMPLE_DELIVERY_LOCATOR,
          area: { name: await loadOpenAreaNames(), boundary: [] },
          outlineFromApi: true,
          addresses: [],
          suburbs: [],
        };
  if (!live) return base;
  return map ? { ...base, live, map } : { ...base, live };
}

/** The display name of a ServiceArea code ("greater-brisbane"); the code itself when unnamed. */
async function areaNames(): Promise<(code: string) => string> {
  const t = await getTranslations('areas');
  return (code) => (t.has(code) ? t(code) : code);
}

/** The API answered something other than the expected status and shape. */
class SellerReadFailed extends Error {
  constructor() {
    super('the store read failed');
  }
}

const STORE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const INVITE_TOKEN = /^[A-Za-z0-9_-]{8,200}$/;

/**
 * The store address an invite link leads to (`GET customers/store-invitations/:token`, anonymous),
 * or undefined for an unknown, revoked or expired link, a store not public now, a malformed token,
 * an outage and the sample (no API). Never cached: the token is a credential.
 */
export async function loadInvitedStoreSlug(token: string): Promise<string | undefined> {
  if (!INVITE_TOKEN.test(token)) return undefined;
  const answer = await apiGet<unknown>(`customers/store-invitations/${encodeURIComponent(token)}`);
  if (answer.kind !== 'ok') return undefined;
  const slug = (answer.body as { slug?: unknown } | null)?.slug;
  return typeof slug === 'string' && slug.length <= 50 && STORE_SLUG.test(slug) ? slug : undefined;
}

/**
 * What a friend's invite gives (`GET promotions/referral-offer`, anonymous). `none` while no program
 * is on (one in test mode counts as none) and in the sample store; `unreadable` when the API did not
 * say so itself: the link may well be good. The API is not told of the code, and never says whether
 * one exists.
 */
export async function loadFriendOffer(): Promise<FriendOffer | 'none' | 'unreadable'> {
  const answer = await apiGet<unknown>('promotions/referral-offer');
  if (answer.kind === 'off') return 'none';
  if (answer.kind === 'ok') return friendOfferOf(answer.body) ?? 'unreadable';
  const isOff = answer.code === 'promotions.not-found' || answer.code === 'promotions.disabled';
  return isOff ? 'none' : 'unreadable';
}

/** The store page's opening hours: absent while the Market does not use them. */
async function pageHoursOf(sellerId: string): Promise<SellerShop['hours']> {
  const answer = await loadPageStoreHours(sellerId);
  return answer === undefined ? 'failed' : answer.enabled ? answer : undefined;
}

/**
 * The seller page's read: profile, terms, certificates and products, or undefined when there is
 * no such seller. With the API configured, `GET sellers/stores/:slug` gives name, area, year and
 * minimum order, and `GET search/products?store=<slug>` gives one page of its products (24 cards)
 * with their photos and `GET search/offers?store=<slug>` its live offers; the other parts stay absent until their public reads exist. Otherwise sample
 * data. Any answer but 200 or 404 for the store throws, so the page shows its error state; a
 * failed products read does not: the Products tab says so and the rest of the page stays.
 */
export async function loadSeller(
  slug: string,
  page = 1,
  /** The Products tab's list: products per page and how many pages it holds (a listing that loaded more). */
  list: ProductsList = { pageSize: STORE_PAGE_SIZE, span: 1 },
): Promise<SellerShop | undefined> {
  // No sample or real store has any other slug; nothing else reaches the API path.
  if (slug.length > 50 || !STORE_SLUG.test(slug)) return undefined;
  // Shared with the proxy's existence check through the page-read cache: one API read per view. The
  // certificate names come in the page's language; the default language adds no query, so the path
  // (the cache key) stays the proxy's, and another language never shares an entry with it.
  const language = localeParam(await getLocale());
  const path = `sellers/stores/${encodeURIComponent(slug)}`;
  const answer = await apiGet<unknown>(language === '' ? path : `${path}?${language}`, {
    share: keepStoreAnswer,
  });
  if (answer.kind === 'off') return sampleSeller(slug);
  if (answer.kind === 'failed') {
    // Only the store module's own answer means "no such store"; a bare 404 is a missing route.
    if (answer.status === 404 && answer.code === 'sellers.store-not-found') return undefined;
    throw new SellerReadFailed();
  }
  const store = publicStoreOf(answer.body);
  // One read of the category tree for both lists.
  const slugs = departmentSlugs();
  const [areaName, storeProducts, offers, hours] = await Promise.all([
    areaNames(),
    loadStoreProducts(store.slug, page, list, slugs),
    loadStoreOffers(store.slug, slugs),
    // Beside the products and with a short limit: the hours never slow the page.
    store.sellerId === undefined ? undefined : pageHoursOf(store.sellerId),
  ]);
  const rings =
    SELLER_RATINGS_SHOWN && store.sellerId !== undefined
      ? await loadSellerRings(store.sellerId)
      : null;
  return {
    ...shopOf(store, store.serviceAreaName ?? areaName(store.serviceAreaCode)),
    ...(rings === null ? {} : { ratings: rings }),
    ...(hours === undefined ? {} : { hours }),
    storeProducts,
    ...(offers === undefined ? {} : { offers }),
  };
}

/** The API answered something other than the expected status and shape. */
class BrandReadFailed extends Error {
  constructor(what: string) {
    super(`the ${what} read failed`);
  }
}

/**
 * The brands A to Z (`GET catalog/brands`, active brands only). Sample brands while the API is
 * off. Any failure throws, so the page shows its error state rather than "no brands".
 */
export async function loadBrands(): Promise<BrandIndex> {
  const [answer, images] = await Promise.all([apiGet<unknown>('catalog/brands'), brandImages()]);
  if (answer.kind === 'off') return sampleBrandIndex();
  const index = answer.kind === 'ok' ? brandIndexOf(answer.body, images) : null;
  if (index === null) throw new BrandReadFailed('brands');
  return index;
}

/**
 * A brand page's read, or undefined when there is no such active brand; for a merged brand, where
 * it went. `GET catalog/brands/:slug`
 * gives the brand (its short description in every published language; the request's is picked here)
 * and its live product count in the buyer's Market, and `GET
 * search/products?brand=<slug>` one page of its products: the short list of 8 under the header, or,
 * with `all`, page `page` of 24. Only the catalog module's own not-found means "no such brand"; a
 * bare 404 is a missing route and throws like any other failure. A failed products read does not
 * throw: the products section says so and the rest of the page stays. Sample brands while the API
 * is off.
 */
export async function loadBrand(
  slug: string,
  page = 1,
  all = false,
  /** The full list's size: products per page and pages held (a listing that loaded more). */
  list: ProductsList = { pageSize: BRAND_PAGE_SIZE, span: 1 },
): Promise<BrandPage | BrandMove | undefined> {
  // No brand has any other slug; nothing else reaches the API path.
  if (!isBrandSlug(slug)) return undefined;
  const size = all ? list.pageSize : BRAND_PREVIEW_SIZE;
  const span = all ? list.span : 1;
  const shown = all ? page : 1;
  const [answer, products, images, locale] = await Promise.all([
    apiGet<unknown>(brandReadPath(slug), { share: keepBrandAnswer }),
    loadBrandProducts(slug, shown, size, span),
    brandImages(),
    getLocale(),
  ]);
  if (answer.kind === 'off') return sampleBrandPage(slug, shown, size, all, span);
  if (answer.kind === 'failed') {
    if (answer.status === 404 && answer.code === 'brand.not-found') return undefined;
    throw new BrandReadFailed('brand');
  }
  const move = brandMoveOf(answer.body, slug);
  if (move !== null) return move;
  const brand = brandOf(answer.body, images, locale);
  if (brand === null) throw new BrandReadFailed('brand');
  return brandPageOf(brand, products, all);
}

/** How a listing's products are cut: products per page, and how many pages one list holds. */
export interface ProductsList {
  readonly pageSize: number;
  /** Pages `page` to `page + span - 1` are one list (a listing that loaded more); 1 otherwise. */
  readonly span: number;
}

/**
 * The Offers page's read (`GET search/offers`, in chunks of 24): page `page` of `pageSize`, or
 * `span` pages as one list, under `filter`. Sample specials, without filters, while the API is off.
 * Any failure is `failed`, never an exception and never an empty page that says there are no
 * offers. A category that the site does not know (any more) is taken off the filter.
 */
export async function loadOffers(
  page = 1,
  { pageSize, span }: ProductsList = { pageSize: 24, span: 1 },
  asked: OffersFilter = {},
): Promise<OffersPage> {
  const [tree, photo, areaName] = await Promise.all([
    apiGet<unknown>(categoriesPath(await getLocale())),
    photoUrls(),
    areaNames(),
  ]);
  if (tree.kind === 'off') return sampleOffers(page, pageSize, span);
  const failed = { kind: 'failed', filter: asked } as const;
  // Without the tree a category cannot be asked for; the plain list still can.
  if (tree.kind === 'failed' && asked.category !== undefined) return failed;
  const { top, departments } = categoriesOf(tree.kind === 'ok' ? tree.body : null);
  const category = top.find(({ code }) => code === asked.category);
  const others = withOffersChoice(asked, 'category', undefined);
  const filter: OffersFilter =
    category === undefined ? others : { ...others, category: category.code };
  const path = category === undefined ? others : { ...others, category: category.id };
  let first: unknown;
  const walked = await walkPage(
    async (n) => {
      const answer = await apiGet<unknown>(offersPath(n, path));
      if (answer.kind !== 'ok') return undefined;
      if (n === 1) first = answer.body;
      return offersChunkOf(answer.body, departments, photo);
    },
    page,
    pageSize,
    span,
  );
  if (walked === undefined) return failed;
  const lines = storeOfferLinesOf(first);
  const storeName =
    filter.store === undefined
      ? undefined
      : (lines[0]?.storeName ?? walked.first.cards[0]?.sellerName);
  return {
    kind: 'ok',
    items: walked.items,
    page,
    pageSize,
    hasMore: walked.hasMore,
    filter,
    facets: withCurrentChoices(offersFacetsOf(first, top, areaName), filter, {
      category: top.find((one) => one.code === filter.category)?.name,
      // A code without a name is no area of the site.
      area:
        filter.area === undefined || areaName(filter.area) === filter.area
          ? undefined
          : areaName(filter.area),
    }),
    lines,
    ...(storeName === undefined ? {} : { storeName }),
  };
}

/**
 * What a store's page shows of its offers: its lines and the first 24 products that cost less now;
 * undefined when it has none and when the read failed (the page then has no Offers tab).
 */
async function loadStoreOffers(
  slug: string,
  departments: Promise<ReadonlyMap<string, string>>,
): Promise<StoreOffers | undefined> {
  const [answer, slugs, photo] = await Promise.all([
    apiGet<unknown>(offersPath(1, { store: slug }), { timeoutMs: READ_TIMEOUT_MS }),
    departments,
    photoUrls(),
  ]);
  if (answer.kind !== 'ok') return undefined;
  const chunk = offersChunkOf(answer.body, slugs, photo);
  if (chunk === undefined) return undefined;
  const lines = storeOfferLinesOf(answer.body);
  if (lines.length === 0 && chunk.cards.length === 0) return undefined;
  return { lines, items: chunk.cards, hasMore: chunk.hasMore };
}

/**
 * Only for the illustration of a card without a photo; a failed tree gives plain cards. It reads
 * ids and slugs, never a name, so it asks for no language.
 */
async function departmentSlugs(): Promise<ReadonlyMap<string, string>> {
  const tree = await apiGet<unknown>('catalog/categories');
  return categoriesOf(tree.kind === 'ok' ? tree.body : null).departments;
}

/** One page of a brand's products; any failure is `failed`, never an exception. */
async function loadBrandProducts(
  slug: string,
  page: number,
  pageSize: number,
  span = 1,
): Promise<StoreProducts> {
  return productsPage(
    (n) => apiGet<unknown>(brandProductsPath(slug, n, WALK_CHUNK)),
    page,
    pageSize,
    departmentSlugs(),
    photoUrls(),
    span,
  );
}

/** One page of a store's products; any failure is `failed`, never an exception. */
async function loadStoreProducts(
  slug: string,
  page: number,
  list: ProductsList,
  slugs: Promise<ReadonlyMap<string, string>> = departmentSlugs(),
): Promise<StoreProducts> {
  return productsPage(
    (n) => apiGet<unknown>(storeProductsPath(slug, n, WALK_CHUNK)),
    page,
    list.pageSize,
    slugs,
    photoUrls(),
    list.span,
  );
}

/**
 * The next page of a brand's products for a listing that loads more (the server action behind
 * "Load more"); null for a slug that is no brand slug and for a failed read.
 */
export async function loadMoreBrandProducts(
  slug: string,
  page: number,
  pageSize: number,
): Promise<ProductPage | null> {
  if (!isBrandSlug(slug)) return null;
  return asProductPage(await loadBrandProducts(slug, page, pageSize), pageSize);
}

/** The next page of a store's products, as {@link loadMoreBrandProducts}. */
export async function loadMoreStoreProducts(
  slug: string,
  page: number,
  pageSize: number,
): Promise<ProductPage | null> {
  if (slug.length > 50 || !STORE_SLUG.test(slug)) return null;
  return asProductPage(await loadStoreProducts(slug, page, { pageSize, span: 1 }), pageSize);
}

/** The next page of the offers under a filter, as {@link loadMoreBrandProducts}. */
export async function loadMoreOffers(
  page: number,
  pageSize: number,
  filter: OffersFilter,
): Promise<ProductPage | null> {
  const offers = await loadOffers(page, { pageSize, span: 1 }, filter);
  if (offers.kind !== 'ok') return null;
  return { items: offers.items, page, pageSize, hasMore: offers.hasMore };
}

const asProductPage = (products: StoreProducts, pageSize: number): ProductPage | null =>
  products.kind === 'ok'
    ? { items: products.items, page: products.page, pageSize, hasMore: products.hasMore }
    : null;

/** The API's sort for the page's: popularity and distance are not known yet, so name. */
const API_SORT = {
  recommended: 'name',
  popular: 'name',
  nearest: 'name',
  name: 'name',
  newest: 'newest',
  'top-rated': 'name',
  'lowest-minimum': 'name',
} as const;
/** The API's largest page. */
const API_PAGE_SIZE = 48;
/** At most this many API reads for one page view, however far "Show more" went. */
const MAX_API_PAGES = 4;

const anyFilter = (query: SellerQuery): boolean => {
  const { filters } = query;
  return (
    filters.newSellers ||
    filters.sameDay ||
    filters.certifications.length > 0 ||
    filters.categories.length > 0 ||
    filters.minimums.length > 0 ||
    filters.delivery.length > 0 ||
    filters.topRated ||
    filters.freeDelivery ||
    filters.offers ||
    filters.following ||
    query.search !== undefined ||
    filters.distance !== undefined
  );
};

/** The query of the directory read for the filters and sort of a page view. */
function directoryParams(
  query: SellerQuery,
  page: number,
  ratingsOff = false,
  hoursUnknown = false,
): string {
  const { filters } = query;
  const params = new URLSearchParams();
  if (query.search !== undefined) params.set('q', query.search);
  const list = (key: string, values: readonly string[]) => {
    if (values.length > 0) params.set(key, values.join(','));
  };
  list('type', filters.categories);
  list('cert', filters.certifications);
  list('delivery', [...new Set([...(filters.sameDay ? ['same-day'] : []), ...filters.delivery])]);
  list('min', filters.minimums);
  if (filters.newSellers) params.set('new', '1');
  if (filters.topRated && !ratingsOff) params.set('rating', '4');
  if (filters.freeDelivery) params.set('free', '1');
  if (filters.offers) params.set('offers', '1');
  if (filters.openNow && !hoursUnknown) params.set('open', '1');
  // Always named, so the page never leans on the API's own default. The directory has no distance.
  const unanswered = query.sort === 'nearest' || (query.sort === 'top-rated' && ratingsOff);
  params.set('sort', unanswered ? DEFAULT_SELLER_SORT : query.sort);
  params.set('page', String(page));
  params.set('pageSize', String(API_PAGE_SIZE));
  return params.toString();
}

/** The public directory for a visitor, or the signed-in buyer's own (what they follow is known). */
type DirectoryReader = (params: string) => Promise<ApiRead<unknown>>;
const readPublicDirectory: DirectoryReader = (params) =>
  apiGet<unknown>(`search/stores/directory?${params}`);

/**
 * The signed-in buyer's directory, read on the server with their own cookies and never shared or
 * kept. Whatever is wrong with the session, the caller falls back to the public one.
 */
function readMyDirectory(following: boolean): DirectoryReader {
  return (params) =>
    sessionGet<unknown>(`search/stores/directory/me?${params}${following ? '&following=1' : ''}`);
}

/** The stores of one reader; the failed answer of its first page when that was refused. */
async function readDirectory(
  query: SellerQuery,
  read: DirectoryReader,
): Promise<
  | { readonly kind: 'ok'; readonly results: SellerResults }
  | Exclude<ApiRead<unknown>, { readonly kind: 'ok' }>
> {
  const stores: DirectoryStore[] = [];
  let first: Directory | undefined;
  let ratingsOff = false;
  let hoursUnknown = false;
  for (let page = 1; stores.length < query.limit && page <= MAX_API_PAGES; page += 1) {
    let answer = await read(directoryParams(query, page, ratingsOff, hoursUnknown));
    // Read again without what the API may refuse, so the page still opens: a rating filter or sort
    // left in an old URL while seller ratings are off, or "Open now" with an API from before the
    // store hours (it then sends no count, so the filter is not offered either). One at a time
    // first: the other one is kept when it is not the refused one.
    if (!ratingsOff && !hoursUnknown) {
      const without: readonly (readonly [boolean, boolean])[] = query.filters.openNow
        ? [
            [true, false],
            [false, true],
            [true, true],
          ]
        : [[true, false]];
      for (const [ratings, hours] of without) {
        if (answer.kind !== 'failed' || answer.status !== 400) break;
        [ratingsOff, hoursUnknown] = [ratings, hours];
        answer = await read(directoryParams(query, page, ratings, hours));
      }
    }
    if (answer.kind !== 'ok') {
      if (page === 1) return answer;
      throw new SellerReadFailed();
    }
    const found = directoryOf(answer.body);
    first ??= found;
    stores.push(...found.items);
    if (found.items.length < API_PAGE_SIZE) break;
  }
  if (first === undefined) throw new SellerReadFailed();
  return {
    kind: 'ok',
    results: directoryResultsOf(first, stores.slice(0, query.limit), await areaNames()),
  };
}

/**
 * The directory read (`GET search/stores/directory`, or `.../me` for a buyer with a session).
 * `undefined` when the API has no such route yet (a bare 404 or 405): the page then reads the
 * plain store list as before.
 */
async function loadDirectory(query: SellerQuery): Promise<SellerResults | undefined> {
  const { following } = query.filters;
  if (await hasSessionCookie()) {
    const mine = await readDirectory(query, readMyDirectory(following));
    if (mine.kind === 'ok') return { ...mine.results, personal: true };
    // An ended session (401) or another refusal of the session is a visitor. A fault is not: the
    // buyer asked for the stores they follow, and "sign in" or a full list would both be wrong.
    const visitor = mine.kind === 'failed' && (mine.status === 401 || mine.status === 403);
    if (textRefused(query, mine)) return withoutRefusedText(query);
    if (following && !visitor) throw new SellerReadFailed();
  }
  const open = await readDirectory(query, readPublicDirectory);
  if (open.kind === 'ok') return following ? askToSignIn(open.results) : open.results;
  if (open.kind === 'off') {
    const sample = sampleSellers(query);
    return following ? askToSignIn(sample) : sample;
  }
  if ((open.status === 404 || open.status === 405) && !open.code) return undefined;
  if (textRefused(query, open)) return withoutRefusedText(query);
  throw new SellerReadFailed();
}

/** Whether the API may have refused the search text (a 400 that is not about ratings). */
const textRefused = (query: SellerQuery, answer: ApiRead<unknown>): boolean =>
  answer.kind === 'failed' && answer.status === 400 && query.search !== undefined;

/** A text the API does not take names no store; the page still opens with its filters. */
async function withoutRefusedText(query: SellerQuery): Promise<SellerResults | undefined> {
  const results = await loadDirectory({ ...query, search: undefined });
  return results && { ...results, items: [], total: 0 };
}

/** A visitor follows no store the site knows of: nothing is listed and the page offers sign-in. */
const askToSignIn = (results: SellerResults): SellerResults => ({
  ...results,
  items: [],
  total: 0,
  signInToFollow: true,
});

/**
 * The sellers page's read: the matching stores, their total, the filter counts and where the
 * buyer's location stands. With the API configured, `GET sellers/stores` in pages until `limit`
 * stores are read (no filters or facets yet; the location is unknown until deliver-to is wired).
 * Otherwise sample data.
 */
export async function loadSellers(query: SellerQuery): Promise<SellerResults> {
  const directory = await loadDirectory(query);
  if (directory !== undefined) return directory;
  // The API cannot filter yet and the page offers no filter (no facets). A filter left in a
  // shared URL matches nothing rather than appearing to hold for stores nobody checked.
  if (anyFilter(query)) {
    const answer = await apiGet<unknown>(`sellers/stores?pageSize=1`);
    if (answer.kind === 'off') return sampleSellers(query);
    if (answer.kind === 'failed') throw new SellerReadFailed();
    const { total } = publicStorePageOf(answer.body);
    return { ...sellerResultsOf([], total, await areaNames()), total: 0 };
  }
  const stores: PublicStore[] = [];
  let total = 0;
  for (let page = 1; stores.length < query.limit && page <= MAX_API_PAGES; page += 1) {
    const params = new URLSearchParams({
      sort: API_SORT[query.sort],
      page: String(page),
      pageSize: String(API_PAGE_SIZE),
    });
    const answer = await apiGet<unknown>(`sellers/stores?${params.toString()}`);
    if (answer.kind === 'off') return sampleSellers(query);
    if (answer.kind === 'failed') throw new SellerReadFailed();
    const read = publicStorePageOf(answer.body);
    total = read.total;
    stores.push(...read.items);
    if (read.items.length < API_PAGE_SIZE) break;
  }
  return sellerResultsOf(stores.slice(0, query.limit), total, await areaNames());
}

/**
 * The signed-in buyer's account: profile, orders, address book, saved lists and email choices.
 * Saved lists and email choices are sample data only without the API (live they are empty and the
 * pages say they are not available yet); the profile, session, address book and orders come from
 * the API in live mode (see `live`). Live, the orders are the
 * paid ones among the buyer's newest 100; a failed read shows none.
 */
export async function loadAccount(): Promise<AccountSource> {
  if (!storefrontIsLive()) return { ...SAMPLE_ACCOUNT, live: false };
  const [read, counted, labels, departments, photo, area, session] = await Promise.all([
    sessionGet('orders?limit=100'),
    sessionGet('orders/counts'),
    orderLabels(),
    loadDepartments(),
    photoUrls(),
    loadServiceArea(),
    sessionGet<{ marketTimezone?: unknown; passwordSet?: unknown }>('identity/customer/session'),
  ]);
  const orders = read.kind === 'ok' ? accountOrdersOf(read.body, labels, departments, photo) : null;
  const orderCounts = counted.kind === 'ok' ? orderTabCountsOf(counted.body) : null;
  // The Market's zone, in which order days are counted (BUG-F16); without it the UTC dates show.
  const zone = session.kind === 'ok' ? session.body.marketTimezone : undefined;
  const marketTimezone = isTimeZone(zone) ? zone : undefined;
  // Only an explicit false switches Settings to "Set a password"; anything else keeps the change.
  const passwordSet =
    session.kind === 'ok' && session.body.passwordSet === false ? false : undefined;
  // Live, nothing of the sample reaches the page: the named lists have no API
  // yet (they show an honest "not available yet" state), and the profile and address book are the
  // session's (account-area.tsx replaces the sample customer and mobile).
  return {
    ...SAMPLE_ACCOUNT,
    ...area,
    live: true,
    orders: orders ?? [],
    ...(orderCounts === null ? {} : { orderCounts }),
    ...(marketTimezone === undefined ? {} : { marketTimezone }),
    ...(passwordSet === undefined ? {} : { passwordSet }),
    lists: [],
  };
}

/**
 * One of the buyer's real orders for its page: `null` when it is not theirs, not paid or not an
 * order id, `'sample'` without the API (the page looks the reference up in the sample account).
 */
export async function loadAccountOrder(id: string): Promise<AccountOrder | null | 'sample'> {
  if (!storefrontIsLive()) return 'sample';
  if (!isOrderId(id)) return null;
  const path = `orders/${id.toLowerCase()}` as const;
  const [read, labels, departments, photo] = await Promise.all([
    sessionGet(path),
    orderLabels(),
    loadDepartments(),
    photoUrls(),
  ]);
  const order =
    read.kind === 'ok'
      ? accountOrderOf(read.body, labels, shipToLine(read.body), departments, photo)
      : null;
  // The shop's address is asked for only when a part is still to collect: each read is audited.
  if (order === null || !order.parts.some(toCollect)) return order;
  const addresses = await sessionGet(`${path}/pickup-addresses`);
  return withPickupAddresses(order, addresses.kind === 'ok' ? addresses.body : null);
}

/**
 * The invoices issued for one of the buyer's orders (tax 3.1), one per seller. Empty on sample data,
 * for a page key that is not an order id and while there is none; `null` when they cannot be read.
 */
export async function loadOrderInvoices(id: string): Promise<readonly Invoice[] | null> {
  if (!storefrontIsLive() || !isOrderId(id)) return [];
  const read = await sessionGet<{ readonly invoices: readonly Invoice[] }>(
    `orders/${id.toLowerCase()}/invoices`,
  );
  if (read.kind !== 'ok') return null;
  return Array.isArray(read.body?.invoices) ? read.body.invoices : null;
}

/** What the page Stripe returns to knows of the order in its address. */
export interface ReturnedOrder {
  readonly reference: string | null;
  /** The order's id while its payment event has not come: the API still has the cart it was made of. */
  readonly waiting: string | null;
}
const NOT_READ: ReturnedOrder = { reference: null, waiting: null };

/**
 * One of the buyer's own orders, for a page that only knows its id. Nothing on sample data, for a key that is not an order id and when the read
 * fails: the page then says the number shows in the buyer's orders.
 */
export async function loadReturnedOrder(id: string): Promise<ReturnedOrder> {
  if (!storefrontIsLive() || !isOrderId(id)) return NOT_READ;
  const read = await sessionGet(`orders/${id.toLowerCase()}`);
  if (read.kind !== 'ok' || read.body === null || typeof read.body !== 'object') return NOT_READ;
  const body = read.body as Record<string, unknown>;
  return {
    reference: orderReferencesOf(body)?.reference ?? null,
    waiting: body.status === 'pending-payment' ? id.toLowerCase() : null,
  };
}

/**
 * The order's cashback that waits for the seller's payout release (customers phase 4c), for the
 * line "cashback X will be credited on date Y". Display only; an empty list on sample data, for
 * a page key that is not an order id, and when the read fails (the line is simply not shown).
 */
export async function loadUpcomingCashback(id: string): Promise<readonly UpcomingCashback[]> {
  if (!storefrontIsLive() || !isOrderId(id)) return [];
  const read = await sessionGet<{
    cashback: { amountMinor: string; currency: string; creditOn: string | null }[];
  }>(`promotions/cashback/upcoming?orderId=${id.toLowerCase()}`);
  if (read.kind !== 'ok' || !Array.isArray(read.body?.cashback)) return [];
  return read.body.cashback.flatMap((c) => {
    const amount = Number(c.amountMinor);
    return /^\d+$/u.test(c.amountMinor) && Number.isSafeInteger(amount) && amount > 0
      ? [
          {
            amount: { amount, currency: c.currency },
            // The day of the instant, as the order pages show their dates.
            creditOn:
              typeof c.creditOn === 'string' && /^\d{4}-\d{2}-\d{2}T/u.test(c.creditOn)
                ? c.creditOn.slice(0, 10)
                : null,
          },
        ]
      : [];
  });
}

/**
 * Whether the signed-in buyer has a level in a buyer club that is on, so that `/account/club` exists
 * for them: false while the club is off (and in the sample store), null when nobody is signed in or
 * it could not be read.
 */
export async function loadHasClub(): Promise<boolean | null> {
  if (!storefrontIsLive()) return false;
  if (!(await hasSessionCookie())) return null;
  const read = await sessionGet('memberships/me/club');
  if (read.kind === 'ok') return true;
  return read.kind === 'failed' && read.status === 404 ? false : null;
}

async function orderLabels() {
  const t = await getTranslations('account.order');
  return { unnamedItem: t('unnamed-item'), unnamedSeller: t('unnamed-seller') };
}

/**
 * Whether the storefront talks to the API (`API_BASE_URL` is set). The account pages and the
 * shell's sign-in then use the customer routes through the same-origin relay; otherwise they run
 * on sample data.
 */
export function storefrontIsLive(): boolean {
  return storefrontApiConfig() !== null;
}

/**
 * The request Market's sign-up switch and business number (`GET identity/seller/sign-up`), read each
 * time: a closed switch shows at once. Sample while API_BASE_URL is empty; null when the read
 * fails or its answer is not understood.
 */
export async function loadSellerSignUpRules(): Promise<SellerSignUpRules | null> {
  const read = await apiGet<unknown>('identity/seller/sign-up');
  if (read.kind === 'ok') return signUpRulesOf(read.body);
  if (read.kind !== 'off') return null;
  const { open, businessIdentifier } = SAMPLE_SELLER_SIGN_UP;
  return { open, businessIdentifier };
}

/**
 * The sell page's Market values: whether sign-up is open, the area, the
 * business number's kind and the seller sign-in page. With API_BASE_URL set, the switch and the
 * rules come from identity (a failed read is a closed sign-up, never a form that cannot work), the
 * sign-in page is the request Market's from SELLER_SIGN_IN_URLS and the area is the open delivery
 * areas' names.
 */
export async function loadSellerSignUp(): Promise<SellerSignUpSetup> {
  if (storefrontApiConfig() === null) return SAMPLE_SELLER_SIGN_UP;
  const [rules, sellerSignInUrl, serviceArea] = await Promise.all([
    loadSellerSignUpRules(),
    loadSellerSignInUrl(),
    loadOpenAreaNames(),
  ]);
  return {
    open: rules?.open ?? false,
    businessIdentifier: rules?.businessIdentifier ?? null,
    sellerSignInUrl,
    serviceArea,
    postcodeInput: SAMPLE_CHECKOUT.serviceArea.postcodeInput,
  };
}

/** The answer of a `sellers/onboarding-area` read; anything else than a known answer is `failed`. */
export function sellerAreaAnswer(read: ApiRead<{ readonly answer?: unknown }>): SellerAreaAnswer {
  if (read.kind === 'failed' && read.status === 429) return { kind: 'throttled' };
  // The API refuses text no Market takes as a postcode; another 400 (the Market) is a fault.
  if (read.kind === 'failed' && read.code === 'validation.failed') return { kind: 'unknown' };
  if (read.kind !== 'ok') return { kind: 'failed' };
  const answer = read.body?.answer;
  return answer === 'open' || answer === 'not-yet' || answer === 'unknown'
    ? { kind: answer }
    : { kind: 'failed' };
}

/**
 * Whether the Market takes new sellers at a postcode, for the sell page (seller sign-up journey PR
 * 1.3). Help before sign-up, not a lock: the seller's address step decides. Not kept in the
 * page-read cache, whose entries typed postcodes would push out. Without the API, the sample area.
 */
export async function checkSellerArea(postcode: string): Promise<SellerAreaAnswer> {
  const value = postcode.trim();
  if (!POSTCODE.test(value)) return { kind: 'unknown' };
  const read = await apiGet<{ readonly answer?: unknown }>(
    `sellers/onboarding-area?postcode=${encodeURIComponent(value)}`,
  );
  if (read.kind !== 'off') return sellerAreaAnswer(read);
  const { postcodes } = SAMPLE_CHECKOUT.serviceArea;
  if (!postcodes.some(({ from }) => /^\d+$/u.test(value) && value.length === from.length))
    return { kind: 'unknown' };
  return { kind: postcodes.some((r) => value >= r.from && value <= r.to) ? 'open' : 'not-yet' };
}

/** The seller sign-in page of the request's Market (SELLER_SIGN_IN_URLS), else the sample one. */
export async function loadSellerSignInUrl(): Promise<string> {
  const config = storefrontApiConfig();
  const host = config && storefrontHostFor(config, (await headers()).get('host'));
  return (host && sellerSignInUrls(config)[host.marketId]) || SAMPLE_SELLER_SIGN_UP.sellerSignInUrl;
}

/**
 * The call's inputs for this request, or null (logged) while API_BASE_URL is empty, on an unlisted
 * host, or without a signing key: the API refuses the storefront without a proved address. A
 * `*.localhost` host runs without keys (README.md): there the call goes as the local seller
 * panel's own sign-up form sends it, so it needs that panel in SELLER_SIGN_IN_URLS.
 */
async function sellerSignUpCall(): Promise<SellerSignUpCall | null> {
  const off = (reason: string): null => {
    console.log(JSON.stringify({ msg: 'storefront.seller-sign-up.off', reason }));
    return null;
  };
  const config = storefrontApiConfig();
  if (config === null) return off('not-connected');
  const { apiBaseUrl, clientAddressKey } = config;
  const incoming = await headers();
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return off('unknown-host');
  if (clientAddressKey !== null) return { apiBaseUrl, clientAddressKey, host, incoming };
  if (!LOCAL_HOST.test(host.host)) return off('no-key');
  const panel = new URL(await loadSellerSignInUrl());
  if (!LOCAL_HOST.test(panel.host)) return off('no-local-seller-panel');
  return { apiBaseUrl, clientAddressKey, host, incoming, localPanelOrigin: panel.origin };
}

/**
 * Starts a seller sign-up with an emailed code (identity `POST identity/seller/sign-up/code`,
 * ADR-0071 decision 6) and names the page of the seller panel that takes the code. The one-time
 * reference is in the fragment, which no server or `Referer` sees. The answer never says whether
 * the address has an account. Not connected or an unknown host: failed, logged without the address.
 */
export async function submitSellerSignUp(input: {
  readonly name: string;
  readonly email: string;
}): Promise<SellerSignUpAnswer> {
  const call = await sellerSignUpCall();
  if (call === null) return { kind: 'failed' };
  const answer = await callSellerSignUp(call, { displayName: input.name, email: input.email });
  if (answer.kind !== 'accepted') return answer;
  const next = new URL('/sign-up/code', await loadSellerSignInUrl());
  next.hash = answer.reference;
  return { kind: 'accepted', next: next.href };
}

/**
 * The contact form (notifications `POST notifications/support-messages`, footer pages phase 2):
 * mailed to the Market's support address. Not connected or an unknown host: failed, logged
 * without anything typed.
 */
export async function submitSupportMessage(input: ContactInput): Promise<SupportMessageAnswer> {
  const call = await visitorCall('storefront.support-message.off');
  return call === null ? { kind: 'failed' } : callSupportMessage(call, input);
}

/** Asks for a place on the sellers' waiting list (`POST sellers/area-waiting-list`, sign-up PR 1.4). */
export async function askAreaWaiting(input: AreaWaitingInput): Promise<AreaWaitingAnswer> {
  const call = await visitorCall('storefront.area-waiting.off');
  return call === null ? { kind: 'failed' } : callAreaWaiting(call, input);
}

/** Reads, confirms or gives up the place a waiting-list mail links to. */
export async function areaWaitingLink(
  step: AreaWaitingStep,
  token: string,
): Promise<AreaWaitingLinkAnswer> {
  const call = await visitorCall('storefront.area-waiting.off');
  return call === null ? { kind: 'failed' } : callAreaWaitingLink(call, step, token);
}

/** What a public form's call needs, or null (logged, without anything typed) when there is no API. */
async function visitorCall(msg: string): Promise<SellerSignUpCall | null> {
  const off = (reason: string): null => {
    console.log(JSON.stringify({ msg, reason }));
    return null;
  };
  const config = storefrontApiConfig();
  if (config === null) return off('not-connected');
  const { apiBaseUrl, clientAddressKey } = config;
  const incoming = await headers();
  const host = storefrontHostFor(config, incoming.get('host'));
  if (host === undefined) return off('unknown-host');
  // A local run has no key: the API takes these customer routes without an address there.
  if (clientAddressKey === null && !LOCAL_HOST.test(host.host)) return off('no-key');
  return { apiBaseUrl, clientAddressKey, host, incoming };
}

/**
 * A product id the product read did not find: a removed product (its page says so and shows
 * similar ones), or undefined for an id that never existed (the 404 page). Sample data only: the
 * product detail read answers the same 404 for both (no oracle on hidden products), so with the
 * API on every miss is the 404 page until a read tells removed products apart.
 */
export async function loadUnavailableProduct(id: string): Promise<UnavailableProduct | undefined> {
  return Promise.resolve(storefrontApiConfig() === null ? sampleUnavailableProduct(id) : undefined);
}

/**
 * A seller slug the seller read did not find: a store that is not taking orders (paused,
 * suspended or not live; the reason never reaches the buyer), or undefined for an unknown slug.
 * With the API on, always undefined: the public store read answers the same 404
 * (`sellers.store-not-found`) for every store it does not show, so an unknown slug is the normal
 * 404 page until a read tells a closed store apart. The sample answers only without the API.
 */
export async function loadClosedStore(slug: string): Promise<ClosedStore | undefined> {
  return Promise.resolve(storefrontApiConfig() === null ? sampleClosedStore(slug) : undefined);
}

/** The buyer relay's route to the assistant (app/api/[...path]): same-origin, so no CORS. */
export const ASSISTANT_CHAT_URL = '/api/assistant';

/**
 * What the server render knows about the buyer assistant: where the browser reaches it (the buyer
 * relay), the Market's support address and, for a signed-in customer, the session's CSRF token.
 * Whether the assistant is on for this visitor needs the visitor id, which only the browser has,
 * so the widget asks `GET /assistant/storefront` itself and shows nothing until it says on (see
 * assistant-gate.tsx). Null (off) with the API off, an unlisted host, or a support address or
 * route that is not a plain, valid one; never throws. The layout stays dynamic.
 */
export async function loadAssistant(): Promise<AssistantBase | null> {
  try {
    const config = storefrontApiConfig();
    if (config === null) return null;
    const incoming = await headers();
    const host = storefrontHostFor(config, incoming.get('host'));
    if (host === undefined) return null;
    const chatUrl = validChatUrl(ASSISTANT_CHAT_URL);
    // The admin's support address, as in the footer (one read per page view); else the built-in one.
    const supportEmail =
      supportEmailOf(await readOnce(SUPPORT_CONTACT_PATH)) ??
      validSupportEmail((await getTranslations('footer'))('email'));
    if (chatUrl === null || supportEmail === null) return null;
    // Only a browser that holds a session cookie has a customer to read.
    const jar = await cookies();
    let csrfToken: string | null = null;
    if (jar.has(sessionCookieNames(host.marketId).session)) {
      const session = await sessionGet<{ csrfToken?: unknown }>('identity/customer/session');
      if (session.kind === 'ok' && typeof session.body.csrfToken === 'string') {
        csrfToken = session.body.csrfToken;
      }
    }
    return { chatUrl, supportEmail, csrfToken };
  } catch {
    return null;
  }
}

/** A store picture (logo or banner) as the buyer site's image route serves it. */
export type StoreImageRead =
  /** No store or no such image, or API_BASE_URL is empty (the sample stores have no picture). */
  | { readonly kind: 'none' }
  | {
      readonly kind: 'ok';
      readonly bytes: Uint8Array;
      /** The type the API wrote: JPEG, or WebP or AVIF when that was asked for and the picture has it. */
      readonly contentType: 'image/jpeg' | 'image/webp' | 'image/avif';
    }
  | { readonly kind: 'unavailable' };

const STORE_IMAGE_SIZE = /^(?:small|large)(?:\.(?:webp|avif))?$/;
const IMAGE_ID_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * One size of a store's logo or banner, from `sellers/stores/:slug/images/:id/:size`; `size` is
 * `small` or `large`, with `.webp` or `.avif` after it for that format. Only the API's own "image
 * not found" answer means there is no such picture; any other fault is `unavailable`, so a cache
 * never keeps a missing picture for an outage. Anything that is not a JPEG, WebP or AVIF is
 * refused: the route serves only what the API wrote.
 */
export async function loadStoreImage(
  slug: string,
  imageId: string,
  size: string,
): Promise<StoreImageRead> {
  if (slug.length > 50 || !STORE_SLUG.test(slug)) return { kind: 'none' };
  if (!IMAGE_ID_PATH.test(imageId) || !STORE_IMAGE_SIZE.test(size)) {
    return { kind: 'none' };
  }
  const answer = await apiGetBytes(
    `sellers/stores/${encodeURIComponent(slug)}/images/${imageId}/${size}`,
  );
  if (answer.kind === 'off') return { kind: 'none' };
  if (answer.kind === 'failed') {
    return answer.status === 404 && answer.code === 'image.not-found'
      ? { kind: 'none' }
      : { kind: 'unavailable' };
  }
  const type = answer.body.contentType.split(';', 1)[0]?.trim().toLowerCase();
  return (type === 'image/jpeg' || type === 'image/webp' || type === 'image/avif') &&
    answer.body.bytes.length > 0
    ? { kind: 'ok', bytes: answer.body.bytes, contentType: type }
    : { kind: 'unavailable' };
}

/** Who is shopping, as the API sees this browser's cookies (storefront session design 2). */
export type BuyerSession =
  /** The API is off: the sample log-in stays. */
  | { readonly kind: 'off' }
  /** No session, or it ended. `cartLines` is null when the cart could not be read. */
  | { readonly kind: 'guest'; readonly cartLines: number | null }
  | {
      readonly kind: 'signed-in';
      readonly email: string;
      /** Sent as `x-csrf-token` on every write through the relay (app/api/[...path]). */
      readonly csrfToken: string;
      readonly cartLines: number | null;
    };

/**
 * The buyer's session and the number of lines in their cart (the account's or the guest's). Reads
 * only; a renewed or cleared cookie reaches the browser through the relay, never from a page.
 */
export async function loadBuyerSession(): Promise<BuyerSession> {
  const [session, cart] = await Promise.all([
    sessionGet<{ email: string; csrfToken: string }>('identity/customer/session'),
    sessionGet<{ lineCount: number }>('cart'),
  ]);
  if (session.kind === 'off') return { kind: 'off' };
  const cartLines = cart.kind === 'ok' ? cart.body.lineCount : null;
  if (session.kind !== 'ok') return { kind: 'guest', cartLines };
  return {
    kind: 'signed-in',
    email: session.body.email,
    csrfToken: session.body.csrfToken,
    cartLines,
  };
}

/** The header suggestions' read: the answer, or why there is none. */
export type SuggestRead =
  | { readonly kind: 'ok'; readonly answer: SuggestAnswer }
  /** The API refused (429, 503) or answered nothing usable; the panel says so and Enter still searches. */
  | { readonly kind: 'failed'; readonly status?: number };

/**
 * Suggestions for what the buyer has typed (`GET search/suggest?q=`, at least 2 characters; the
 * caller has trimmed and cut the text). With the API off, the sample catalog answers in the same
 * shape. The text is sent encoded and is never logged (./api.ts logs the route only).
 */
export async function loadSuggestions(q: string): Promise<SuggestRead> {
  const read = await apiGet<unknown>(`search/suggest?q=${encodeURIComponent(q)}`);
  if (read.kind === 'off') return { kind: 'ok', answer: await sampleSuggestions(q) };
  if (read.kind !== 'ok') {
    return read.status === undefined ? { kind: 'failed' } : { kind: 'failed', status: read.status };
  }
  const answer = suggestOf(read.body, await photoUrls());
  return answer === undefined ? { kind: 'failed' } : { kind: 'ok', answer };
}
