#!/usr/bin/env node
// Fills the queues and lists of the admin panel that the sample data leaves empty, so each page of
// the Admin guide has something to show: brands, tags, business activities, customer groups, and one
// or two waiting items in each review queue. Run it after busy-store.mjs. Every step stands alone: one
// that fails is reported and the others still run. A second run leaves what is already there.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, assertLocalDevelopment } from '../../../scripts/ops-data/guard.mjs';
import { API, stepUp } from '../../../scripts/ops-data/lib.mjs';
import { acquireRun } from '../../../scripts/ops-data/lock.mjs';
import { certificateScan, placeholder } from '../../../scripts/ops-data/media.mjs';
import { adminPack } from '../../../scripts/ops-data/packs/admin.mjs';
import { signedInBuyer } from '../../../scripts/ops-data/packs/orders.mjs';
import { approveOpen, settle, write } from '../../../scripts/ops-data/packs/requests.mjs';
import { sellerSignIn } from '../../../scripts/ops-data/packs/sellers.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { STATE_DIR, readState, writeState } from '../../../scripts/ops-data/state.mjs';
import { PASSWORD, STORE } from './sample.mjs';

const { market, locale } = SCENARIO;
/** The refusals that say an earlier run already did the step. */
const DONE =
  /near-duplicate|taken|already|exists|open-exists|duplicate|code-in-use|name-in-use|not-eligible/;

// Run it through stack.sh, which checks the database first: this script sees only the API. The operator
// command that invites the sample admin writes to DATABASE_URL.
const { DATABASE_URL } = process.env;
assertLocalDevelopment({ urls: { API, ...(DATABASE_URL ? { DATABASE_URL } : {}) } });
const state = readState(market);
const release = acquireRun(STATE_DIR, 'docs-pictures');
let failed = 0;

/** One part of the work: its failure is told and does not stop the rest. */
async function step(label, work) {
  try {
    await work();
    console.log(`  ${label}`);
  } catch (error) {
    if (DONE.test(error.message)) return console.log(`  ${label}: there already`);
    failed += 1;
    console.log(`  ${label}: FAILED ${error.message.slice(0, 500)}`);
  }
}

try {
  const log = (message) => console.log(message);
  const { admin, reviewer } = await adminPack({
    scenario: SCENARIO,
    password: PASSWORD,
    state,
    save: () => writeState(market, state),
    log,
  });
  const pending = [];
  /** An admin's change; the second admin approves it where the Market asks for one. */
  const change = async (method, path, body, label) => {
    const answer = await write(admin, method, path, body, pending, label);
    await settle(reviewer, pending, log);
    return answer;
  };
  const sessions = new Map();
  const seller = async (key) => {
    if (!sessions.has(key)) {
      const store = SCENARIO.sellers.find((item) => item.key === key);
      sessions.set(key, (await sellerSignIn(store, PASSWORD, market)).session);
    }
    return sessions.get(key);
  };
  const sellerId = (key) => state.sellers[key].sellerId;
  const NOTE = { note: 'Stores asked for it in the last month' };

  const categories = new Map();
  const collect = (nodes) => {
    for (const node of nodes ?? []) {
      if (node.slug) categories.set(node.slug, node.categoryId ?? node.id);
      collect(node.children);
    }
  };
  const tree = await admin.ok('GET', '/catalog/admin/categories');
  collect(tree.categories ?? tree.items ?? tree.rows ?? tree.nodes ?? tree);

  // The lists an admin keeps.
  for (const [name, summary, originCountry] of [
    ['Harbour Pantry', 'Rice, beans and tins for the family kitchen.', 'AU'],
    ['Cedar Grove', 'Olive oil and preserves from small farms.', 'LB'],
    ['Golden Crescent', 'Tea, dates and sweets.', 'AE'],
  ])
    await step(`brand ${name}`, () =>
      change('POST', '/catalog/admin/brands', { name, summary, originCountry }, `brand ${name}`),
    );
  for (const [group, name, words] of [
    ['occasion', 'Eid table', ['eid', 'eid feast']],
    ['occasion', 'Ramadan', ['iftar', 'suhoor']],
    ['cuisine', 'Lebanese', ['levantine']],
    ['cuisine', 'Pakistani', []],
    ['use', 'Barbecue', ['bbq', 'grill']],
  ])
    await step(`tag ${name}`, () =>
      change(
        'POST',
        '/catalog/admin/topics',
        { group, names: { [locale]: name }, synonyms: words.length ? { [locale]: words } : {} },
        `tag ${name}`,
      ),
    );
  for (const [name, slugs, checks] of [
    ['Butcher', ['meat', 'poultry'], ['Food business licence seen', 'Cold room photo seen']],
    ['Bakery', ['bakery'], ['Food business licence seen']],
    ['Grocery store', ['pantry', 'dairy', 'drinks'], []],
  ])
    await step(`business activity ${name}`, () =>
      change(
        'POST',
        '/catalog/admin/business-activities',
        {
          names: { [locale]: name },
          categoryIds: slugs.map((slug) => categories.get(slug)).filter(Boolean),
          reviewChecklist: checks.map((text) => ({ text })),
        },
        `activity ${name}`,
      ),
    );
  for (const group of [
    {
      name: 'Community kitchens',
      description: 'Soup kitchens and school canteens that buy in bulk.',
      kind: 'manual',
    },
    {
      name: 'Regular buyers',
      description: 'Two or more paid orders.',
      kind: 'rule',
      rule: { orders: { min: 2 } },
    },
  ])
    await step(`customer group ${group.name}`, () =>
      admin.ok('POST', '/customers/admin/groups', group),
    );

  await step('names of brands', async () => {
    const read = async () =>
      (await admin.ok('GET', '/catalog/admin/unlinked-brand-names?pageSize=100')).items;
    const open = await read();
    const key = (name) => open.find((item) => item.name === name)?.nameKey;
    // Some names become brands with products, and the names of the stores are no brands.
    const LINKED = ['Spice Route', 'Atlas Mills', 'Golden Harvest', 'Darling Downs Dairy'];
    for (const name of LINKED.filter((item) => key(item))) {
      await admin.request('POST', '/catalog/admin/brands', { name, originCountry: 'AU' });
      const { items } = await admin.ok(
        'GET',
        `/catalog/admin/brands?q=${encodeURIComponent(name)}`,
      );
      const brand = items.find((item) => item.name === name);
      await admin.ok('POST', '/catalog/admin/unlinked-brand-names/link', {
        nameKey: key(name),
        brandId: brand.id,
      });
    }
    const stores = SCENARIO.sellers
      .map((store) => key(store.storeName ?? store.name))
      .filter(Boolean);
    if (stores.length > 0)
      await admin.ok('POST', '/catalog/admin/unlinked-brand-names/ignore', {
        ignored: true,
        nameKeys: stores,
      });
  });
  await step('members of a group', async () => {
    const { items, groups } = await admin.ok('GET', '/customers/admin/groups');
    const group = (items ?? groups).find((item) => item.name === 'Community kitchens');
    const list = await admin.ok('POST', '/customers/admin/list', { view: 'active' });
    const ids = (list.items ?? list.rows).slice(0, 4).map((row) => row.accountId);
    await admin.ok('POST', `/customers/admin/groups/${group.id ?? group.groupId}/members/add`, {
      ids,
    });
  });
  await step('contact of the sample issuer', async () => {
    const list = await admin.ok('GET', '/certification/admin/issuers?pageSize=100');
    const issuer = (list.items ?? list.issuers).find((item) =>
      item.displayName.startsWith('Sample Halal Certifier'),
    );
    await change(
      'POST',
      `/certification/admin/issuers/${issuer.issuerId}/contacts`,
      { version: issuer.version, kind: 'email-domain', value: 'certifier.example' },
      'contact of the issuer',
    );
  });

  // The food facts of the catalogue seed: without them no product reaches the diet reviews.
  await step('food facts', async () => {
    const seed = JSON.parse(readFileSync(resolve(ROOT, `config/catalog-seed/${market}.json`)));
    const { items } = await admin.ok('GET', '/catalog/admin/feature-sets');
    const grocery = items.find((item) => item.code === 'grocery');
    const set = await admin.ok('GET', `/catalog/admin/feature-sets/${grocery.id}`);
    if (set.groups.some((group) => group.groupCode === 'food-facts')) return;
    const facts = seed.attributes.families
      .find((family) => family.code === 'food-general')
      .groups.find((group) => group.groupCode === 'food-facts');
    for (const { code } of facts.attributes) {
      const one = seed.attributes.definitions.find((item) => item.code === code);
      const made = await admin.request('POST', '/catalog/admin/attributes', {
        code,
        dataType: one.dataType,
        names: one.names,
        helpText: {},
        localizable: one.localizable,
        material: one.material,
        isVariantOption: one.isVariantOption,
        bounds: one.bounds,
        ...(one.options.length
          ? { options: one.options.map(({ code: value, labels }) => ({ code: value, labels })) }
          : {}),
        ...NOTE,
      });
      if (made.status >= 300) {
        if (DONE.test(JSON.stringify(made.body))) continue;
        throw new Error(`${code}: ${JSON.stringify(made.body)}`);
      }
      const detail = await admin.ok('GET', `/catalog/admin/attributes/${made.body.attribute.id}`);
      await admin.ok('POST', `/catalog/admin/attributes/${made.body.attribute.id}/publish`, {
        version: detail.version,
      });
    }
    const group = (item) => ({
      groupCode: item.groupCode,
      names: item.names,
      attributes: item.attributes.map(({ code, level }) => ({ code, level })),
    });
    await change(
      'PUT',
      `/catalog/admin/feature-sets/${set.id}`,
      {
        names: set.names,
        // The group has its fixed place, right after the Core group.
        groups: [set.groups[0], facts, ...set.groups.slice(1)].map(group),
        version: set.version,
      },
      'food facts in the grocery set',
    );
    await approveOpen(reviewer, 'catalogue', log);
  });

  // What the stores ask for.
  await step('tag suggestion', async () => {
    const session = await seller(STORE);
    const { productId } = await ownProduct(session, 'Smoked beef brisket slices', 'DOCS-BRISKET', {
      brand: 'Kedron Smokehouse',
      category: 'beef-roasts-and-ribs',
      photo: 'meat',
      storage: 'chilled',
    });
    for (const label of ['Picnic', 'Slow cooked'])
      await session.ok('POST', `/catalog/seller/products/${productId}/topic-suggestions`, {
        label,
      });
  });
  await step('own product waiting for a check', async () => {
    const session = await seller('sunnybank');
    await ownProduct(session, 'Gluten free rice crackers', 'DOCS-CRACKERS', {
      brand: 'Sunnybank Kitchen',
      category: 'sweet-biscuits',
      photo: 'bread',
      storage: 'ambient',
      attributes: {
        'food-diet': ['gluten-free'],
        'food-allergen-statement-complete': true,
        'food-ingredients': 'Rice, sunflower oil, salt',
      },
    });
  });
  await step('food facts for a diet review', async () => {
    const reviews = await admin.ok('GET', '/catalog/admin/diet-reviews');
    if (reviews.totalOpen > 0) return;
    const { productId } = state.products.shortbread;
    const base = `/catalog/admin/platform-products/${productId}`;
    const page = await admin.ok('GET', base);
    const draft = page.draft ?? page.workingCopy ?? page;
    const content = structuredClone(draft.content);
    Object.assign(content.attributeValues, {
      manufacturer: 'Annerley Bake House',
      'food-contains': ['milk'],
      'food-allergen-statement-complete': true,
      'food-ingredients': 'Rice flour, butter (milk), sugar, sea salt',
    });
    await admin.ok('PUT', `${base}/draft`, {
      variantIds: state.products.shortbread.variantIds,
      content,
    });
    await admin.ok('POST', `${base}/submit`, { replacePending: true });
  });
  await step('request to change business activities', async () => {
    const session = await seller('annerley');
    const list = await admin.ok('GET', '/catalog/admin/business-activities');
    const rows = list.items ?? list.activities ?? list.rows;
    const id = (name) => {
      const row = rows.find((item) => (item.names?.[locale] ?? item.name) === name);
      return row.activityId ?? row.id;
    };
    await session.ok('POST', '/sellers/own-activity-requests', {
      mainActivityId: id('Butcher'),
      extraActivityIds: [id('Grocery store')],
      note: 'We opened a small grocery corner next to the counter.',
    });
  });
  await step('size request', async () => {
    const session = await seller(STORE);
    const list = await session.ok('GET', '/catalog/seller/offers?limit=50');
    const wanted = state.products['diced-lamb'].productId;
    const offer = (list.items ?? list.offers ?? list.rows).find(
      (item) => (item.productId ?? item.product?.productId) === wanted,
    );
    await session.ok(
      'POST',
      `/catalog/seller/offers/${offer.offerId ?? offer.id}/variant-requests`,
      {
        optionValues: { 'pack-size': 'kg5' },
      },
    );
  });
  await step('category proposal', async () => {
    await admin.ok('PUT', `/sellers/admin/${sellerId(STORE)}/category-proposals`, {
      allowed: true,
    });
    await (
      await seller(STORE)
    ).ok('POST', '/catalog/seller/category-proposals', {
      platformParentId: categories.get('bbq'),
      texts: { [locale]: { name: 'Smoked meats', shortDescription: 'Smoked in our own shop.' } },
    });
  });
  await step('certificate waiting for a review', async () => {
    const session = await seller('moorooka');
    const list = await session.ok('GET', '/certification/seller/certificates');
    if (list.certificates.some((item) => item.typeCode === 'halal')) return;
    const issuers = await admin.ok('GET', '/certification/admin/issuers?pageSize=100');
    const issuer = (issuers.items ?? issuers.issuers).find((item) =>
      item.displayName.startsWith('Sample Halal Certifier'),
    );
    const dates = { issueDate: '2026-09-01', expiryDate: '2027-08-31' };
    const made = await session.ok('POST', '/certification/seller/certificates', {
      typeCode: 'halal',
    });
    const id = (made.certificate ?? made).certificateId;
    const path = `/certification/seller/certificates/${id}`;
    await session.ok('PUT', path, {
      issuerId: issuer.issuerId,
      certificateNumber: 'SAMPLE-HC-2041',
      ...dates,
      selfDeclared: null,
      selfDeclarationNote: null,
    });
    await session.ok('POST', `${path}/documents`, {
      data: await certificateScan({
        holder: SCENARIO.sellers.find((item) => item.key === 'moorooka').businessName,
        number: 'SAMPLE-HC-2041',
        issuer: issuer.displayName,
        ...dates,
      }),
    });
    await session.ok('POST', `${path}/submit`, {});
  });

  await step('monthly target', async () => {
    const read = await admin.ok('GET', '/settings/admin/monthly-revenue-target');
    if (read.target) return;
    await change(
      'PUT',
      '/settings/admin/monthly-revenue-target',
      {
        target: { amount: '600000', currency: SCENARIO.currency },
        expectedVersion: read.version,
        ...NOTE,
      },
      'monthly target',
    );
  });

  // A detail that products now lack, and a change that a second admin has not looked at yet.
  const setOf = async (code) => {
    const { items } = await admin.ok('GET', '/catalog/admin/feature-sets');
    const { id } = items.find((item) => item.code === code);
    return admin.ok('GET', `/catalog/admin/feature-sets/${id}`);
  };
  const entries = (set, levelOf = () => null) =>
    set.groups.map((group) => ({
      groupCode: group.groupCode,
      names: group.names,
      attributes: group.attributes.map(({ code, level }) => ({
        code,
        level: levelOf(code) ?? level,
      })),
    }));
  await step('required detail', async () => {
    const set = await setOf('grocery');
    const required = (code) => (code === 'manufacturer' ? 'required' : null);
    await change(
      'PUT',
      `/catalog/admin/feature-sets/${set.id}`,
      { names: set.names, groups: entries(set, required), version: set.version },
      'grocery set',
    );
  });
  await step('system requests', async () => {
    const open = await admin.ok('GET', '/system-requests/admin/requests?status=open&pageSize=1');
    if (open.rows.length > 0) return;
    for (const [code, name, help, note] of [
      ['cut', 'Cut', 'For example shoulder, leg or neck.', 'Buyers ask butchers for the cut'],
      ['heat', 'Heat', 'Mild, medium or hot.', 'Buyers ask how hot a sauce is'],
      ['marinade', 'Marinade', 'For example garlic and lemon.', 'Needed for the barbecue season'],
    ]) {
      const content = { names: { [locale]: name }, note };
      const found = await admin.ok('GET', `/catalog/admin/attributes?search=${code}&pageSize=100`);
      const known = found.items.find((item) => item.code === code);
      if (!known) {
        const made = { code, dataType: 'text', helpText: { [locale]: help }, ...content };
        await admin.ok('POST', '/catalog/admin/attributes', made);
        continue;
      }
      // An earlier request is decided: the next change makes a new one.
      const { version } = await admin.ok('GET', `/catalog/admin/attributes/${known.id}`);
      await admin.ok('PUT', `/catalog/admin/attributes/${known.id}`, {
        ...content,
        helpText: { [locale]: version % 2 ? `${help} One word is enough.` : help },
        version,
      });
    }
  });

  // Customers.
  await step('customer who joined through a store link', async () => {
    const session = await seller(STORE);
    const store = SCENARIO.sellers.find((item) => item.key === STORE);
    const { link } = await session.ok('POST', '/customers/seller/invite-link/refresh');
    const token = String(link.token ?? link.url ?? link)
      .split(/[/#=]/)
      .pop();
    for (const [key, email] of [
      ['owner', store.email],
      ['new', 'hana.farah@buyers.example'],
    ]) {
      const buyer = await signedInBuyer({ key, email }, PASSWORD, market, true);
      // The owner's own claim is refused, and an admin sees the attempt.
      const joined = await buyer.session.request('POST', '/customers/me/store-invitation', {
        token,
      });
      if (joined.status >= 300 && key !== 'owner') throw new Error(JSON.stringify(joined.body));
    }
  });
  await step('request to delete an account', async () => {
    const buyer = await signedInBuyer(
      { key: 'leaving', email: 'sami.aziz@buyers.example' },
      PASSWORD,
      market,
      true,
    );
    const list = await admin.ok('POST', '/customers/admin/list', { view: 'all', q: 'sami.aziz' });
    const row = (list.items ?? list.rows)[0];
    await stepUp(admin, state.admin.secret, 'customers.buyer-account.delete');
    await admin.ok('POST', `/customers/admin/buyers/${row.accountId}/deletion-requests`, {
      ticketRef: 'SUP-1042',
      reason: 'The buyer asked support to delete the account.',
      confirm: true,
    });
    void buyer;
  });

  /** A product of the store's own, found by its name or made now, and sent when it is a draft. */
  async function ownProduct(session, name, sellerSku, options = null) {
    const found = await session.ok('GET', `/catalog/seller/products?q=${encodeURIComponent(name)}`);
    const known = found.items.find((item) => item.name === name);
    if (known && (known.status !== 'draft' || options === null)) return known;
    const { productId } =
      known ??
      (await session.ok('POST', '/catalog/seller/products', {
        typeCode: 'simple',
        sellerSku,
        conditionCode: 'new',
        description: { [locale]: `${name}, made and packed by our store.` },
      }));
    const base = `/catalog/seller/products/${productId}`;
    const { imageId } = await session.ok('POST', `${base}/images`, {
      data: placeholder(options.photo),
    });
    const variantIds = (await session.ok('GET', base)).variants.map((item) => item.variantId);
    const saved = await session.ok('PUT', `${base}/draft`, {
      variantIds,
      content: {
        texts: {
          [locale]: {
            name,
            shortDescription: `${name}, 250 g`,
            description: `${name}. 250 g pack.`,
          },
        },
        categoryIds: [categories.get(options.category)],
        taxCategoryCode: 'gst_free',
        storageTemperature: options.storage,
        dangerousGoods: 'none',
        attributeValues: {
          brand: options.brand,
          'country-of-origin': 'AU',
          storage: options.storage === 'ambient' ? 'pantry' : options.storage,
          ...options.attributes,
        },
        imageIds: [imageId],
        variants: variantIds.map((variantId) => ({ variantId, labels: { [locale]: name } })),
      },
    });
    if (saved.refusedFields?.length) throw new Error(JSON.stringify(saved.refusedFields));
    await session.ok('POST', `${base}/submit`, { replacePending: false });
    return { productId };
  }
  log(failed === 0 ? 'The queues are ready for their pictures' : `${failed} steps failed`);
} finally {
  release();
}
if (failed > 0) process.exitCode = 1;
