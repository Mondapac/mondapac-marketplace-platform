// The buyer site's content, through the admin's storefront editor (scenarios/<market>/content.mjs):
// the Home top slider, the home page, the site menus and the information pages. The platform
// admin writes; the reviewer admin publishes, as a second admin would. A rerun changes nothing: the
// slider is found by its name and left alone once it has been published, and a page or a site menu
// is left alone once its published version matches. A slider whose slides changed in the scenario
// is not edited; reset the environment to see the new words.
import { randomBytes } from 'node:crypto';
import { blogPack } from './blog.mjs';
import { settle, write } from './requests.mjs';

/** The slider the home page opens with (slider PR 1.4: today's slides moved into it). */
const DEFAULT_SLIDER_NAME = 'Home top';

const categoryOf = (categoryIds, slug) => {
  const id = categoryIds.get(slug);
  if (id === undefined) throw new Error(`content names category ${slug}, not in the catalog`);
  return id;
};

/** A version 7 UUID: a slide's id, which the audit takes in no other version. */
function uuidV7() {
  const bytes = randomBytes(16);
  const now = BigInt(Date.now());
  for (let i = 0; i < 6; i += 1) bytes[i] = Number((now >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * One slide of the scenario in the slider document's shape. `image` is a ready-made picture (a
 * key of the storefront's placeholder photos); the words are real text on the slide.
 */
function slideOf(slide, categoryIds) {
  const target =
    slide.link === undefined ? null : { kind: 'category', id: categoryOf(categoryIds, slide.link) };
  return {
    id: uuidV7(),
    style: slide.image === undefined ? 'beside' : 'over',
    textSide: 'start',
    background: slide.textTone === 'light' ? 'dark' : 'soft',
    picture:
      slide.image === undefined
        ? null
        : { ref: slide.image, alt: null, focus: { x: 50, y: 50 }, phone: null, languages: [] },
    label: null,
    headline: slide.title,
    text: slide.body ?? null,
    buttonLabel: target === null ? null : (slide.ctaLabel ?? null),
    target,
    when: { kind: 'always' },
    // Every device, category and store page (slider PR 3.1).
    show: { device: 'all', categories: [], sellers: [] },
    sponsored: false,
  };
}

/**
 * Makes the scenario's slider and publishes it as the reviewer; answers its id, or null when the
 * scenario has none. A slider of that name that was published once is kept as it is.
 */
async function ensureSlider(admin, reviewer, slider, categoryIds, log) {
  if (slider === undefined || slider === null || slider.slides.length === 0) return null;
  const name = slider.name ?? DEFAULT_SLIDER_NAME;
  const list = await admin.ok('GET', '/storefront/admin/sliders');
  let row = list.items.find((item) => item.name === name);
  if (row !== undefined && row.publishedVersion !== null) {
    log(`  slider ${name} already published`);
    return row.id;
  }
  if (row === undefined) {
    row = await admin.ok('POST', '/storefront/admin/sliders', { name, start: { kind: 'empty' } });
  }
  const document = {
    view: 'hero',
    display: {
      height: 'medium',
      indicator: 'dots',
      autoplay: slider.autoplay ? 'desktop' : 'off',
      seconds: 7,
      // Settings of the Peek and Cards views (slider PR 2.1); a Hero slider keeps their defaults.
      cardsPerView: 4,
      cardShape: 'square',
      title: null,
      seeAll: null,
    },
    fallbackSlideId: null,
    slides: slider.slides.map((slide) => slideOf(slide, categoryIds)),
  };
  const saved = await admin.ok('PUT', `/storefront/admin/sliders/${row.id}/draft`, {
    expectedVersion: row.version,
    document,
  });
  await reviewer.ok('POST', `/storefront/admin/sliders/${row.id}/publish`, {
    expectedVersion: saved.version,
  });
  log(`  slider ${name} published (${document.slides.length} slides)`);
  return row.id;
}

/** The home page's slots, with the slider first in Top when there is one. */
const homeSlots = (home, sliderId) =>
  sliderId === null
    ? home
    : { ...home, top: [{ module: 'slider', config: { sliderId } }, ...(home.top ?? [])] };

/** Placements compared by what a buyer sees: module, switch and settings. */
const shapeOf = (placements) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(placements)
        .filter(([, entries]) => entries.length > 0)
        .map(([slot, entries]) => [
          slot,
          entries.map((entry) => ({
            module: entry.module,
            enabled: entry.enabled ?? true,
            config: entry.config,
          })),
        ])
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );

/**
 * Makes a page's draft hold exactly the scenario's modules, slot by slot, and publishes it as the
 * reviewer. A page whose published version already matches is left alone. `beforePublish` runs just
 * before the publish (a legal page asks the reviewer for a fresh two-step code).
 */
export async function ensurePage(
  admin,
  reviewer,
  page,
  slots,
  pending,
  label,
  beforePublish = async () => {},
) {
  const path = `/storefront/admin/pages/${page}`;
  let detail = await admin.ok('GET', path);
  const wanted = shapeOf(slots);
  if (detail.published !== null && shapeOf(detail.published.placements) === wanted) return false;
  if (detail.draft === null || shapeOf(detail.draft.placements) !== wanted) {
    if (detail.draft !== null && detail.draft.versionNo === null) {
      // A system page that was never edited shows its template's defaults, which have no
      // placement of their own yet: the first module added makes them a real draft. It goes to a
      // slot with room; everything is then removed and the scenario's modules added in order.
      const room = Object.entries(slots).find(
        ([key, entries]) =>
          entries.length > 0 &&
          (detail.draft.placements[key]?.length ?? 0) <
            (detail.slots.find((definition) => definition.key === key)?.max ?? 0),
      );
      if (room === undefined) {
        throw new Error(`${label}: every slot the scenario fills is full of template defaults`);
      }
      const [slot, entries] = room;
      await write(admin, 'POST', `${path}/slots/${slot}/modules`, entries[0], pending, label);
      detail = await admin.ok('GET', path);
    }
    for (const [slot, entries] of Object.entries(detail.draft?.placements ?? {})) {
      for (const entry of entries) {
        await write(
          admin,
          'DELETE',
          `${path}/slots/${slot}/modules/${entry.id}`,
          undefined,
          pending,
          label,
        );
      }
    }
    for (const [slot, entries] of Object.entries(slots)) {
      for (const entry of entries) {
        await write(admin, 'POST', `${path}/slots/${slot}/modules`, entry, pending, label);
      }
    }
    detail = await admin.ok('GET', path);
  }
  await beforePublish();
  await write(
    reviewer,
    'POST',
    `${path}/publish`,
    { versionNo: detail.draft.versionNo, updatedAt: detail.draft.updatedAt },
    pending,
    label,
  );
  return true;
}

/** The same JSON whatever the order of an object's keys. */
const sameJson = (a, b) => {
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((key) => [key, sorted(value[key])]),
          )
        : value;
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
};

/** A left menu target of the scenario (a site page by key, or a typed path) in the menus' shape. */
const menuTarget = (target) =>
  target.kind === 'system-page'
    ? { kind: 'site-page', key: target.key }
    : { kind: 'path', path: target.path, newTab: false };

/**
 * One site menu (CMS › Menus): the admin saves the draft and the reviewer, who holds the protected
 * key, publishes it. Left alone when what buyers see already matches.
 */
async function ensureSiteMenu(admin, reviewer, menu, documentOf, pending) {
  const path = `/storefront/admin/site-menus/${menu}`;
  const view = await admin.ok('GET', path);
  const document = documentOf(view);
  if (view.published !== null && sameJson(view.published.document, document)) {
    return false;
  }
  const saved = await write(
    admin,
    'PUT',
    `${path}/draft`,
    { expectedVersion: view.version, document },
    pending,
    `${menu} menu`,
  );
  if (saved === null) return true;
  await write(
    reviewer,
    'POST',
    `${path}/publish`,
    { expectedVersion: saved.version },
    pending,
    `${menu} menu`,
  );
  return true;
}

/**
 * The site menus from the scenario's navigation: the left menu's links, and the Browse menu's
 * categories in order with its usual shortcuts.
 */
async function ensureSiteMenus(admin, reviewer, navigation, categoryIds, pending) {
  const left = await ensureSiteMenu(
    admin,
    reviewer,
    'left',
    () => ({
      items: navigation.rail.map((entry, n) => ({
        id: `link-${n + 1}`,
        label: entry.label,
        icon: entry.icon ?? null,
        target: menuTarget(entry.target),
        shown: true,
      })),
      showMoreAfter: null,
    }),
    pending,
  );
  const browse = await ensureSiteMenu(
    admin,
    reviewer,
    'browse',
    (view) => ({
      shortcuts: view.defaults.shortcuts,
      categories: {
        automatic: false,
        items: navigation.departments.map((slug, n) => ({
          id: `category-${n + 1}`,
          categoryId: categoryOf(categoryIds, slug),
          label: null,
          shown: true,
        })),
      },
    }),
    pending,
  );
  return left || browse;
}

/**
 * The popular searches (Settings › Storefront › Site search), written by the reviewer, who holds
 * the protected key. Text entries are words, the others name a category. Left alone when it matches.
 */
async function ensureSiteSearch(reviewer, search, categoryIds, pending) {
  const path = '/storefront/admin/search-settings';
  const popular = search.popular.map((entry) =>
    typeof entry === 'string'
      ? { kind: 'word', text: entry }
      : { kind: 'category', id: categoryOf(categoryIds, entry.category) },
  );
  const saved = await reviewer.ok('GET', path);
  const listOf = (entries) =>
    JSON.stringify(entries.map((entry) => [entry.kind, entry.text ?? entry.id]));
  if (listOf(saved.document.popular) === listOf(popular)) return false;
  const body = { expectedVersion: saved.version, document: { popular } };
  await write(reviewer, 'PUT', path, body, pending, 'site search');
  return true;
}

async function ensureInfoPages(admin, reviewer, pages, pending) {
  const list = await admin.ok('GET', '/storefront/admin/pages');
  let made = 0;
  let published = 0;
  for (const page of pages) {
    let row = list.pages.find((item) => item.kind !== 'system' && item.slug === page.slug);
    if (row === undefined) {
      row = await admin.ok('POST', '/storefront/admin/pages', {
        templateKey: 'info-page',
        title: page.title,
        slug: page.slug,
        seo: { title: page.title },
      });
      made += 1;
    }
    const slots = { body: [{ module: 'text-block', config: { blocks: page.blocks } }] };
    if (page.faq !== undefined) slots.faq = [{ module: 'faq', config: page.faq }];
    if (await ensurePage(admin, reviewer, row.id, slots, pending, `page ${page.slug}`)) {
      published += 1;
    }
  }
  return { made, published };
}

export async function contentPack({ admin, reviewer, scenario, categoryIds, state, log }) {
  if (reviewer === null) {
    throw new Error(
      'The content pack needs the reviewer admin: the slider, pages, the site menus and blog posts ' +
        'are approved by a second admin.',
    );
  }
  const content = scenario.content;
  const pending = [];
  const sliderId = await ensureSlider(admin, reviewer, content.slider, categoryIds, log);

  const home = await ensurePage(
    admin,
    reviewer,
    'home',
    homeSlots(content.home, sliderId),
    pending,
    'home page',
  );
  await settle(reviewer, pending, log);
  log(`  home page ${home ? 'published' : 'already published'}`);

  const menus = await ensureSiteMenus(admin, reviewer, content.navigation, categoryIds, pending);
  await settle(reviewer, pending, log);
  log(`  site menus ${menus ? 'published' : 'already published'}`);

  const search = await ensureSiteSearch(reviewer, content.search, categoryIds, pending);
  await settle(reviewer, pending, log);
  log(`  popular searches ${search ? 'saved' : 'already saved'}`);

  const pages = await ensureInfoPages(admin, reviewer, content.pages, pending);
  await settle(reviewer, pending, log);
  log(
    `  ${content.pages.length} information pages (${pages.made} new, ${pages.published} published now)`,
  );

  await blogPack({ admin, reviewer, scenario, state, log });
}
