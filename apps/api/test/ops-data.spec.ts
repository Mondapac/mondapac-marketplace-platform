import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  fixedSigningSecrets,
  StripeWebhookSignature,
} from '../src/modules/payments/infrastructure/stripe-webhook-signature';

import {
  matchClaimTerms,
  prepareVocabulary,
} from '../src/modules/certification/domain/claim-text-matcher';
import {
  BUSINESS_CODES,
  BUSINESS_TEXT_MAX,
  COMPANY_ABN_CODE,
  isKnownCountry,
  isPlainBusinessText,
  isValidAbn,
} from '../src/modules/settings/domain/definitions';
import { parsePostContent, type PostKind } from '../src/modules/blog/domain/content';
import { ORIGIN_RESERVE_LIMITS } from '../src/modules/inventory/domain/rate-limits';
import { parsePostSlug } from '../src/modules/blog/domain/slug';
import { parseCategory } from '../src/modules/blog/domain/taxonomy';
import { REVIEWS_MODERATE_STEP_UP } from '../src/modules/reviews/contracts/step-up';
import { PUBLISH_REASON_CODES, statusAfter } from '../src/modules/reviews/domain/moderation';
import { FAST_DELIVERY_SIGNAL } from '../src/modules/reviews/domain/seller-overlap';
import { parseNewPage } from '../src/modules/storefront/domain/page-settings';
import {
  addPlacement,
  publishProblems,
  type AddInput,
  type Placements,
} from '../src/modules/storefront/domain/placements';
import { parseSearchSettings } from '../src/modules/storefront/domain/search-settings';
import { parseSiteMenu, type SiteMenu } from '../src/modules/storefront/domain/site-menu';
import {
  missingForSliderPublish,
  parseSlider,
  parseSliderName,
} from '../src/modules/storefront/domain/sliders';
import {
  RESERVED_SLUGS,
  SYSTEM_PAGES,
  templateOf,
} from '../src/modules/storefront/domain/templates';

// scripts/ops-data (the operational test data loader, phase 2): the guards that keep it off any
// production system, and the invariants of the AU scenario's catalog structure. The strict local
// guard itself is covered by demo-seed.spec.ts (the demo seed uses the same function).

const REPO_ROOT = path.resolve(__dirname, '../../..');

/** Runs a module snippet in the repository root; answers its exit status and output. */
function run(code: string, env: Record<string, string | undefined> = {}) {
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: REPO_ROOT,
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

describe('the ops-data Stripe key guard', () => {
  // The key goes in through the environment, as the loader reads it, so the output can show
  // that the guard never prints it.
  const check = (key: string | undefined) =>
    run(
      `import { assertStripeTestKey } from './scripts/ops-data/guard.mjs';
       assertStripeTestKey(process.env.STRIPE_SECRET_KEY);
       console.log('allowed');`,
      { STRIPE_SECRET_KEY: key },
    );

  it('allows no key, a secret test key and a restricted test key', () => {
    expect(check(undefined).out).toContain('allowed');
    expect(check('').out).toContain('allowed');
    expect(check('sk_test_51abcdefgh').out).toContain('allowed');
    expect(check('rk_test_51abcdefgh').out).toContain('allowed');
  });

  it('refuses a live key or anything else, without printing it', () => {
    for (const key of [
      'sk_live_51abcdefgh',
      'rk_live_51abcdefgh',
      'pk_test_51abcdefgh',
      'not-a-stripe-key-123',
    ]) {
      const answer = check(key);
      expect(answer.status).not.toBe(0);
      expect(answer.out).toContain('not a Stripe test-mode key');
      expect(answer.out).not.toContain(key);
    }
  });
});

describe('the ops-data database marker guard', () => {
  /** The guard against a stand-in client whose database-level settings are `setconfig`. */
  const check = (setconfig: string[] | null) =>
    run(
      `import { assertDatabaseMarker } from './scripts/ops-data/guard.mjs';
       const db = { query: async (sql) => {
         if (!sql.includes('pg_db_role_setting') || !sql.includes('setrole = 0')) throw new Error('unexpected query');
         return { rows: ${JSON.stringify(setconfig)} === null ? [] : [{ setconfig: ${JSON.stringify(setconfig)} }] };
       } };
       await assertDatabaseMarker(db);
       console.log('allowed');`,
    );

  it('allows a database whose own settings carry mondapac.env = ops-test', () => {
    expect(check(['mondapac.env=ops-test']).out).toContain('allowed');
    expect(check(['search_path=catalog', 'mondapac.env=ops-test']).out).toContain('allowed');
  });

  it('refuses a database without the marker or with another value', () => {
    for (const setconfig of [
      null,
      [],
      ['search_path=catalog'],
      ['mondapac.env=production'],
      ['mondapac.env=ops-test-x'],
    ]) {
      const answer = check(setconfig);
      expect(answer.status).not.toBe(0);
      expect(answer.out).toContain('no operational test marker');
    }
  });
});

describe('the ops-data AU scenario', () => {
  it('names each category once, parents first, and links only known categories, sets and attributes', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const { categories, attributes, featureSets, links, cultures } = SCENARIO.catalog;
      const problems = [];
      const seen = new Set();
      for (const c of categories) {
        if (seen.has(c.slug)) problems.push('slug repeated ' + c.slug);
        if (c.parent !== null && !seen.has(c.parent)) problems.push('parent after child ' + c.slug);
        if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)) problems.push('bad slug ' + c.slug);
        seen.add(c.slug);
      }
      const codes = new Set(attributes.map((a) => a.code));
      if (codes.size !== attributes.length) problems.push('attribute code repeated');
      for (const set of featureSets) {
        const first = set.groups[0];
        if (first.groupCode !== 'core') problems.push(set.code + ': the first group is not core');
        for (const g of set.groups) for (const [code, level] of g.attributes) {
          if (!codes.has(code)) problems.push(set.code + ': unknown attribute ' + code);
          if (!['required', 'recommended', 'optional'].includes(level)) problems.push(set.code + ': bad level ' + level);
        }
      }
      const sets = new Set(featureSets.map((s) => s.code));
      for (const l of links) {
        const c = categories.find((x) => x.slug === l.category);
        if (!c || c.parent !== null) problems.push('link is not on a department ' + l.category);
        if (!sets.has(l.featureSet)) problems.push('unknown feature set ' + l.featureSet);
        for (const f of l.filters) {
          const a = attributes.find((x) => x.code === f);
          if (!a || !a.filter) problems.push(l.category + ': filter is not a filterable attribute ' + f);
        }
      }
      const departments = categories.filter((c) => c.parent === null).map((c) => c.slug);
      for (const d of departments) if (!links.some((l) => l.category === d)) problems.push('department without a feature set ' + d);
      if (cultures.filter((c) => c.isDefault).length !== 1) problems.push('not exactly one default culture');
      const words = /halal|kosher|vegan|organic|certified|authentic|official|verified/i;
      const texts = [...categories.map((c) => c.name), ...attributes.map((a) => a.name), ...cultures.map((c) => c.name + ' ' + c.description)];
      for (const t of texts) if (words.test(t)) problems.push('claim word in ' + t);
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('has sellers in every onboarding state, each with a unique email, slug and valid ABN', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const problems = [];
      const states = new Set(SCENARIO.sellers.map((s) => s.state));
      for (const state of ['approved', 'in-review', 'rejected', 'suspended', 'draft'])
        if (!states.has(state)) problems.push('no seller in state ' + state);
      for (const field of ['key', 'email', 'slug', 'abn', 'storeName'])
        if (new Set(SCENARIO.sellers.map((s) => s[field])).size !== SCENARIO.sellers.length) problems.push(field + ' repeated');
      const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
      for (const s of SCENARIO.sellers) {
        const digits = s.abn.split('').map(Number);
        digits[0] -= 1;
        if (s.abn.length !== 11 || digits.reduce((sum, d, i) => sum + d * weights[i], 0) % 89 !== 0) problems.push('bad ABN ' + s.key);
        if (!s.email.endsWith('.example')) problems.push('email outside .example ' + s.key);
        if (s.state === 'rejected' && !s.rejection) problems.push('no rejection reason ' + s.key);
        if (s.state === 'suspended' && !s.suspension) problems.push('no suspension reason ' + s.key);
        if (s.certificate && s.certificate.expiryDate <= s.certificate.issueDate) problems.push('certificate dates ' + s.key);
      }
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('puts products on level 3, sells them only through approved sellers, and shapes prices by variant', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const problems = [];
      const bySlug = new Map(SCENARIO.catalog.categories.map((c) => [c.slug, c]));
      const level = (slug) => { let n = 1; let c = bySlug.get(slug); while (c.parent !== null) { c = bySlug.get(c.parent); n += 1; } return n; };
      const attributes = new Map(SCENARIO.catalog.attributes.map((a) => [a.code, a]));
      const keys = new Set();
      for (const p of SCENARIO.products) {
        if (keys.has(p.key)) problems.push('product repeated ' + p.key);
        keys.add(p.key);
        if (!bySlug.has(p.category)) { problems.push('unknown category ' + p.key); continue; }
        if (level(p.category) !== 3) problems.push('not on level 3 ' + p.key);
        if (!['gst_free', 'taxable'].includes(p.tax)) problems.push('tax ' + p.key);
        const storage = attributes.get('storage').options.map(([code]) => code);
        if (!storage.includes(p.storage)) problems.push('storage ' + p.key);
        if (p.variants !== null) {
          const options = attributes.get(p.variantAttribute).options.map(([code]) => code);
          for (const [option] of p.variants) if (!options.includes(option)) problems.push('option ' + p.key + ' ' + option);
        }
      }
      const approved = new Set(SCENARIO.sellers.filter((s) => s.state === 'approved').map((s) => s.key));
      for (const [seller, offers] of Object.entries(SCENARIO.offers)) {
        if (!approved.has(seller)) problems.push('offers of a seller that is not approved ' + seller);
        const listed = new Set();
        for (const o of offers) {
          const p = SCENARIO.products.find((x) => x.key === o.product);
          if (!p) { problems.push('unknown product ' + seller + ':' + o.product); continue; }
          if (listed.has(o.product)) problems.push('listed twice ' + seller + ':' + o.product);
          listed.add(o.product);
          const n = p.variants === null ? 1 : p.variants.length;
          for (const v of [o.price, o.stock, o.was]) {
            if (v === undefined) continue;
            const list = Array.isArray(v) ? v : [v];
            if (list.length !== n || !list.every((x) => Number.isInteger(x) && x > 0)) problems.push('shape ' + seller + ':' + o.product);
          }
          if (o.was !== undefined) {
            const was = Array.isArray(o.was) ? o.was : [o.was];
            const price = Array.isArray(o.price) ? o.price : [o.price];
            if (was.some((x, i) => x <= price[i])) problems.push('was not above price ' + seller + ':' + o.product);
          }
        }
      }
      const held = SCENARIO.offers[SCENARIO.held.seller]?.find((o) => o.product === SCENARIO.held.product);
      if (!held || SCENARIO.held.amount <= held.price) problems.push('held price');
      const words = /halal|halaal|kosher|vegan|organic|certified|authentic|official|verified/i;
      const texts = [
        ...SCENARIO.sellers.flatMap((s) => [s.storeName, s.businessName, s.about]),
        ...SCENARIO.products.flatMap((p) => [p.name, p.short, p.text, p.brand]),
      ];
      for (const t of texts) if (words.test(t)) problems.push('claim word in ' + t);
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('reviews only collected orders, with the order own products, and keeps the held one held', () => {
    // The reviews pack writes through the buyer API, which takes a review only for a product of a
    // delivered (collected) seller order of that buyer; a slip here stops the loader halfway.
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import { readFileSync } from 'node:fs';
      const rules = JSON.parse(readFileSync('config/markets/AU.json', 'utf8')).reviews;
      const { products, sellerRatings, replies, reports, votes } = SCENARIO.reviews;
      const problems = [];
      const orders = new Map(SCENARIO.orders.map((o) => [o.key, o]));
      const reviewable = (o) => o && (o.outcome === 'collected' || o.outcome === 'refunded');
      const keys = new Map();
      const run = (text) => new RegExp('(.)\\\\1{' + (rules.autoChecks.repeatedCharRun - 1) + ',}').test(text);
      const blocked = (text) => rules.autoChecks.blockedTerms.some((w) => new RegExp('\\\\b' + w + '\\\\b', 'i').test(text));
      for (const r of products) {
        const o = orders.get(r.order);
        if (!reviewable(o)) problems.push('not collected ' + r.key);
        else if (!o.lines.some(([store, product]) => store === r.store && product === r.product)) problems.push('not in the order ' + r.key);
        if (keys.has(r.key)) problems.push('key repeated ' + r.key);
        keys.set(r.key, o?.buyer);
        if (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) problems.push('rating ' + r.key);
        if ((r.title ?? '').length > rules.titleMaxLength || (r.body ?? '').length > rules.bodyMaxLength) problems.push('too long ' + r.key);
        const flagged = run((r.title ?? '') + ' ' + (r.body ?? '')) || blocked((r.title ?? '') + ' ' + (r.body ?? ''));
        if (flagged !== (r.expect === 'held')) problems.push('held mismatch ' + r.key);
      }
      if (!products.some((r) => r.expect === 'held')) problems.push('no held review');
      if (!products.some((r) => r.body === undefined)) problems.push('no review without text');
      for (const g of sellerRatings) {
        const o = orders.get(g.order);
        if (!reviewable(o) || !o.lines.some(([store]) => store === g.store)) problems.push('rating not collected ' + g.order);
        if (g.arrivedOk === false && !['damaged', 'missing-items', 'temperature', 'other'].includes(g.reasonCode)) problems.push('reason ' + g.order);
      }
      if (!sellerRatings.some((g) => g.arrivedOk === false)) problems.push('no rating that did not arrive OK');
      const published = (key) => keys.has(key) && products.find((r) => r.key === key).expect !== 'held';
      for (const x of [...replies, ...reports]) {
        if (!published(x.review)) problems.push('reply or report on an unknown or held review ' + x.review);
        else if (products.find((r) => r.key === x.review).store !== x.store) problems.push('another store ' + x.review);
      }
      if (replies.length === 0 || reports.length === 0 || votes.length === 0) problems.push('missing replies, reports or votes');
      const buyers = new Set(SCENARIO.buyers.map((b) => b.key));
      for (const v of votes) {
        if (!published(v.review)) problems.push('vote on an unknown or held review ' + v.review);
        if (!buyers.has(v.buyer) || keys.get(v.review) === v.buyer) problems.push('voter ' + v.buyer);
      }
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('carries no claim term of the seeded vocabulary in any text, as the claim matcher reads it', () => {
    // Catalog and sellers run every text through the claim matcher with the Market's whole
    // vocabulary, inactive types included, and its compact pass finds a term across word breaks
    // ("prepare every" holds "pareve"). A hit stops the loader halfway, so every string of the
    // scenario is checked here with the same matcher and the seeded terms.
    const seed = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'config/certification-seed/AU.json'), 'utf8'),
    ) as {
      types: { code: string; locales: Record<string, { claimTerms: string[] }> }[];
    };
    const vocabulary = prepareVocabulary(
      seed.types.map((type) => ({
        typeCode: type.code as never,
        terms: Object.values(type.locales).flatMap((locale) => locale.claimTerms),
      })),
    );
    // Keys whose values are codes, not text a buyer reads: a certificate's type names the claim
    // through a certificate, which is the allowed way.
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const out = [];
      const walk = (value, at) => {
        if (typeof value === 'string') out.push([at, value]);
        else if (Array.isArray(value)) value.forEach((v, i) => walk(v, at + '[' + i + ']'));
        else if (value !== null && typeof value === 'object')
          for (const [k, v] of Object.entries(value)) walk(v, at + '.' + k);
      };
      walk(SCENARIO, 'scenario');
      console.log(JSON.stringify(out));
    `);
    const strings = JSON.parse(answer.out) as [string, string][];
    expect(strings.length).toBeGreaterThan(100);
    const allowed = new Set(Object.values(seed.types).map((type) => type.code));
    const hits: string[] = [];
    for (let i = 0; i < strings.length; i += 100) {
      const batch = strings.slice(i, i + 100);
      matchClaimTerms(
        batch.map(([, text]) => text),
        vocabulary,
      ).forEach((matches, j) => {
        const [at, text] = batch[j]!;
        if (matches.length > 0 && !allowed.has(text)) {
          hits.push(`${at}: ${matches.map((m) => `${m.typeCode}/${m.pass}`).join(',')}`);
        }
      });
    }
    expect(hits).toEqual([]);
  });

  it('builds content and the blog on known categories, products and photos, within the editor limits, with no claim word', () => {
    const answer = run(`
      import { existsSync } from 'node:fs';
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const { slider, home, navigation, search, pages } = SCENARIO.content;
      const slugs = new Set(SCENARIO.catalog.categories.map((c) => c.slug));
      const departments = SCENARIO.catalog.categories.filter((c) => c.parent === null).map((c) => c.slug);
      const problems = [];
      const known = (slug, where) => { if (!slugs.has(slug)) problems.push(where + ': unknown category ' + slug); };
      // Home top, a slider document (slider PR 1.4): at most 8 slides live at once.
      const slides = slider.slides;
      if (slider.name !== 'Home top') problems.push('the home slider is not Home top');
      if (slides.length < 1 || slides.length > 8) problems.push('Home top holds 1 to 8 slides');
      slides.forEach((s, i) => {
        const at = 'slide ' + (i + 1);
        if (s.ctaLabel !== undefined && s.link === undefined) problems.push(at + ': a button without a link');
        if (s.title.length > 60 || (s.body ?? '').length > 160 || (s.ctaLabel ?? '').length > 24) problems.push(at + ': too long');
        if (s.link !== undefined) known(s.link, at);
        if (s.image !== undefined && !existsSync('apps/web/public/placeholders/' + s.image + '.jpg')) problems.push(at + ': no photo ' + s.image);
      });
      if ((home.main ?? []).length < 1) problems.push('the home page main slot is empty');
      for (const slug of navigation.departments) known(slug, 'navigation');
      if (search.popular.length < 1 || search.popular.length > 12) problems.push('popular searches: 1 to 12');
      for (const entry of search.popular) {
        if (typeof entry !== 'string') known(entry.category, 'popular searches');
        else if (entry.length < 2 || entry.length > 40) problems.push('popular search length ' + entry);
      }
      if (JSON.stringify(navigation.departments) !== JSON.stringify(departments)) problems.push('the drawer does not list every department in order');
      const { blog } = SCENARIO.content;
      const blogCategories = new Set(blog.categories.map((c) => c.slug));
      const sold = new Set(Object.values(SCENARIO.offers).flat().map((o) => o.product));
      for (const post of blog.posts) {
        if (!['news', 'product'].includes(post.kind)) problems.push(post.slug + ': kind the loader does not fill');
        if (!blogCategories.has(post.category)) problems.push(post.slug + ': unknown blog category');
        if (post.title.length > 120 || post.excerpt.length > 160 || !post.coverAlt) problems.push(post.slug + ': title, excerpt or cover text');
        if (!existsSync('apps/web/public/placeholders/' + post.cover + '.jpg')) problems.push(post.slug + ': no photo ' + post.cover);
        const cards = post.body.filter((b) => b.type === 'product_cards').flatMap((b) => b.products);
        if (post.kind === 'product' && cards.length === 0) problems.push(post.slug + ': a product post without products');
        for (const key of cards) if (!sold.has(key)) problems.push(post.slug + ': not on sale ' + key);
        for (const b of post.body) if (b.type === 'seller_card' && !SCENARIO.sellers.some((x) => x.key === b.seller && x.state === 'approved')) problems.push(post.slug + ': not an approved seller ' + b.seller);
      }
      if (!blog.posts.some((post) => post.slug === blog.featured)) problems.push('the featured post is not in the blog');
      if (blogCategories.size !== blog.categories.length) problems.push('blog category slug repeated');
      if (new Set(blog.posts.map((post) => post.slug)).size !== blog.posts.length) problems.push('post slug repeated');
      for (const r of navigation.rail) {
        if (r.label.length > 40) problems.push('rail label too long ' + r.label);
        if (!['system-page', 'category', 'page', 'path'].includes(r.target.kind)) problems.push('bad rail target ' + r.label);
      }
      const pageSlugs = new Set(pages.map((p) => p.slug));
      if (pageSlugs.size !== pages.length) problems.push('page slug repeated');
      const words = /halal|halaal|kosher|vegan|organic|authentic|official|verified/i;
      const texts = [
        ...slides.flatMap((s) => [s.title, s.body ?? '', s.ctaLabel ?? '']),
        ...Object.values(home).flat().map((m) => JSON.stringify(m.config)),
        ...navigation.rail.map((r) => r.label),
        ...search.popular.filter((entry) => typeof entry === 'string'),
        ...pages.map((p) => p.title + ' ' + JSON.stringify(p.blocks)),
        ...blog.posts.map((post) => post.title + ' ' + post.excerpt + ' ' + JSON.stringify(post.body)),
      ];
      for (const t of texts) if (words.test(t)) problems.push('claim word in ' + t);
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('gives its information pages only slugs the storefront accepts, never a system page key', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      console.log(JSON.stringify(SCENARIO.content.pages.map((page) => page.slug)));
    `);
    const slugs = JSON.parse(answer.out.trim()) as string[];
    expect(slugs.length).toBeGreaterThan(0);
    expect(slugs.filter((slug) => RESERVED_SLUGS.has(slug))).toEqual([]);
  });
});

describe('the ops-data orders pack: Stripe test mode and the replayed webhook', () => {
  it('signs a replayed event the way the API verifies Stripe', () => {
    const at = 1_795_000_000;
    const secret = 'whsec_spec0ops0data0au';
    const body = '{"id":"evt_1","type":"payment_intent.amount_capturable_updated"}';
    const answer = run(
      `import { signatureFor } from './scripts/ops-data/stripe.mjs';
       console.log(signatureFor(process.env.SECRET, process.env.BODY, ${at}));`,
      { SECRET: secret, BODY: body },
    );
    const header = answer.out.trim();
    const verifier = new StripeWebhookSignature(
      fixedSigningSecrets({ AU: secret }),
      new FixedClock(Temporal.Instant.fromEpochMilliseconds(at * 1000)),
    );
    expect(verifier.verify('AU', Buffer.from(body), header)).toBe('platform');
    expect(verifier.verify('AU', Buffer.from(`${body} `), header)).toBeNull();
  });

  it("reads the Market's secret in the API's formats and names no secret when it has none", () => {
    const answer = run(`
      import { webhookSecretOf } from './scripts/ops-data/stripe.mjs';
      const out = [];
      out.push(webhookSecretOf('whsec_bare0secret0value', 'AU'));
      out.push(webhookSecretOf('NZ=whsec_nz0secret0value,AU=whsec_au0secret0value', 'AU'));
      for (const value of [undefined, '', 'NZ=whsec_nz0secret0value', 'sk_test_notawebhooksecret']) {
        try { webhookSecretOf(value, 'AU'); out.push('allowed'); } catch (e) { out.push(e.message.includes('no signing secret') && !String(e.message).includes('whsec_nz') ? 'refused' : 'leaked'); }
      }
      console.log(JSON.stringify(out));
    `);
    expect(JSON.parse(answer.out.trim())).toEqual([
      'whsec_bare0secret0value',
      'whsec_au0secret0value',
      'refused',
      'refused',
      'refused',
      'refused',
    ]);
  });

  it('refuses a live or missing Stripe key before any call, without printing it', () => {
    for (const key of ['sk_live_51abcdefgh', 'rk_live_51abcdefgh', '']) {
      const answer = run(
        `import { StripeTestMode } from './scripts/ops-data/stripe.mjs';
         globalThis.fetch = () => { console.log('called Stripe'); process.exit(3); };
         new StripeTestMode(process.env.STRIPE_SECRET_KEY, 'AU');
         console.log('allowed');`,
        { STRIPE_SECRET_KEY: key },
      );
      expect(answer.status).not.toBe(0);
      expect(answer.out).not.toContain('allowed');
      expect(answer.out).not.toContain('called Stripe');
      if (key !== '') expect(answer.out).not.toContain(key);
    }
  });

  it('makes tokens only from Stripe test payment methods and refuses a live-mode answer', () => {
    const answer = run(`
      import { StripeTestMode } from './scripts/ops-data/stripe.mjs';
      const stripe = new StripeTestMode('sk_test_51abcdefgh', 'AU');
      const out = [];
      globalThis.fetch = async (url, init) => ({
        ok: true, status: 200,
        json: async () => ({ object: 'confirmation_token', id: 'ctoken_1', livemode: process.env.LIVE === '1' }),
      });
      try { await stripe.confirmationToken('4242424242424242'); out.push('allowed'); } catch { out.push('refused'); }
      out.push(await stripe.confirmationToken('pm_card_visa'));
      console.log(JSON.stringify(out));
    `);
    expect(JSON.parse(answer.out.trim())).toEqual(['refused', 'ctoken_1']);
    const live = run(
      `import { StripeTestMode } from './scripts/ops-data/stripe.mjs';
       globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ object: 'confirmation_token', id: 'ctoken_1', livemode: true }) });
       await new StripeTestMode('sk_test_51abcdefgh', 'AU').confirmationToken('pm_card_visa');
       console.log('allowed');`,
    );
    expect(live.status).not.toBe(0);
    expect(live.out).toContain('not a test-mode one');
  });

  it("replays only the events of the loader's own PaymentIntent, platform events only", () => {
    const answer = run(`
      import { StripeTestMode } from './scripts/ops-data/stripe.mjs';
      const stripe = new StripeTestMode('sk_test_51abcdefgh', 'AU');
      const events = [
        { id: 'evt_a', created: 2, livemode: false, type: 'payment_intent.amount_capturable_updated', data: { object: { id: 'pi_mine' } } },
        { id: 'evt_b', created: 1, livemode: false, type: 'payment_intent.amount_capturable_updated', data: { object: { id: 'pi_other' } } },
        { id: 'evt_c', created: 3, livemode: false, account: 'acct_1', type: 'payment_intent.amount_capturable_updated', data: { object: { id: 'pi_mine' } } },
      ];
      globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => ({ data: String(url).includes('amount_capturable_updated') ? events : [] }) });
      const found = await stripe.eventsOf('pi_mine', 0, { seconds: 0 });
      const out = [found.map((e) => e.id)];
      try { await stripe.eventsOf('pi_mine', NaN, { seconds: 0 }); out.push('allowed'); } catch { out.push('refused'); }
      console.log(JSON.stringify(out));
    `);
    expect(JSON.parse(answer.out.trim())).toEqual([['evt_a'], 'refused']);
  });

  it('follows every page of events, and replays nothing for a PaymentIntent of another order', () => {
    const answer = run(`
      import { StripeTestMode } from './scripts/ops-data/stripe.mjs';
      const stripe = new StripeTestMode('sk_test_51abcdefgh', 'AU');
      const urls = [];
      globalThis.fetch = async (url) => {
        urls.push(String(url));
        const u = new URL(url);
        if (u.pathname.startsWith('/v1/payment_intents/')) {
          return { ok: true, status: 200, json: async () => ({ id: 'pi_mine', livemode: false, metadata: { order_id: 'o-1', market_id: 'AU', payment_flow: 'card-intent' } }) };
        }
        const second = u.searchParams.get('starting_after') === 'evt_x';
        const page = second
          ? { has_more: false, data: [{ id: 'evt_mine', created: 1, livemode: false, data: { object: { id: 'pi_mine' } } }] }
          : { has_more: true, data: [{ id: 'evt_x', created: 2, livemode: false, data: { object: { id: 'pi_other' } } }] };
        return { ok: true, status: 200, json: async () => (u.searchParams.get('type') === 'payment_intent.amount_capturable_updated' ? page : { has_more: false, data: [] }) };
      };
      const out = [];
      out.push((await stripe.eventsOf('pi_mine', 0, { seconds: 0 })).map((e) => e.id));
      await stripe.assertOwnPaymentIntent('pi_mine', 'o-1');
      out.push('own');
      for (const [order, market] of [['o-2', 'AU'], ['o-1', 'NZ']]) {
        try { await new StripeTestMode('sk_test_51abcdefgh', market).assertOwnPaymentIntent('pi_mine', order); out.push('allowed'); } catch { out.push('refused'); }
      }
      console.log(JSON.stringify(out));
    `);
    expect(JSON.parse(answer.out.trim())).toEqual([['evt_mine'], 'own', 'refused', 'refused']);
  });
});

describe('the ops-data order fulfilment (manual order acceptance)', () => {
  it('accepts the seller order before marking it ready, so a Manual Market does not stop the run', () => {
    const answer = run(`
      import { fulfil } from './scripts/ops-data/packs/orders.mjs';
      const calls = [];
      const store = { ok: async (method, path) => { calls.push(method + ' ' + path); return {}; } };
      const state = { orders: { o1: { orderId: 'ord', stage: 'paid' } } };
      const ctx = {
        admin: { ok: async () => ({ sellerOrders: [{ sellerOrderId: 'so1', sellerId: 's1', readyAt: null, lines: [] }] }) },
        sessions: new Map([['shop', store]]),
        sellerKeyOf: () => 'shop',
        state,
        save: () => {},
      };
      await fulfil(ctx, { key: 'o1', outcome: 'ready' }, {}, 'order o1');
      console.log(calls.join(' | '), state.orders.o1.stage);
    `);
    expect(answer.out.trim()).toBe(
      'POST /ordering/seller/orders/so1/accept | POST /ordering/seller/orders/so1/ready ready',
    );
  });
});

describe('the ops-data AU buyers and orders', () => {
  it('uses fictional buyers, sells only what approved stores list, meets each minimum and stays within stock', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      const problems = [];
      const buyers = new Map();
      for (const b of SCENARIO.buyers) {
        if (buyers.has(b.key)) problems.push('buyer repeated ' + b.key);
        buyers.set(b.key, b);
        if (!/^[a-z.]+@buyers\\.example$/.test(b.email)) problems.push('email ' + b.email);
        if (!/^0755502\\d{3}$/.test(b.phone)) problems.push('phone ' + b.key);
        for (const a of b.addresses) {
          const n = Number(a.postcode);
          if (!(n >= 4000 && n <= 4199)) problems.push('outside Greater Brisbane ' + b.key);
        }
      }
      if (new Set(SCENARIO.buyers.map((b) => b.email)).size !== SCENARIO.buyers.length) problems.push('email repeated');
      if (new Set(SCENARIO.buyers.map((b) => b.phone)).size !== SCENARIO.buyers.length) problems.push('phone repeated');
      const approved = new Map(SCENARIO.sellers.filter((s) => s.state === 'approved').map((s) => [s.key, s]));
      const used = new Map();
      const list = (v) => (Array.isArray(v) ? v : [v]);
      const check = (where, lines, counts, minimums = true) => {
        const subtotal = new Map();
        for (const [store, product, quantity, variant = 0] of lines) {
          if (!approved.has(store)) { problems.push(where + ': store not approved ' + store); continue; }
          const offer = (SCENARIO.offers[store] ?? []).find((o) => o.product === product);
          if (!offer) { problems.push(where + ': ' + store + ' does not sell ' + product); continue; }
          const price = list(offer.price)[variant];
          if (price === undefined) { problems.push(where + ': no variant ' + variant + ' of ' + product); continue; }
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) problems.push(where + ': quantity ' + product);
          subtotal.set(store, (subtotal.get(store) ?? 0) + price * quantity);
          if (counts) used.set(store + ':' + product + ':' + variant, (used.get(store + ':' + product + ':' + variant) ?? 0) + quantity);
        }
        for (const [store, amount] of subtotal) {
          if (!minimums) continue;
          const minimum = approved.get(store)?.minimum ?? 0;
          if (amount < minimum) problems.push(where + ': below the minimum of ' + store);
        }
      };
      const outcomes = { paid: 'card', ready: 'card', collected: 'card', refunded: 'card', cancelled: 'card', declined: 'declined', 'requires-action': '3ds' };
      const keys = new Set();
      for (const o of SCENARIO.orders) {
        if (keys.has(o.key)) problems.push('order repeated ' + o.key);
        keys.add(o.key);
        const b = buyers.get(o.buyer);
        if (!b) { problems.push(o.key + ': unknown buyer'); continue; }
        if (!(o.outcome in outcomes)) problems.push(o.key + ': outcome ' + o.outcome);
        const card = SCENARIO.cards[o.card];
        if (!/^pm_card_[a-zA-Z]+$/.test(card ?? '')) problems.push(o.key + ': card ' + o.card);
        const wanted = outcomes[o.outcome];
        if (wanted === 'card' ? ['declined', '3ds'].includes(o.card) : o.card !== wanted) problems.push(o.key + ': card does not fit the outcome');
        if ((o.address ?? 0) >= b.addresses.length) problems.push(o.key + ': unknown address');
        for (const store of Object.keys(o.notes ?? {})) if (!o.lines.some(([s]) => s === store)) problems.push(o.key + ': note to a store not in the order');
        // A declined card or a 3D Secure wait holds no stock for long; every other order commits it.
        check(o.key, o.lines, !['declined', 'requires-action'].includes(o.outcome));
      }
      for (const [key, quantity] of used) {
        const [store, product, variant] = key.split(':');
        const offer = SCENARIO.offers[store].find((o) => o.product === product);
        if (quantity > list(offer.stock)[Number(variant)]) problems.push('more sold than in stock ' + key);
      }
      for (const outcome of Object.keys(outcomes)) if (!SCENARIO.orders.some((o) => o.outcome === outcome)) problems.push('no order ' + outcome);
      for (const c of SCENARIO.openCarts) {
        if (!buyers.has(c.buyer)) problems.push('open cart of unknown buyer ' + c.buyer);
        // An open cart may sit below a store's minimum: the cart page shows how much to add.
        check('cart ' + c.buyer, c.lines, false, false);
      }
      if (new Set(SCENARIO.openCarts.map((c) => c.buyer)).size !== SCENARIO.openCarts.length) problems.push('two open carts for one buyer');
      console.log(problems.length === 0 ? 'ok' : problems.join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });
});

// scripts/ops-data/lock.mjs and ops.mjs (phase 3): the lock that keeps a reset, a fast restore and
// a loader run from overlapping, and the check that a backup belongs to this code.
describe('the ops-data lock and backup checks', () => {
  const dir = () => mkdtempSync(path.join(tmpdir(), 'ops-lock-'));
  const lock = (code: string) =>
    run(`import * as lock from './scripts/ops-data/lock.mjs'; ${code}`);

  it('refuses a second reset, and a loader run outside the reset, while a reset is fresh', () => {
    const d = dir();
    const answer = lock(`
      const d = ${JSON.stringify(d)};
      lock.beginReset(d, 'reset');
      const tries = [];
      for (const attempt of [
        () => lock.beginReset(d, 'fast restore'),
        () => lock.acquireRun(d, 'the loader'),
      ]) { try { attempt(); tries.push('allowed'); } catch (e) { tries.push('refused'); } }
      // The loader the reset starts itself takes no lock and is allowed.
      lock.acquireRun(d, 'the loader', { withinReset: true });
      lock.endReset(d);
      lock.acquireRun(d, 'the loader')();
      console.log(tries.join(','), lock.readLock(d) === null ? 'free' : 'held');
    `);
    expect(answer.out.trim()).toBe('refused,refused free');
  });

  it('refuses a reset while a live loader runs, and ignores a dead or stale lock', () => {
    const d = dir();
    const answer = lock(`
      import { spawnSync } from 'node:child_process';
      import { writeFileSync } from 'node:fs';
      const d = ${JSON.stringify(d)};
      const file = d + '/lock.json';
      // a live process (this one's parent) holds a run lock
      writeFileSync(file, JSON.stringify({ kind: 'run', command: 'the loader', pid: process.ppid, at: new Date().toISOString() }));
      let live; try { lock.beginReset(d, 'reset'); live = 'allowed'; } catch { live = 'refused'; }
      // a pid that does not exist
      writeFileSync(file, JSON.stringify({ kind: 'run', command: 'the loader', pid: 2 ** 22 + 12345, at: new Date().toISOString() }));
      let dead; try { lock.beginReset(d, 'reset'); dead = 'allowed'; } catch { dead = 'refused'; }
      // a reset older than its time to live
      writeFileSync(file, JSON.stringify({ kind: 'reset', command: 'reset', at: new Date(Date.now() - lock.RESET_TTL_MS - 1000).toISOString() }));
      let stale; try { lock.beginReset(d, 'reset'); stale = 'allowed'; } catch { stale = 'refused'; }
      lock.unlock(d);
      console.log(live, dead, stale, lock.readLock(d) === null ? 'cleared' : 'held');
    `);
    expect(answer.out.trim()).toBe('refused allowed allowed cleared');
  });

  it('accepts a backup only when its migrations are the code’s', () => {
    const answer = run(`
      import { migrationNames, migrationMismatch } from './scripts/ops-data/ops.mjs';
      const now = migrationNames();
      console.log(now.length > 100, migrationMismatch(now, now) === null,
        migrationMismatch(now.slice(1), now) !== null, migrationMismatch([...now, 'zz_gone'], now) !== null);
    `);
    expect(answer.out.trim()).toBe('true true true true');
  });
});

describe('the ops-data ci profile', () => {
  // The small scenario a pull request's CI run builds (scenarios/AU/ci.mjs). The packs call the
  // API, so a profile that points at something it dropped would fail only in that CI run.
  it('keeps every reference of the AU scenario whole, and runs no Stripe pack', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import { ciProfile, CI_PACKS } from './scripts/ops-data/scenarios/AU/ci.mjs';
      const ci = ciProfile(SCENARIO);
      const productKeys = new Set(ci.products.map((p) => p.key));
      const sellerKeys = new Set(ci.sellers.map((s) => s.key));
      const wholeOffers = Object.entries(ci.offers).every(([seller, list]) =>
        sellerKeys.has(seller) && list.length > 0 && list.every((o) => productKeys.has(o.product)));
      const heldOk = ci.offers[ci.held.seller].some((o) => o.product === ci.held.product);
      const states = new Set(ci.sellers.map((s) => s.state));
      console.log(wholeOffers, heldOk, ci.products.length < SCENARIO.products.length,
        ['approved', 'in-review', 'rejected', 'suspended', 'draft'].every((s) => states.has(s)),
        ci.sellers.some((s) => s.certificate !== null), CI_PACKS.join(','));
    `);
    expect(answer.out.trim()).toBe('true true true true true admin,catalog,sellers,products');
  });

  it('refuses a pack it does not run, before it touches anything', () => {
    // No database, API or Stripe key is needed: the profile check comes before any request.
    const result = spawnSync(
      process.execPath,
      ['scripts/ops-data/index.mjs', '--profile', 'ci', '--only', 'orders'],
      {
        cwd: REPO_ROOT,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: 'test',
          MIGRATION_DATABASE_URL: 'postgresql://x:x@localhost:5432/none',
        },
        encoding: 'utf8',
      },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('the ci profile does not run: orders');
  });
});

describe('the ops-data refresh batch', () => {
  const dir = () => mkdtempSync(path.join(tmpdir(), 'ops-lock-'));
  const lock = (code: string) =>
    run(`import * as lock from './scripts/ops-data/lock.mjs'; ${code}`);
  /** Runs a snippet with the AU scenario and an offer index that lists every scenario offer. */
  const refresh = (body: string) =>
    run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import * as r from './scripts/ops-data/packs/refresh.mjs';
      const index = new Map();
      for (const seller of SCENARIO.sellers) {
        const offers = SCENARIO.offers[seller.key];
        if (!offers) continue;
        index.set(seller.key, new Map(offers.map((o) => [o.product, { offerId: 'x', variantIds: ['v'] }])));
      }
      const asList = (v) => (Array.isArray(v) ? v : [v]);
      ${body}
    `);

  it('plans the same keyed orders for a day, and new keys for the next day', () => {
    const answer = refresh(`
      const day = Date.UTC(2026, 10, 23, 5);
      const a = r.planBatch({ scenario: SCENARIO, index, now: day, count: 6 });
      const b = r.planBatch({ scenario: SCENARIO, index, now: day + 3600_000, count: 6 });
      const c = r.planBatch({ scenario: SCENARIO, index, now: day + 86_400_000, count: 6 });
      const keys = new Set([...a, ...c].map((e) => e.key));
      const known = new Set([...SCENARIO.orders.map((o) => o.key)]);
      console.log(a.length, JSON.stringify(a) === JSON.stringify(b), a[0].key,
        keys.size === 12, [...keys].some((k) => known.has(k)));
    `);
    expect(answer.out.trim()).toBe('6 true r20261123-1 true false');
  });

  it('meets every store minimum within the shelf, and never sells the held-price product', () => {
    const answer = refresh(`
      const problems = [];
      for (let d = 0; d < 60; d += 1) {
        const plan = r.planBatch({ scenario: SCENARIO, index, now: Date.UTC(2026, 10, 1 + d), count: 6 });
        if (plan.length !== 6) problems.push('day ' + d + ' planned ' + plan.length);
        for (const e of plan) {
          if (!SCENARIO.buyers.some((b) => b.key === e.buyer)) problems.push('unknown buyer ' + e.buyer);
          if (!SCENARIO.cards[e.card]) problems.push('unknown card ' + e.card);
          const store = e.lines[0][0];
          if (e.lines.some((l) => l[0] !== store)) problems.push(e.key + ': several stores');
          const seller = SCENARIO.sellers.find((s) => s.key === store);
          let total = 0;
          for (const [, product, quantity] of e.lines) {
            const offer = SCENARIO.offers[store].find((o) => o.product === product);
            if (!offer) problems.push(e.key + ': ' + product + ' is not on the shelf');
            if (product === SCENARIO.held.product) problems.push(e.key + ': held product');
            if (quantity > asList(offer.stock)[0]) problems.push(e.key + ': more than the shelf');
            total += asList(offer.price)[0] * quantity;
          }
          if (total < (seller.minimum ?? 0)) problems.push(e.key + ': under the minimum ' + total);
        }
      }
      console.log(problems.length === 0 ? 'ok' : problems.slice(0, 5).join('; '));
    `);
    expect(answer.out.trim()).toBe('ok');
  });

  it('cycles the outcomes through paid, ready, collected and one cancellation', () => {
    const answer = refresh(`
      const plan = r.planBatch({ scenario: SCENARIO, index, now: Date.UTC(2026, 10, 23), count: 6 });
      console.log(plan.map((e) => e.outcome).join(','), r.dayKey(Date.UTC(2026, 10, 3)));
    `);
    expect(answer.out.trim()).toBe('paid,ready,paid,collected,ready,cancelled 20261103');
  });

  it('fills a shelf below half its level and renews a special price that ended or ends soon', () => {
    const answer = refresh(`
      const now = Date.UTC(2026, 10, 23);
      const iso = (days) => new Date(now + days * 86_400_000).toISOString();
      console.log(
        r.needsStock(4, 10), r.needsStock(5, 10), r.needsStock(0, 1), r.needsStock(1, 1),
        r.needsSpecial(null, now),
        r.needsSpecial({ state: 'ended', endsAt: iso(-1) }, now),
        r.needsSpecial({ state: 'running', endsAt: iso(2) }, now),
        r.needsSpecial({ state: 'running', endsAt: iso(10) }, now),
      );
    `);
    expect(answer.out.trim()).toBe('true false true false true true true false');
  });

  it('is refused during a reset, and holds a lock that keeps a reset out while it runs', () => {
    const d = dir();
    const answer = lock(`
      import { writeFileSync } from 'node:fs';
      const d = ${JSON.stringify(d)};
      lock.beginReset(d, 'reset');
      let during; try { lock.acquireRun(d, 'refresh'); during = 'allowed'; } catch { during = 'refused'; }
      lock.endReset(d);
      // a refresh of another process (this one's parent) is running
      writeFileSync(d + '/lock.json', JSON.stringify({ kind: 'run', command: 'refresh', pid: process.ppid, at: new Date().toISOString() }));
      let reset; try { lock.beginReset(d, 'reset'); reset = 'allowed'; } catch (e) { reset = e.message.includes('refresh is running') ? 'refused' : 'wrong'; }
      lock.unlock(d);
      console.log(during, reset, lock.readLock(d) === null ? 'free' : 'held');
    `);
    expect(answer.out.trim()).toBe('refused refused free');
  });
});

describe('the ops-data TOTP codes (BUG-035)', () => {
  it('sends a new code after the wait of a throttled step-up, never the old one', () => {
    const answer = run(`
      import { createServer } from 'node:http';
      const codes = [];
      const server = createServer(async (request, response) => {
        let text = '';
        for await (const part of request) text += part;
        codes.push(JSON.parse(text).code);
        // 31 s on the loader's clock pass while it waits one.
        const now = Date.now;
        if (codes.length === 1) Date.now = () => now() + 31000;
        response.writeHead(codes.length === 1 ? 429 : 200, { 'retry-after': '0' });
        response.end('{}');
      });
      await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
      process.env.OPS_API_URL = 'http://127.0.0.1:' + server.address().port;
      const { Session, stepUp } = await import('./scripts/ops-data/lib.mjs');
      await stepUp(new Session('admin'), 'JBSWY3DPEHPK3PXP', 'settings.reviews.change');
      console.log(codes.length, codes[0] !== codes[1]);
      server.close();`);
    expect(answer.out.trim()).toBe('2 true');
  });

  it('never sends one code twice: the second request for a step waits for the next step', () => {
    const { status, out } = run(`
      import { freshCode } from './scripts/ops-data/lib.mjs';
      let now = 1_700_000_010_000;
      Date.now = () => now;
      globalThis.setTimeout = (fn, ms) => { now += ms; fn(); };
      const secret = 'JBSWY3DPEHPK3PXP';
      const first = await freshCode(secret);
      const startedAt = now;
      const second = await freshCode(secret);
      console.log(JSON.stringify({ waited: now - startedAt, differs: first !== second }));
    `);
    expect(status).toBe(0);
    const result = JSON.parse(out.trim().split('\n').pop()!) as {
      waited: number;
      differs: boolean;
    };
    expect(result.waited).toBeGreaterThan(0);
    expect(result.differs).toBe(true);
  });
});

describe('the ops-data review queue lookup', () => {
  // Offers waiting ahead of the wanted one fill whole pages; the lookup must follow the cursor.
  const lookup = (wanted: string) =>
    run(
      `import { findInReviewQueue } from './scripts/ops-data/lib.mjs';
       const pages = [];
       for (let page = 0; page < 3; page += 1) {
         pages.push({
           items: Array.from({ length: 50 }, (_, i) => ({ offerId: 'o-' + page + '-' + i, version: 1 })),
           nextAfterId: page < 2 ? 'cursor-' + (page + 1) : null,
         });
       }
       const seen = [];
       const admin = {
         ok: async (_method, path) => {
           seen.push(path);
           const match = /afterId=cursor-(\\d)/.exec(path);
           return pages[match ? Number(match[1]) : 0];
         },
       };
       const row = await findInReviewQueue(admin, ${JSON.stringify(wanted)});
       console.log(JSON.stringify({ row, calls: seen.length }));`,
    );

  it('finds an Offer beyond the first 50 rows of the queue', () => {
    const result = lookup('o-2-7');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.out)).toEqual({ row: { offerId: 'o-2-7', version: 1 }, calls: 3 });
  });

  it('answers null for an Offer that is not waiting', () => {
    const result = lookup('missing');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.out)).toEqual({ row: null, calls: 3 });
  });
});

describe('the Seller terms of the loaders (VER-11)', () => {
  const loader = (body: string) => {
    const result = run(
      `import { submitSellerFile } from './scripts/ops-data/lib.mjs';
       import { ensureSellerTerms, SAMPLE_SELLER_TERMS } from './scripts/ops-data/packs/seller-terms.mjs';
       ${body}`,
    );
    expect(result.status).toBe(0);
    return JSON.parse(result.out.trim().split('\n').pop()!) as unknown;
  };

  it('submits with the versions on show', () => {
    expect(
      loader(`const sent = [];
        await submitSellerFile({
          ok: async () => ({ sellerTerms: { versionNo: 7 }, licenceStatement: { versionNo: 2 }, detailsStatement: { versionNo: 3 } }),
          post: async (path, body) => (sent.push([path, body]), { status: 200 }),
        }, 'a');
        console.log(JSON.stringify(sent));`),
    ).toEqual([
      ['/sellers/my-file/submit', { sellerTerms: 7, licenceStatement: 2, detailsStatement: 3 }],
    ]);
  });

  it('leaves published terms alone, and its own text says it is a sample without a gap to fill', () => {
    expect(
      loader(`const calls = [];
        const admin = { ok: async (method, path) => (calls.push(method + ' ' + path), { published: { versionNo: 1 } }) };
        await ensureSellerTerms({ admin, reviewer: null, log: () => {} });
        const words = JSON.stringify(SAMPLE_SELLER_TERMS);
        console.log(JSON.stringify({ calls, sample: words.includes('not the real Seller terms'), gap: words.includes('{{') }));`),
    ).toEqual({
      calls: ['GET /storefront/admin/pages/seller-terms'],
      sample: true,
      gap: false,
    });
  });
});

describe('the ops-data offers pack after the submit (BUG-021)', () => {
  // A Trusted seller's sealed Offer is published at once and never reaches the review queue; the
  // loader must read the submit's answer and approve only the Offers that wait.
  const offers = (answers: boolean[] | string) =>
    run(
      `import { ensureOffers } from './scripts/ops-data/packs/products.mjs';
       const answers = ${JSON.stringify(answers)};
       const products = (typeof answers === 'string' ? [answers] : answers).map((_, i) => ({ key: 'p' + i, category: 'rice', short: 'Rice ' + i }));
       const scenario = {
         locale: 'en-AU',
         catalog: { categories: [{ slug: 'pantry', parent: null }, { slug: 'rice', parent: 'pantry' }] },
         products,
         offers: { sunnybank: products.map((p) => ({ product: p.key })) },
       };
       const state = { products: Object.fromEntries(products.map((p, i) => [p.key, { productId: 'prod-' + i }])) };
       const calls = [];
       let made = 0;
       const session = {
         ok: async (method, path) => {
           calls.push(method + ' ' + path);
           if (path.startsWith('/catalog/seller/offers?')) return { items: [] };
           if (method === 'POST' && path === '/catalog/seller/offers') return { offerId: 'offer-' + made++ };
           const submit = /offers\\/offer-(\\d+)\\/submit$/.exec(path);
           if (submit) return typeof answers === 'string' ? JSON.parse(answers) : { published: answers[Number(submit[1])] };
           return {};
         },
       };
       const queue = new Set();
       const admin = {
         ok: async (method, path) => {
           calls.push(method + ' ' + path);
           return { items: [...queue].map((offerId) => ({ offerId, version: 3 })), nextAfterId: null };
         },
         request: async (method, path) => {
           calls.push(method + ' ' + path);
           return { status: 200, body: {} };
         },
       };
       // Every Offer the fake API queued waits in the admin's review queue.
       const realOk = session.ok;
       session.ok = async (method, path, body) => {
         const answer = await realOk(method, path, body);
         const submit = /offers\\/(offer-\\d+)\\/submit$/.exec(path);
         if (submit && answer.published === false) queue.add(submit[1]);
         return answer;
       };
       try {
         const listed = await ensureOffers(admin, null, scenario, { key: 'sunnybank' }, session, state, () => {});
         console.log(JSON.stringify({
           listed: listed.map((o) => o.sku),
           approved: calls.filter((c) => c.endsWith('/approve')),
           queueReads: calls.filter((c) => c.includes('/review-queue')).length,
         }));
       } catch (error) {
         console.log(JSON.stringify({ error: error.message }));
       }`,
    );

  it('approves the Offers that wait and leaves an Offer published at once alone', () => {
    const result = offers([false, true, false]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.out.trim().split('\n').pop()!)).toEqual({
      listed: ['SUN-001', 'SUN-002', 'SUN-003'],
      approved: [
        'POST /catalog/admin/offers/offer-0/approve',
        'POST /catalog/admin/offers/offer-2/approve',
      ],
      queueReads: 2,
    });
  });

  it('stops on a submit answer it does not know instead of guessing', () => {
    const result = offers('{"status":"queued"}');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.out.trim().split('\n').pop()!)).toEqual({
      error: 'submit offer SUN-001: unexpected answer {"status":"queued"}',
    });
  });
});

describe('the ops-data AU business details', () => {
  it('names only Business details codes, each a value the settings page accepts', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      console.log(JSON.stringify(SCENARIO.business));`);
    expect(answer.status).toBe(0);
    const business = JSON.parse(answer.out.trim()) as Record<string, string>;
    expect(Object.keys(business).sort()).toEqual([...BUSINESS_CODES].sort());
    for (const [code, value] of Object.entries(business)) {
      const max = BUSINESS_TEXT_MAX[code];
      if (max !== undefined) expect([code, isPlainBusinessText(value, max)]).toEqual([code, true]);
    }
    expect(isValidAbn(business[COMPANY_ABN_CODE]!)).toBe(true);
    expect(business['business-address-postcode']).toMatch(
      /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/,
    );
    expect(isKnownCountry(business['business-address-country']!)).toBe(true);
  });
});

describe('the ops-data base profile (version 1, raw)', () => {
  it('is the pilot set-up with no seller, product, offer or sample legal text', () => {
    const answer = run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import { pilotProfile } from './scripts/ops-data/scenarios/AU/pilot.mjs';
      import { baseProfile, BASE_PACKS } from './scripts/ops-data/scenarios/AU/base.mjs';
      const options = { adminEmail: 'launch-admin@mondapac.example' };
      const base = baseProfile(SCENARIO, options);
      const pilot = pilotProfile(SCENARIO, options);
      const same = ['business', 'catalog', 'activities', 'reviewsOff', 'admin', 'reviewer'].filter(
        (key) => JSON.stringify(base[key]) !== JSON.stringify(pilot[key]),
      );
      const { sellers, products, offers, content } = base;
      console.log(JSON.stringify({ sellers, products, offers, content, same, packs: BASE_PACKS }));`);
    const base = JSON.parse(answer.out) as {
      sellers: unknown[];
      products: unknown[];
      offers: Record<string, unknown>;
      content: { slider: { slides: { link?: string }[] }; pages: unknown[] };
      same: string[];
      packs: string[];
    };
    expect(base.sellers).toEqual([]);
    expect(base.products).toEqual([]);
    expect(base.offers).toEqual({});
    expect(base.same).toEqual([]);
    // The sellers pack is the one that publishes the sample Seller terms.
    expect(base.packs).not.toContain('sellers');
    expect(base.packs.at(-1)).toBe('handover');
    // A department with no product is hidden, so a slide that links to one cannot be published.
    expect(base.content.slider.slides.filter((slide) => slide.link !== undefined)).toEqual([]);
  });
});

describe('the ops-data trial profile (ten sample sellers)', () => {
  interface Trial {
    sellers: {
      key: string;
      email: string;
      abn: string;
      certificate: null;
      activity: string;
      address: { postcode: string; line1: string };
    }[];
    products: {
      key: string;
      name: string;
      dangerousGoods: string;
      category: string;
      origin: string;
      photo: string | null;
      attributes: Record<string, string>;
    }[];
    categoryPhotos: Record<string, string>;
    offers: Record<string, { product: string; price: number; stock: number }[]>;
    activities: { code: string; departments: string[] | null }[];
    catalog: { categories: { slug: string; parent: string | null }[] };
  }
  const trial = JSON.parse(
    run(`
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import { trialProfile } from './scripts/ops-data/scenarios/AU/trial.mjs';
      const trial = trialProfile(SCENARIO, { adminEmail: 'launch-admin@mondapac.example' });
      console.log(JSON.stringify(trial, (key, value) => (value instanceof Set ? [...value] : value)));`)
      .out,
  ) as Trial;
  const parentOf = new Map(trial.catalog.categories.map((row) => [row.slug, row.parent]));
  const departmentOf = (slug: string): string => {
    const parent = parentOf.get(slug);
    return parent === null || parent === undefined ? slug : departmentOf(parent);
  };

  it('goes on only as the profile the set-up began with', () => {
    const go = (state: object, profile: string) =>
      run(`import { assertSameProfile } from './scripts/ops-data/state.mjs';
        try { assertSameProfile(${JSON.stringify(state)}, ${profile}); console.log('goes on'); }
        catch (error) { console.log(error.message); }`).out;
    expect(go({}, "'trial'")).toContain('goes on');
    expect(go({ dataVersion: 1, profile: 'trial' }, "'trial'")).toContain('goes on');
    expect(go({ dataVersion: 1, profile: 'full' }, 'undefined')).toContain('goes on');
    expect(go({ dataVersion: 1 }, 'undefined')).toContain('goes on');
    expect(go({ dataVersion: 1, profile: 'base' }, "'trial'")).toContain('begun with the base');
    expect(go({ dataVersion: 1 }, "'trial'")).toContain('a profile it does not name');
    expect(go({ dataVersion: 1, profile: 'pilot' }, 'undefined')).toContain('not with full');
  });

  it('has invented streets, and names the goods a courier must know about', () => {
    for (const { address } of trial.sellers) expect(address.line1).toMatch(/^\d+ Sample Street$/);
    const danger = trial.products.filter((product) => product.dangerousGoods !== 'none');
    expect(
      danger.map((product) => `${product.name.split(',')[0]}: ${product.dangerousGoods}`).sort(),
    ).toEqual([
      'Fresh Natural spray deodorant: aerosol',
      'Go Fresh apple spray deodorant: aerosol',
      'Hand sanitiser with chamomile: flammable',
      'Hand sanitiser: flammable',
      'Original spray deodorant: aerosol',
      'Pearl and Beauty spray deodorant: aerosol',
      'Protect and Care spray deodorant: aerosol',
    ]);
  });

  it('has ten sellers in ten postcodes, 266 products and 1004 offers', () => {
    expect(trial.sellers).toHaveLength(10);
    for (const field of ['key', 'email', 'abn'] as const)
      expect(new Set(trial.sellers.map((seller) => seller[field])).size).toBe(10);
    expect(new Set(trial.sellers.map((seller) => seller.address.postcode)).size).toBe(10);
    expect(new Set(trial.products.map((product) => product.key)).size).toBe(trial.products.length);
    expect(trial.products).toHaveLength(266);
    const offers = Object.values(trial.offers).flat();
    expect(offers).toHaveLength(1004);
    expect(new Set(offers.map((offer) => offer.product)).size).toBe(trial.products.length);
    expect(offers.every((offer) => Number.isInteger(offer.price) && offer.price > 0)).toBe(true);
  });

  it('gives a picture to every category with a pictured product, one of its own', () => {
    const wrong: string[] = [];
    const isUnder = (slug: string, top: string): boolean =>
      slug === top || (parentOf.get(slug) ? isUnder(parentOf.get(slug)!, top) : false);
    const pictured = trial.products.filter((product) => product.photo !== null);
    for (const [category, photo] of Object.entries(trial.categoryPhotos)) {
      const owner = pictured.find((product) => product.photo === photo);
      if (!owner || !isUnder(owner.category, category)) wrong.push(category);
    }
    expect(wrong).toEqual([]);
    expect(pictured.filter((product) => !(product.category in trial.categoryPhotos))).toEqual([]);
  });

  it('fills the values the feature set of meat and of seafood requires', () => {
    const REQUIRED: Record<string, string[]> = {
      meat: ['species'],
      seafood: ['seafood-species', 'wild-or-farmed'],
    };
    const missing = trial.products.flatMap((product) =>
      (REQUIRED[departmentOf(product.category)] ?? [])
        .filter((code) => product.attributes[code] === undefined)
        .map((code) => `${product.key}: ${code}`),
    );
    expect(missing).toEqual([]);
  });

  it('puts every product on the third level or deeper, where the API accepts products', () => {
    const levelOf = (slug: string): number => {
      const parent = parentOf.get(slug);
      return parent === null || parent === undefined ? 1 : levelOf(parent) + 1;
    };
    const high = trial.products.filter((product) => levelOf(product.category) < 3);
    expect(high.map((product) => `${product.key}: ${product.category}`)).toEqual([]);
  });

  it('puts every product in a known category and every offer in a department of its seller', () => {
    const categoryOf = new Map(trial.products.map((item) => [item.key, item.category]));
    const unknown = trial.products.filter((product) => !parentOf.has(product.category));
    expect(unknown.map((product) => product.key)).toEqual([]);
    const wrong = trial.sellers.flatMap((seller) => {
      const reach = trial.activities.find((row) => row.code === seller.activity)!.departments!;
      return trial.offers[seller.key]!.filter(
        (offer) => !reach.includes(departmentOf(categoryOf.get(offer.product)!)),
      ).map((offer) => `${seller.key}: ${offer.product}`);
    });
    expect(wrong).toEqual([]);
  });

  it('uses each picture once, certifies nobody and writes no claim term', () => {
    const photos = trial.products.map((product) => product.photo).filter((photo) => photo !== null);
    expect(new Set(photos).size).toBe(photos.length);
    expect(trial.sellers.every((seller) => seller.certificate === null)).toBe(true);
    const { types } = JSON.parse(
      readFileSync(path.join(REPO_ROOT, 'config/certification-seed/AU.json'), 'utf8'),
    ) as { types: { locales: Record<string, { claimTerms: string[] }> }[] };
    const terms = types.flatMap((type) =>
      Object.values(type.locales).flatMap((locale) => locale.claimTerms),
    );
    const text = JSON.stringify([trial.products, trial.sellers]).toLowerCase();
    expect(terms.filter((term) => new RegExp(`\\b${term.toLowerCase()}\\b`).test(text))).toEqual(
      [],
    );
  });
});

describe('the ops-data pilot profile (the first launch)', () => {
  const PILOT = `
    import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
    import { pilotProfile, PILOT_PACKS } from './scripts/ops-data/scenarios/AU/pilot.mjs';
    const pilot = pilotProfile(SCENARIO, { adminEmail: 'launch-admin@mondapac.example' });
  `;
  interface SeedFile {
    categories: { slug: string; parentSlug: string | null }[];
    attributes: {
      definitions: { code: string; canBeFilter?: boolean; options?: { code: string }[] }[];
      families: { code: string }[];
    };
  }
  const seed = JSON.parse(
    readFileSync(path.join(REPO_ROOT, 'config/catalog-seed/AU.json'), 'utf8'),
  ) as SeedFile;
  interface Pilot {
    admin: { email: string };
    reviewer: { email: string };
    sellers: { displayName?: string; name?: string; activity: string }[];
    products: {
      key: string;
      category: string;
      variantAttribute: string;
      variants: [string, string][] | null;
      attributes: Record<string, string>;
    }[];
    offers: Record<
      string,
      { product: string; price: number | number[]; stock: number | number[] }[]
    >;
    activities: { code: string; departments: string[] }[];
    catalog: { links: { category: string; featureSet: string; filters: string[] }[] };
    content: { navigation: { rail: { label: string }[] } };
  }
  const load = (): Pilot => {
    const answer = run(`${PILOT}
      console.log(JSON.stringify(pilot, (key, value) => (value instanceof Set ? [...value] : value)));`);
    return JSON.parse(answer.out) as Pilot;
  };

  it('starts the left menu with the usual links of the site', () => {
    expect(load().content.navigation.rail.map((link) => link.label)).toEqual([
      'Home',
      'Offers',
      'Sellers',
      'Sell with us',
    ]);
  });

  it('has one seller, AFG hypermarket with the activity Grocery, and 50 products in its departments', () => {
    const pilot = load();
    expect(pilot.sellers).toHaveLength(1);
    expect(JSON.stringify(pilot.sellers[0])).toContain('AFG hypermarket');
    expect(pilot.sellers[0]!.activity).toBe('grocery');
    expect(pilot.products).toHaveLength(50);
    expect(new Set(pilot.products.map((product) => product.key)).size).toBe(50);

    const parentOf = new Map(seed.categories.map((row) => [row.slug, row.parentSlug]));
    const pathOf = (slug: string): string[] => {
      const parent = parentOf.get(slug);
      return parent === null || parent === undefined ? [slug] : [...pathOf(parent), slug];
    };
    const parents = new Set(seed.categories.map((row) => row.parentSlug));
    const grocery = pilot.activities.find((activity) => activity.code === 'grocery')!;
    const wrong = pilot.products.filter((product) => {
      const at = pathOf(product.category);
      return (
        !parentOf.has(product.category) ||
        parents.has(product.category) ||
        at.length < 3 ||
        !grocery.departments.includes(at[0]!)
      );
    });
    expect(wrong.map((product) => product.key)).toEqual([]);
  });

  it('sells every product, with a price and stock for each variant', () => {
    const pilot = load();
    const offers = new Map(pilot.offers['afg']!.map((offer) => [offer.product, offer]));
    expect(offers.size).toBe(50);
    for (const product of pilot.products) {
      const offer = offers.get(product.key)!;
      for (const value of [offer.price, offer.stock]) {
        const values = Array.isArray(value) ? value : [value];
        expect([product.key, values.length]).toEqual([product.key, product.variants?.length ?? 1]);
        expect(values.every((one) => Number.isInteger(one) && one > 0)).toBe(true);
      }
    }
  });

  it('uses only attributes, options and feature sets the catalogue seed creates', () => {
    const pilot = load();
    const attributes = new Map(seed.attributes.definitions.map((row) => [row.code, row]));
    const options = (code: string) => (attributes.get(code)?.options ?? []).map((row) => row.code);
    const problems: string[] = [];
    for (const product of pilot.products) {
      for (const [option] of product.variants ?? [])
        if (!options(product.variantAttribute).includes(option))
          problems.push(`${product.key}: ${product.variantAttribute}=${option}`);
      for (const [code, option] of Object.entries(product.attributes))
        if (!options(code).includes(option)) problems.push(`${product.key}: ${code}=${option}`);
    }
    const families = new Set(seed.attributes.families.map((row) => row.code));
    for (const link of pilot.catalog.links) {
      if (!families.has(link.featureSet)) problems.push(`${link.category}: ${link.featureSet}`);
      for (const filter of link.filters)
        if (attributes.get(filter)?.canBeFilter !== true)
          problems.push(`${link.category}: filter ${filter}`);
    }
    const departments = seed.categories.filter((row) => row.parentSlug === null);
    for (const { slug } of departments)
      if (!pilot.catalog.links.some((link) => link.category === slug))
        problems.push(`${slug}: no feature set`);
    expect(problems).toEqual([]);
  });

  it('carries no claim term in any text', () => {
    const types = (
      JSON.parse(
        readFileSync(path.join(REPO_ROOT, 'config/certification-seed/AU.json'), 'utf8'),
      ) as { types: { code: string; locales: Record<string, { claimTerms: string[] }> }[] }
    ).types;
    const vocabulary = prepareVocabulary(
      types.map((type) => ({
        typeCode: type.code as never,
        terms: Object.values(type.locales).flatMap((locale) => locale.claimTerms),
      })),
    );
    const texts: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') texts.push(value);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(load());
    expect(texts.length).toBeGreaterThan(300);
    const hits: string[] = [];
    for (let i = 0; i < texts.length; i += 100) {
      const batch = texts.slice(i, i + 100);
      matchClaimTerms(batch, vocabulary).forEach((matches, j) => {
        if (matches.length > 0) hits.push(batch[j]!);
      });
    }
    expect(hits).toEqual([]);
  });

  it('takes the admin address from outside only, and refuses a missing or malformed one', () => {
    expect(load().admin.email).toBe('launch-admin@mondapac.example');
    for (const value of ['undefined', "''", "'not an address'", "'a@b'", "'a@b.c & del'"]) {
      const answer = run(`
        import { pilotAdminEmail } from './scripts/ops-data/pilot-email.mjs';
        pilotAdminEmail(${value}); console.log('allowed');`);
      expect(answer.status).not.toBe(0);
      expect(answer.out).toContain('PILOT_ADMIN_EMAIL is not set');
    }
  });

  it('keeps the two markers apart: neither tool accepts the other database', () => {
    const check = (value: string, expected: string) =>
      run(`import * as guard from './scripts/ops-data/guard.mjs';
        const db = { query: async () => ({ rows: [{ setconfig: ['mondapac.env=${value}'] }] }) };
        await guard.assertDatabaseMarker(db, guard.${expected}); console.log('allowed');`);
    expect(check('pilot', 'DB_MARKER_PILOT').out).toContain('allowed');
    expect(check('ops-test', 'DB_MARKER_VALUE').out).toContain('allowed');
    expect(check('ops-test', 'DB_MARKER_PILOT').status).not.toBe(0);
    expect(check('pilot', 'DB_MARKER_VALUE').status).not.toBe(0);
  });

  it('never lets an operational test command replace the pilot database', () => {
    const answer = run(`
      import { kindOf, refusalOf } from './scripts/ops-data/ops.mjs';
      const state = (marker, tables, exists = true) => ({ exists, marker, tables });
      const kinds = [state(null, 0, false), state(null, 0), state('ops-test', 9), state('pilot', 9), state(null, 9), state('x', 9)].map(kindOf);
      const ask = (options) => ['none', 'ops', 'pilot', 'other'].map((kind) => refusalOf(kind, options));
      console.log(JSON.stringify({ kinds, plain: ask({}), forced: ask({ replaceUnmarked: true }), pilot: ask({ pilot: true }) }));
    `);
    expect(JSON.parse(answer.out)).toEqual({
      kinds: ['none', 'none', 'ops', 'pilot', 'other', 'other'],
      plain: [null, null, 4, 3],
      forced: [null, null, 4, null],
      pilot: [3, 3, null, 3],
    });
  });

  it('replaces nothing while a loader runs, and says so', () => {
    const answer = run(`
      import { mkdtempSync, writeFileSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import { join } from 'node:path';
      import { acquireRun } from './scripts/ops-data/lock.mjs';
      const d = mkdtempSync(join(tmpdir(), 'pilot-lock-'));
      writeFileSync(join(d, 'lock.json'), JSON.stringify({ kind: 'run', command: 'the loader', pid: process.ppid }));
      acquireRun(d, 'wipe of the pilot database'); console.log('replaced');
    `);
    expect(answer.status).not.toBe(0);
    expect(answer.out).toContain('the loader is running');
    expect(answer.out).not.toContain('replaced');
    // The commands take the same lock before the first copy and the first delete.
    const ops = readFileSync(path.resolve(REPO_ROOT, 'scripts/ops-data/ops.mjs'), 'utf8');
    const pilot = ops.slice(
      ops.indexOf('function pilotCommand('),
      ops.indexOf('function readBackup('),
    );
    expect(pilot.indexOf('acquireRun(')).toBeGreaterThan(-1);
    expect(pilot.indexOf('acquireRun(')).toBeLessThan(pilot.indexOf('saveBeforePilot('));
    expect(pilot.indexOf('acquireRun(')).toBeLessThan(pilot.indexOf('recreateDatabase('));
  });

  it('waits for an API that restarts, and says so when it does not come back', () => {
    const answer = run(`
      import { createServer } from 'node:http';
      import { fetchThroughRestart } from './scripts/ops-data/lib.mjs';
      const listen = (server, port) => new Promise((done) => server.listen(port, '127.0.0.1', done));
      const free = createServer(); await listen(free, 0);
      const { port } = free.address(); await new Promise((done) => free.close(done));
      const url = 'http://127.0.0.1:' + port;
      let writes = 0;
      const api = createServer((request, response) => {
        if (request.url === '/broken') { writes += 1; request.socket.destroy(); return; }
        response.end(request.method);
      });
      setTimeout(() => listen(api, port), 500);
      console.log('answer', await (await fetchThroughRestart(url, { method: 'POST' }, 20)).text());
      // The API may have handled a write whose connection broke: it is never sent twice.
      await fetchThroughRestart(url + '/broken', { method: 'POST' }, 20).catch(() => console.log('writes', writes));
      api.closeAllConnections(); await new Promise((done) => api.close(done));
      await fetchThroughRestart(url, {}, 0).catch((error) => console.log(error.message));
    `);
    expect(answer.out).toContain('waiting for it');
    expect(answer.out).toContain('answer POST');
    expect(answer.out).toContain('writes 1');
    expect(answer.out).toContain('did not come back within 0 s');
  });

  it('goes on with an admin invitation an earlier run issued, and with nothing else', () => {
    const answer = run(`
      import { invitationOutcome } from './scripts/ops-data/packs/admin.mjs';
      const said = (outcome) => ({ status: 2, out: JSON.stringify({ command: 'first-admin', outcome }) });
      console.log([
        invitationOutcome({ status: 0, out: '' }),
        invitationOutcome(said('invitation.already-pending')),
        invitationOutcome(said('first-admin.exists')),
        invitationOutcome(said('email.invalid')).split(':')[0],
      ].join(' '));
    `);
    expect(answer.out).toContain('issued pending exists declined');
  });

  it('runs the API of a loader without a watcher, from the build the worker shares', () => {
    const lines = readFileSync(path.join(REPO_ROOT, 'scripts/dev-local.bat'), 'utf8').split(
      /\r?\n/,
    );
    const from = lines.findIndex((line) => line.includes('start "MondaPac API"')) - 1;
    expect(lines.slice(from, from + 4)).toEqual([
      'if "%OPS%"=="1" (',
      expect.stringContaining('dev-worker.mjs api"'),
      expect.stringContaining('dev-worker.mjs worker --built"'),
      ') else (',
    ]);
  });

  it('closes the windows of an earlier start before every start of the pilot environment', () => {
    const lines = readFileSync(path.join(REPO_ROOT, 'scripts/pilot-local.bat'), 'utf8').split(
      /\r?\n/,
    );
    // Its own window must not carry the title that :closewindows looks for.
    expect(lines.indexOf('title Pilot start')).toBeGreaterThan(-1);
    expect(lines.indexOf('title Pilot start')).toBeLessThan(lines.indexOf('call :closewindows'));
    const starts = lines.flatMap((line, at) => (line === 'goto :run' ? [at] : []));
    expect(starts).toHaveLength(2);
    // Every way to :run is one of those two lines, and each comes after :closewindows.
    expect(lines.filter((line) => line.includes('goto :run'))).toHaveLength(2);
    const [open, build] = starts as [number, number];
    expect(lines.slice(0, open)).toContain('call :closewindows');
    expect(lines.slice(open, build)).toContain('call :closewindows');
  });

  it('undoes to the newest copy that was not the pilot’s own', () => {
    const answer = run(`
      import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
      import { tmpdir } from 'node:os';
      import { join } from 'node:path';
      import { newestReplaced } from './scripts/ops-data/ops.mjs';
      const d = mkdtempSync(join(tmpdir(), 'pilot-backups-'));
      let none; try { newestReplaced(d); none = 'found'; } catch { none = 'none'; }
      for (const [name, kind] of [['2026-01', 'other'], ['2026-02', 'ops'], ['2026-03', 'pilot'], ['2026-04', null]]) {
        mkdirSync(join(d, name));
        if (kind) writeFileSync(join(d, name, 'meta.json'), JSON.stringify({ kind }));
      }
      console.log(none, newestReplaced(d).directory.endsWith('2026-02'));
    `);
    expect(answer.out.trim()).toBe('none true');
  });
});

describe('the ops-data content pack against the storefront and blog rules', () => {
  // Runs the real content pack against a stand-in API that has nothing yet and records every
  // write, then checks each body with the parser the API itself uses. A field the API starts to
  // require (a slide's `show`, slider PR 3.1) turns this red, not the next build of a database:
  // the ci profile leaves the content pack out.
  interface Write {
    method: string;
    path: string;
    body: Record<string, unknown>;
  }

  const record = (scenario: string): Write[] => {
    const answer = run(`
      import { contentPack } from './scripts/ops-data/packs/content.mjs';
      import { SCENARIO } from './scripts/ops-data/scenarios/AU/index.mjs';
      import { pilotProfile } from './scripts/ops-data/scenarios/AU/pilot.mjs';
      const scenario = ${scenario};
      let last = 0;
      const id = () => '01890000-0000-7000-8000-' + String((last += 1)).padStart(12, '0');
      const writes = [];
      const updatedAt = '2026-01-01T00:00:00Z';
      const reads = [
        [/^\\/storefront\\/admin\\/sliders$/, () => ({ items: [] })],
        [/^\\/storefront\\/admin\\/pages$/, () => ({ pages: [] })],
        [/^\\/storefront\\/admin\\/pages\\/[^/]+$/, () => ({
          published: null, slots: [], draft: { versionNo: 1, updatedAt, placements: {} },
        })],
        [/^\\/storefront\\/admin\\/site-menus\\/[^/]+$/, () => ({
          version: 0, published: null, defaults: { shortcuts: [] },
        })],
        [/^\\/storefront\\/admin\\/search-settings$/, () => ({ version: 0, document: { popular: [] } })],
        [/^\\/blog\\/admin\\/taxonomy$/, () => ({ categories: [] })],
        [/^\\/blog\\/admin\\/posts\\?/, () => ({ items: [], hasMore: false })],
      ];
      const ok = async (method, path, body) => {
        if (method === 'GET') {
          const read = reads.find(([pattern]) => pattern.test(path));
          if (read === undefined) throw new Error('the stand-in API has no answer for ' + path);
          return read[1]();
        }
        const { data, ...rest } = body;
        writes.push({ method, path, body: rest });
        return { id: id(), version: 1, publishedVersion: null, status: 'published', featured: false };
      };
      const session = {
        ok,
        request: async (...call) => ({ status: 200, body: await ok(...call) }),
      };
      const known = (idName) => new Proxy({}, { get: () => ({ [idName]: id() }) });
      await contentPack({
        admin: session,
        reviewer: session,
        scenario,
        categoryIds: new Map(scenario.catalog.categories.map((c) => [c.slug, id()])),
        state: { products: known('productId'), sellers: known('sellerId') },
        log: () => {},
      });
      console.log(JSON.stringify(writes));
    `);
    if (answer.status !== 0) throw new Error(answer.out);
    return JSON.parse(answer.out) as Write[];
  };

  /** What the API would refuse, by write. A write no rule below knows counts as a problem. */
  const problemsOf = (writes: Write[]): string[] => {
    const found: string[] = [];
    const templates = new Map([['home', SYSTEM_PAGES.get('home')!.templateKey]]);
    const placements = new Map<string, Placements>();
    let menus = 0;
    for (const [index, { method, path: route, body }] of writes.entries()) {
      const problems: { path: string; code: string }[] = [];
      const at = `${method} ${route}`;
      const page =
        /^\/storefront\/admin\/pages\/([^/]+)\/(?:slots\/([^/]+)\/modules|publish)$/.exec(route);
      const menu = /^\/storefront\/admin\/site-menus\/(left|browse)\/draft$/.exec(route);
      if (at === 'POST /storefront/admin/sliders') {
        parseSliderName(problems, 'name', body.name);
      } else if (/^PUT \/storefront\/admin\/sliders\/[^/]+\/draft$/.test(at)) {
        const document = parseSlider(problems, 'document', body.document);
        if (document !== null) problems.push(...missingForSliderPublish(document));
      } else if (at === 'POST /storefront/admin/pages') {
        const parsed = parseNewPage(body);
        if (!parsed.ok) problems.push(...parsed.problems);
      } else if (page !== null) {
        const [, id, slot] = page;
        const template = templateOf(templates.get(id!) ?? 'info-page');
        const current = placements.get(id!) ?? {};
        if (slot === undefined) {
          problems.push(...publishProblems(template, current, null));
        } else {
          const added = addPlacement(
            template,
            current,
            slot,
            body as unknown as AddInput,
            `placement-${index}`,
          );
          if (added.ok) placements.set(id!, added.value);
          else problems.push({ path: slot, code: JSON.stringify(added.error) });
        }
      } else if (menu !== null) {
        menus += 1;
        parseSiteMenu(problems, 'document', menu[1] as SiteMenu, body.document);
      } else if (at === 'PUT /storefront/admin/search-settings') {
        parseSearchSettings(problems, 'document', body.document);
      } else if (at === 'POST /blog/admin/taxonomy/categories') {
        const markets = { defaultLocale: 'en', supportedLocales: ['en'] };
        problems.push(...parseCategory(body, markets, { slug: 'required' }).problems);
      } else if (at === 'POST /blog/admin/posts') {
        parsePostSlug(problems, 'slug', body.slug);
        const rules = {
          kind: body.kind as PostKind,
          ownerType: 'platform' as const,
          timeZone: 'Australia/Brisbane',
        };
        problems.push(...parsePostContent(body.content, rules).problems);
      } else if (
        !/^POST \/storefront\/admin\/(sliders|site-menus)\/[^/]+\/publish$/.test(at) &&
        at !== 'POST /blog/admin/media' &&
        !/^PUT \/blog\/admin\/posts\/[^/]+\/featured$/.test(at)
      ) {
        problems.push({ path: '', code: 'no rule checks this write' });
      }
      found.push(...problems.map((entry) => `${at} ${entry.path}: ${entry.code}`));
    }
    if (menus !== 2) found.push(`${menus} menus instead of 2`);
    return found;
  };

  it('sends only bodies the API accepts, in the full scenario', () => {
    const writes = record('SCENARIO');
    expect(problemsOf(writes)).toEqual([]);
    expect(writes.some((write) => write.path === '/blog/admin/posts')).toBe(true);
  });

  it('sends only bodies the API accepts, in the pilot profile', () => {
    const writes = record(
      `pilotProfile(SCENARIO, { adminEmail: 'launch-admin@mondapac.example' })`,
    );
    expect(problemsOf(writes)).toEqual([]);
    expect(writes.some((write) => write.path.endsWith('/draft'))).toBe(true);
  });
});

describe('the ops-data orders pack and the stock hold limit', () => {
  it('waits out the whole window of the per-address limit when it pays', () => {
    const answer = run(`
      import { HOLD_WINDOW_SECONDS } from './scripts/ops-data/packs/orders.mjs';
      console.log(HOLD_WINDOW_SECONDS);`);
    const longest = Math.max(...ORIGIN_RESERVE_LIMITS.map((limit) => limit.windowMinutes * 60));
    expect(Number(answer.out.trim())).toBeGreaterThanOrEqual(longest);
  });

  it('repeats a throttled call after the wait the API names, never beyond the longest wait allowed', () => {
    const answer = run(`
      import { createServer } from 'node:http';
      let calls = 0;
      const server = createServer((request, response) => {
        calls += 1;
        const throttled = calls % 2 === 1;
        // As POST /orders/pay answers: the wait is in the header only.
        response.writeHead(throttled ? 429 : 200, throttled ? { 'retry-after': '1' } : {});
        response.end(JSON.stringify({ code: throttled ? 'request.throttled' : 'ok' }));
      });
      await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
      process.env.OPS_API_URL = 'http://127.0.0.1:' + server.address().port;
      const { Session } = await import('./scripts/ops-data/lib.mjs');
      const session = new Session('customer');
      const waited = await session.request('POST', '/orders/pay', {}, { maxWait: 1 });
      const refused = await session.request('POST', '/orders/pay', {}, { maxWait: 0 });
      console.log(waited.status, refused.status, calls);
      server.close();`);
    expect(answer.out.trim()).toBe('200 429 3');
  });
});

describe('the ops-data reviews pack', () => {
  it('votes with the public id of the product page, not the id the author sees', () => {
    const answer = run(`
      import { publicReviewId } from './scripts/ops-data/packs/reviews.mjs';
      import { REVIEWS } from './scripts/ops-data/scenarios/AU/reviews.mjs';
      const found = [];
      for (const { review } of REVIEWS.votes) {
        const wanted = REVIEWS.products.find((entry) => entry.key === review);
        const reviews = REVIEWS.products
          .filter((entry) => entry.product === wanted.product)
          .map(({ key, rating, title = null, body = null }) => ({ id: 'public-' + key, rating, title, body }));
        const session = { ok: async () => ({ reviews }) };
        found.push((await publicReviewId(session, 'any', wanted)) === 'public-' + review);
      }
      const gone = await publicReviewId({ ok: async () => ({ reviews: [] }) }, 'any', REVIEWS.products[0])
        .catch((error) => error.message);
      console.log(found.length > 0 && found.every(Boolean), gone);`);
    expect(answer.out.trim()).toMatch(/^true review \S+ is not on the product's public list$/);
  });

  it('publishes only what waits for a fast delivery, with a code for each review', () => {
    const answer = run(`
      import { FAST_DELIVERY_SIGNAL, publishFastDeliveries } from './scripts/ops-data/packs/reviews.mjs';
      const reviews = {
        fast: { status: 'held', signalCodes: [FAST_DELIVERY_SIGNAL] },
        words: { status: 'held', signalCodes: [FAST_DELIVERY_SIGNAL, 'repeated-text'] },
        byHand: { status: 'held', signalCodes: [] },
        live: { status: 'published', signalCodes: [FAST_DELIVERY_SIGNAL] },
        fastToo: { status: 'held', signalCodes: [FAST_DELIVERY_SIGNAL] },
      };
      const calls = [];
      const moderator = (name, secret) => ({
        secret,
        session: {
          ok: async (method, path, body) => {
            const [id, action] = path.split('/').slice(4);
            if (method === 'GET') return reviews[id];
            calls.push([name, action, id, body.reasonCode].join(' '));
          },
          request: async (method, path, body) => {
            calls.push([name, (await body()).actionKey].join(' '));
            return { status: 200 };
          },
        },
      });
      const published = await publishFastDeliveries({
        moderators: [moderator('one', 'JBSWY3DPEHPK3PXP'), moderator('two', 'KRSXG5CTMVRXEZLU')],
        reviewIds: Object.keys(reviews),
        log: () => {},
      });
      console.log(JSON.stringify({ signal: FAST_DELIVERY_SIGNAL, published, calls }));`);
    expect(JSON.parse(answer.out)).toEqual({
      signal: FAST_DELIVERY_SIGNAL,
      published: 2,
      calls: [
        `one ${REVIEWS_MODERATE_STEP_UP}`,
        'one publish fast checked-ok',
        `two ${REVIEWS_MODERATE_STEP_UP}`,
        'two publish fastToo checked-ok',
      ],
    });
    expect(statusAfter('publish', 'held')).toBe('published');
    expect(PUBLISH_REASON_CODES).toContain('checked-ok');
  });
});
