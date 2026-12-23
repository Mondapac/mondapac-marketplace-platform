// The buyer site's content, through the admin's storefront editor (scenarios/<market>/content.mjs):
// slides with their pictures, the home page, the site menus and the information pages. The
// platform admin writes and submits; the reviewer admin approves and publishes, as a second admin
// would. A rerun changes nothing: a slide is found by its internal name and kept while it runs,
// and a page or a site menu is left alone once its published version matches. A slide whose
// text changed in the scenario is not edited; reset the environment to see the new text.
import { banner } from '../media.mjs';
import { blogPack } from './blog.mjs';
import { settle, write } from './requests.mjs';

const DAY = 86_400_000;
/** A slide runs for at most 90 days; the loader gives each one 85, from a minute from now. */
const SLIDE_DAYS = 85;

const DEFAULT_PREFIX = 'Ops data: ';

const categoryOf = (categoryIds, slug) => {
  const id = categoryIds.get(slug);
  if (id === undefined) throw new Error(`content names category ${slug}, not in the catalog`);
  return id;
};

/** Slide placements and content in the API's shape. */
function slideBody(name, slide, categoryIds, imageRef, now) {
  const placement = { position: slide.position };
  if (slide.autoplay) placement.autoplay = true;
  if (slide.scope !== undefined) {
    placement.scope = 'category';
    placement.scopeId = categoryOf(categoryIds, slide.scope);
  }
  const content = { title: slide.title, textTone: slide.textTone };
  if (slide.body !== undefined) content.body = slide.body;
  if (slide.ctaLabel !== undefined) content.ctaLabel = slide.ctaLabel;
  if (slide.link !== undefined) {
    content.link = { type: 'category', id: categoryOf(categoryIds, slide.link) };
  }
  if (imageRef !== null) content.image = { ref: imageRef, alt: '', decorative: true };
  return {
    kind: slide.kind,
    internalName: name,
    content,
    startsAt: new Date(now + 60_000).toISOString(),
    endsAt: new Date(now + SLIDE_DAYS * DAY).toISOString(),
    placements: [placement],
  };
}

async function ensureSlides(admin, reviewer, slides, prefix, categoryIds, log) {
  const list = await admin.ok('GET', '/storefront/admin/slides');
  const now = Date.now();
  let made = 0;
  for (const slide of slides) {
    const name = prefix + slide.key;
    // A slide that still runs is kept; an ended or archived one is made again.
    const running = list.slides.find(
      (row) =>
        row.internalName === name &&
        ['draft', 'pending', 'scheduled', 'live', 'paused'].includes(row.status),
    );
    let id = running?.id;
    let detail;
    if (id === undefined) {
      let imageRef = null;
      if (slide.image !== undefined) {
        const uploaded = await admin.ok('POST', '/storefront/admin/slide-images', {
          desktop: await banner(slide.image),
        });
        imageRef = uploaded.imageId;
      }
      detail = await admin.ok(
        'POST',
        '/storefront/admin/slides',
        slideBody(name, slide, categoryIds, imageRef, now),
      );
      id = detail.id;
      made += 1;
    } else {
      detail = await admin.ok('GET', `/storefront/admin/slides/${id}`);
    }
    // A draft not yet sent is submitted; a submitted one (pending) is approved by the reviewer.
    if (detail.draft !== null && detail.pending !== true) {
      detail = await admin.ok('POST', `/storefront/admin/slides/${id}/submit`, {});
    }
    if (detail.draft !== null) {
      await reviewer.ok('POST', `/storefront/admin/slides/${id}/approve`, {
        versionNo: detail.draft.versionNo,
      });
    }
  }
  log(`  ${slides.length} slides (${made} new)`);
}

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
 * reviewer. A page whose published version already matches is left alone.
 */
async function ensurePage(admin, reviewer, page, slots, pending, label) {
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
      'The content pack needs the reviewer admin: slides, pages, the site menus and blog posts ' +
        'are approved by a second admin.',
    );
  }
  const content = scenario.content;
  const pending = [];
  const prefix = content.slidePrefix ?? DEFAULT_PREFIX;
  await ensureSlides(admin, reviewer, content.slides, prefix, categoryIds, log);

  const home = await ensurePage(admin, reviewer, 'home', content.home, pending, 'home page');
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
