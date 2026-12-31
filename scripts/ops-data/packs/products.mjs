// Pack "products": the platform products the admin makes and the Offers each approved seller lists
// on them, through the admin and seller panels' APIs. A product gets its texts, category, tax
// category, attributes (brand, country of origin, storage), pack-size or volume
// variants, and the storefront sample's photo where it had one; then it is submitted (published).
// Each Offer gets its handling, is submitted, and the admin approves its first publish; a
// certified seller tags its meat and poultry Offers with the certificate type. Stock goes on the
// seller's stock location, regular prices are set, a "was" price becomes a two-week special price,
// and one price rise is held for the admin. State: state.products[key] = { productId, variantIds }.
import { findInReviewQueue } from '../lib.mjs';
import { photoFile, placeholder } from '../media.mjs';
import { settle, write } from './requests.mjs';

/**
 * The ISO 3166-1 code of a scenario's country of origin (core group phase 3): the attribute becomes
 * the country list, whose values are these codes, and a code is also a valid free text before the
 * conversion, so the loader works on either side of it.
 */
const ORIGIN_CODES = {
  Australia: 'au',
  Austria: 'at',
  Belgium: 'be',
  Brazil: 'br',
  Canada: 'ca',
  China: 'cn',
  Egypt: 'eg',
  France: 'fr',
  Germany: 'de',
  Greece: 'gr',
  Guatemala: 'gt',
  India: 'in',
  Indonesia: 'id',
  Iran: 'ir',
  Italy: 'it',
  Jordan: 'jo',
  Lebanon: 'lb',
  Mexico: 'mx',
  Morocco: 'ma',
  Netherlands: 'nl',
  'New Zealand': 'nz',
  Pakistan: 'pk',
  Philippines: 'ph',
  Poland: 'pl',
  Russia: 'ru',
  'South Africa': 'za',
  Spain: 'es',
  'Sri Lanka': 'lk',
  Thailand: 'th',
  Turkey: 'tr',
  'United Arab Emirates': 'ae',
  'United States': 'us',
  Vietnam: 'vn',
};
function originCode(name) {
  const code = ORIGIN_CODES[name];
  if (code === undefined) throw new Error(`No country code for the origin ${name}`);
  return code;
}

const DAY = 86_400_000;

/** How each department's goods are handled (catalog handling types). */
const HANDLING = {
  meat: 'FRESH',
  poultry: 'FRESH',
  seafood: 'FRESH',
  bakery: 'PREPARED',
  pantry: 'SEALED_ORIGINAL',
  dairy: 'FRESH',
  produce: 'FRESH',
  spices: 'REPACKED',
  meals: 'PREPARED',
  'sweets-and-snacks': 'PREPARED',
  drinks: 'SEALED_ORIGINAL',
  freezer: 'SEALED_ORIGINAL',
  household: 'SEALED_ORIGINAL',
  'personal-care': 'SEALED_ORIGINAL',
};

/** The department (level 1) a category sits under. */
function departmentOf(scenario, slug) {
  const bySlug = new Map(scenario.catalog.categories.map((item) => [item.slug, item]));
  let category = bySlug.get(slug);
  if (!category) throw new Error(`category ${slug} is not in the scenario`);
  while (category.parent !== null) category = bySlug.get(category.parent);
  return category.slug;
}

async function ensureProduct(admin, product, scenario, categoryIds, state, save) {
  const { locale } = scenario;
  state.products ??= {};
  const known = state.products[product.key];
  if (known?.published) return false;
  let created = known;
  if (created === undefined) {
    const answer = await admin.ok('POST', '/catalog/admin/platform-products', {
      typeCode: product.variants === null ? 'simple' : 'configurable',
    });
    created = { productId: answer.productId, variantIds: answer.variantIds, imageId: null };
    state.products[product.key] = created;
    save();
  }
  const base = `/catalog/admin/platform-products/${created.productId}`;
  // `photo` names a file outside the repository (trial profile); `image` a placeholder photo.
  const photo = product.photo ?? null;
  if ((photo !== null || product.image !== null) && created.imageId === null) {
    const data = photo === null ? placeholder(product.image) : await photoFile(photo);
    const uploaded = await admin.ok('POST', `${base}/images`, { data });
    created.imageId = uploaded.imageId ?? uploaded.image?.imageId ?? uploaded.id;
    save();
  }
  const content = (variantIds) => ({
    texts: {
      [locale]: { name: product.name, shortDescription: product.short, description: product.text },
    },
    categoryIds: [categoryIds.get(product.category)],
    taxCategoryCode: product.tax,
    // Shipping and safety (core group phase 1): the storage temperature is required at submit.
    storageTemperature:
      product.storage === null || product.storage === 'pantry' ? 'ambient' : product.storage,
    dangerousGoods: product.dangerousGoods ?? 'none',
    attributeValues: {
      brand: product.brand,
      'country-of-origin': originCode(product.origin),
      ...(product.storage === null ? {} : { storage: product.storage }),
      ...product.attributes,
    },
    // A feature set may offer more option attributes than the product varies on.
    ...(product.variants === null ? {} : { variantAxes: [product.variantAttribute] }),
    imageIds: created.imageId === null ? [] : [created.imageId],
    variants:
      product.variants === null
        ? variantIds.map((variantId) => ({ variantId, labels: { [locale]: product.name } }))
        : product.variants.map(([option, label], index) => ({
            variantId: variantIds[index],
            optionValues: { [product.variantAttribute]: option },
            labels: { [locale]: label },
          })),
  });
  let { variantIds } = created;
  if (product.variants !== null && variantIds.length !== product.variants.length) {
    // New variants are named by a placeholder id; the server mints the real ones on the first save.
    const first = await admin.ok('PUT', `${base}/draft`, {
      variantIds: product.variants.map(() => null),
      content: content(product.variants.map((_, index) => `new${index + 1}`)),
    });
    variantIds = first.variantIds;
    created.variantIds = variantIds;
    save();
  }
  const saved = await admin.ok('PUT', `${base}/draft`, {
    variantIds,
    content: content(variantIds),
  });
  if (saved.refusedFields?.length > 0) {
    throw new Error(`${product.key}: refused fields ${JSON.stringify(saved.refusedFields)}`);
  }
  // A worker job may touch the same product between the save and the submit (`conflict.stale`).
  let submitted = await admin.request('POST', `${base}/submit`, { replacePending: false });
  if (submitted.status === 409 && submitted.body?.code === 'conflict.stale')
    submitted = await admin.request('POST', `${base}/submit`, { replacePending: false });
  if (submitted.status >= 300)
    throw new Error(
      `${product.key}: submit -> ${submitted.status} ${JSON.stringify(submitted.body).slice(0, 400)}`,
    );
  if (!submitted.body.published) throw new Error(`${product.key}: not published`);
  created.published = true;
  save();
  return true;
}

const asList = (value) => (Array.isArray(value) ? value : [value]);

/**
 * The Offer's status after the seller's submit, from its answer `{ published }` (BUG-021). The
 * Market's review policy decides: an Offer with a reason to wait (probation, fresh or prepared
 * handling, a certificate badge, ...) waits in the review queue for the admin; one with none goes
 * live at once and never reaches the queue. With the default policy (risk-based, 10 probation
 * Offers) a seller becomes Trusted after its tenth approval, so its next sealed Offer is published
 * at once. Any other answer stops the run rather than guessing.
 */
export function statusAfterSubmit(answer, sku) {
  if (answer?.published === true) return 'published';
  if (answer?.published === false) return 'pending-first-publish';
  throw new Error(`submit offer ${sku}: unexpected answer ${JSON.stringify(answer).slice(0, 200)}`);
}

/** Every Offer the seller already has, by SKU, page by page (a page holds 50 at most). */
async function offersBySku(session) {
  const bySku = new Map();
  let afterId = null;
  do {
    const page = await session.ok(
      'GET',
      `/catalog/seller/offers?limit=50${afterId === null ? '' : `&afterId=${encodeURIComponent(afterId)}`}`,
    );
    for (const item of page.items) bySku.set(item.sellerSku, item);
    afterId = page.nextAfterId ?? null;
  } while (afterId !== null);
  return bySku;
}

export async function ensureOffers(admin, reviewer, scenario, seller, session, state, log) {
  const { locale } = scenario;
  const bySku = await offersBySku(session);
  const prefix = seller.key.slice(0, 3).toUpperCase();
  const offers = [];
  for (const [index, entry] of scenario.offers[seller.key].entries()) {
    const product = scenario.products.find((item) => item.key === entry.product);
    if (!product) throw new Error(`${seller.key}: offer on unknown product ${entry.product}`);
    const sku = `${prefix}-${String(index + 1).padStart(3, '0')}`;
    let offer = bySku.get(sku);
    let offerId = offer?.offerId;
    if (!offer) {
      const created = await session.ok('POST', '/catalog/seller/offers', {
        productId: state.products[product.key].productId,
        sellerSku: sku,
        conditionCode: 'new',
        description: { [locale]: product.short },
      });
      offerId = created.offerId;
      offer = { status: 'draft' };
    }
    if (offer.status === 'draft' || offer.status === 'changes-needed') {
      await session.ok('PUT', `/catalog/seller/offers/${offerId}/handling`, {
        handling: HANDLING[departmentOf(scenario, product.category)],
      });
      const submitted = await session.ok('POST', `/catalog/seller/offers/${offerId}/submit`, {});
      offer = { status: statusAfterSubmit(submitted, sku) };
    }
    if (offer.status === 'pending-first-publish') {
      const row = await findInReviewQueue(admin, offerId);
      if (!row) throw new Error(`offer ${offerId} is not in the review queue`);
      const pending = [];
      await write(
        admin,
        'POST',
        `/catalog/admin/offers/${offerId}/approve`,
        { version: row.version },
        pending,
        `approve offer ${sku}`,
      );
      await settle(reviewer, pending, log);
    }
    offers.push({ offerId, sku, entry, product });
  }
  return offers;
}

/** The certificate type tag on a certified seller's meat and poultry Offers. */
async function ensureTags(session, seller, offers, scenario) {
  if (seller.certificate === null) return 0;
  let tagged = 0;
  for (const { offerId, product } of offers) {
    if (!scenario.taggedDepartments.has(departmentOf(scenario, product.category))) continue;
    const answer = await session.request('POST', `/catalog/seller/offers/${offerId}/tags`, {
      typeCode: seller.certificate.type,
    });
    if (answer.status >= 200 && answer.status < 300) tagged += 1;
    else if (!['tag.exists', 'offer.change-pending'].includes(answer.body?.code))
      throw new Error(
        `${seller.key}: tag ${offerId} -> ${answer.status} ${JSON.stringify(answer.body)}`,
      );
  }
  return tagged;
}

async function ensureStockAndPrices(session, seller, offers, state, scenario) {
  const { currency } = scenario;
  const sources = await session.ok('GET', '/inventory/seller/sources');
  const source = sources.sources.find((item) => item.isDefault) ?? sources.sources[0];
  const endsAt = new Date(Date.now() + 14 * DAY).toISOString().replace(/\.\d+Z$/, 'Z');
  for (const { offerId, entry, product } of offers) {
    const variantIds = state.products[product.key].variantIds;
    const stockLevels = asList(entry.stock);
    const selling = asList(entry.price);
    const was = entry.was === undefined ? null : asList(entry.was);
    const stock = await session.ok('GET', `/inventory/seller/offers/${offerId}/stock`);
    for (const [index, variantId] of variantIds.entries()) {
      const row = stock.variants.find((variant) => variant.variantId === variantId).sources[0];
      if (row.onHand === 0) {
        await session.ok(
          'PUT',
          `/inventory/seller/offers/${offerId}/variants/${variantId}/sources/${source.id}/stock`,
          { onHand: stockLevels[index], expectedVersion: row.version },
        );
      }
      const regular = was === null ? selling[index] : was[index];
      let prices = await session.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
      let price = prices.variants.find((variant) => variant.variantId === variantId);
      if (price.inForce === null && price.held === null) {
        await session.ok(
          'PUT',
          `/pricing/seller/offers/${offerId}/variants/${variantId}/regular-price`,
          { amount: String(regular), currency, expectedVersion: price.seriesVersion ?? null },
        );
        prices = await session.ok('GET', `/pricing/seller/offers/${offerId}/prices`);
        price = prices.variants.find((variant) => variant.variantId === variantId);
      }
      if (was !== null && price.special === null && price.heldSpecial === null) {
        await session.ok(
          'PUT',
          `/pricing/seller/offers/${offerId}/variants/${variantId}/special-price`,
          {
            amount: String(selling[index]),
            currency,
            endsAt,
            expectedVersion: price.seriesVersion,
          },
        );
      }
    }
  }
}

/** One regular price rise above the jump threshold: the platform holds it for the admin. */
async function heldPrice(sessions, offersBySeller, scenario, state, log) {
  const { held } = scenario;
  if (held === null) return;
  const session = sessions.get(held.seller);
  const offer = offersBySeller.get(held.seller)?.find((item) => item.product.key === held.product);
  if (!session || !offer) return;
  const variantId = state.products[held.product].variantIds[0];
  const prices = await session.ok('GET', `/pricing/seller/offers/${offer.offerId}/prices`);
  const price = prices.variants.find((variant) => variant.variantId === variantId);
  if (price.held !== null || price.inForce?.amount === String(held.amount)) return;
  const written = await session.ok(
    'PUT',
    `/pricing/seller/offers/${offer.offerId}/variants/${variantId}/regular-price`,
    {
      amount: String(held.amount),
      currency: scenario.currency,
      expectedVersion: price.seriesVersion,
    },
  );
  log(
    written.status === 'pending-review'
      ? `  ${held.seller}: price rise on ${held.product} held for the admin`
      : `  note: the ${held.product} rise was ${written.status}, not held (check the Market's pricing.jumpThreshold)`,
  );
}

/** How many stores are filled at the same time. */
const STORES_AT_ONCE = 5;

export async function productsPack({
  admin,
  reviewer,
  scenario,
  categoryIds,
  sessions,
  state,
  save,
  log,
}) {
  let made = 0;
  for (const product of scenario.products) {
    if (await ensureProduct(admin, product, scenario, categoryIds, state, save)) made += 1;
  }
  log(`  ${scenario.products.length} products (${made} new)`);
  const offersBySeller = new Map();
  let offerCount = 0;
  let tagCount = 0;
  // The API limits what one account sends a minute, so the stores are filled side by side.
  const fill = async (seller) => {
    const session = sessions.get(seller.key);
    if (!session || !scenario.offers[seller.key]) return;
    const offers = await ensureOffers(admin, reviewer, scenario, seller, session, state, log);
    const tags = await ensureTags(session, seller, offers, scenario);
    tagCount += tags;
    await ensureStockAndPrices(session, seller, offers, state, scenario);
    offersBySeller.set(seller.key, offers);
    offerCount += offers.length;
  };
  const waiting = [...scenario.sellers];
  const line = async () => {
    while (waiting.length > 0) await fill(waiting.shift());
  };
  await Promise.all(Array.from({ length: STORES_AT_ONCE }, line));
  log(`  ${offerCount} offers on ${offersBySeller.size} stores (${tagCount} tags added now)`);
  await heldPrice(sessions, offersBySeller, scenario, state, log);
}
