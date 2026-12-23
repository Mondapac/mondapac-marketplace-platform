import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry } from '@mondapac/shared-kernel';
import {
  StorefrontMegaMenuCreated,
  StorefrontMegaMenuDraftSaved,
  StorefrontMegaMenuPublished,
  StorefrontMegaMenuRenamed,
  StorefrontMegaMenuRestored,
} from '../../domain/audit';
import { closedObject, oneOf, problem, type Problems } from '../../domain/fields';
import {
  EMPTY_MENU,
  MENU_LIMITS,
  MENU_PANEL_KINDS,
  menuChanges,
  menuFromCategories,
  menuImages,
  menuTargets,
  menuTextsByPath,
  missingForPublish,
  parseMenu,
  parseMenuName,
  sameMenu,
  type MenuChanges,
  type MenuDocument,
} from '../../domain/mega-menu';
import { MENU_ASSIGNABLE_PAGES } from '../../domain/mega-menu-pages';
import {
  MENU_FIXED_PAGES,
  MENU_ITEM_TYPES,
  MENU_ITEM_TYPE_OF,
  menuLinkStatus,
  type MenuFixedPage,
  type MenuLinkFacts,
  type MenuLinkStatus,
} from '../../domain/link-targets';
import { blockedPaths } from '../blocked-fields';
import { adminOf, pageSummaries } from '../page-flow';
import type {
  MegaMenuRecord,
  MegaMenuStamp,
  MegaMenuVersionRecord,
  NewMegaMenuVersion,
} from '../ports/mega-menu.store';
import type { MegaMenuSettingsRecord } from '../ports/mega-menu-settings.store';
import type { LinkPagesDependencies, MegaMenuDependencies } from '../storefront-dependencies';
import { closedInput, expectedVersionOf } from '../versioned-input';

// The mega menus of the buyer site, managed in CMS › Mega menus (design v4, phase 1, PR 1.1).
// A Market has several menus; each works like the footer: an editor saves the whole document as a
// draft, buyers see only what a platform admin publishes, and every save, publish and restore
// appends a version (`storefront.mega_menu_versions`, insert-only), so a stale `expectedVersion`
// is a conflict and nothing is lost. Which menu a page shows is decided in
// `mega-menu-settings-flow.ts`.
//
// Whether an entry is live is asked of its owner on every read (`linkFacts`), never written into
// the document and never kept by menu version: a product or category that goes away leaves the
// menu by itself. The buyer's read (PR 1.3) uses the same facts and the same rule.

const logger = new Logger('StorefrontMegaMenus');

/** The published versions the history shows (design: under 50 rows, so no super list). */
export const MENU_VERSIONS_SHOWN = 30;

export type MegaMenuFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.mega-menu-not-found' }
  /** Another admin changed the menu (or added one) since this screen was loaded. */
  | { readonly code: 'storefront.conflict' }
  | { readonly code: 'storefront.mega-menus-full' }
  | { readonly code: 'storefront.mega-menu-version-limit' }
  | { readonly code: 'storefront.mega-menu-incomplete'; readonly fields: Problems }
  /** Archive of the default menu: another menu must be the default first. */
  | { readonly code: 'storefront.mega-menu-is-default' }
  /** Archive of a menu that pages were given, without the settings version that was confirmed. */
  | { readonly code: 'storefront.mega-menu-in-use' }
  /** The menu (or "No mega menu") would have more pages than its limit. */
  | { readonly code: 'storefront.mega-menu-pages-full' }
  | { readonly code: 'storefront.nothing-to-publish' }
  | { readonly code: 'storefront.version-not-found' };

/** The admin who made a change, by name only: null when identity could not name them. */
export interface MenuActorView {
  readonly displayName: string | null;
}

/** `draft`: never published; `changed`: published, with changes buyers do not see yet. */
export type MegaMenuStatus = 'draft' | 'published' | 'changed';

export interface MegaMenuRowView {
  readonly id: Id<'StorefrontMegaMenu'>;
  readonly name: string;
  readonly status: MegaMenuStatus;
  readonly version: number;
  readonly publishedVersion: number | null;
  /** Bar items of the working copy. */
  readonly itemCount: number;
  readonly isDefault: boolean;
  /** Pages and groups of pages that were given this menu. */
  readonly pageCount: number;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: MenuActorView;
}

export interface MegaMenuListView {
  readonly items: readonly MegaMenuRowView[];
  /** The switch, and the version a page or archive change carries. */
  readonly settings: { readonly enabled: boolean; readonly version: number };
  readonly limits: { readonly menus: number };
}

export interface MegaMenuVersionView {
  readonly version: number;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: MenuActorView;
  readonly restoredFrom: number | null;
  /** Against the version published before it (an empty menu for the first). */
  readonly changes: MenuChanges;
}

export interface MegaMenuAdminView {
  readonly id: Id<'StorefrontMegaMenu'>;
  readonly name: string;
  readonly status: MegaMenuStatus;
  /** The newest version; send it back as `expectedVersion`. */
  readonly version: number;
  readonly hasDraftChanges: boolean;
  readonly draft: {
    readonly document: MenuDocument;
    readonly changedAt: Temporal.Instant;
    readonly changedBy: MenuActorView;
  };
  /** What buyers see; null before the first publish. */
  readonly published: {
    readonly version: number;
    readonly document: MenuDocument;
    readonly publishedAt: Temporal.Instant;
  } | null;
  /** Each entry of the draft with a target, by id: `live`, or hidden on the site and why. */
  readonly linkStatus: Readonly<Record<string, MenuLinkStatus>>;
  /** What the draft lacks before it can be published, by path. */
  readonly missing: Problems;
  /** Draft texts that hold a blocked word: a warning only, by path; never the text or the word. */
  readonly blockedFields: readonly string[];
  /** Published versions, newest first, at most {@link MENU_VERSIONS_SHOWN}. */
  readonly versions: readonly MegaMenuVersionView[];
  readonly choices: {
    readonly itemTypes: readonly string[];
    readonly itemTypeOf: typeof MENU_ITEM_TYPE_OF;
    readonly panelKinds: readonly string[];
    readonly limits: typeof MENU_LIMITS;
  };
}

export const failed = (error: unknown, msg: string, context: CallContext) => {
  logger.error({
    msg,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

export type Names = (id: string) => MenuActorView;

/** Names these admins, outside any unit; the account ids never leave the server. */
export async function namesOf(
  deps: Pick<MegaMenuDependencies, 'actors'>,
  context: CallContext,
  ids: readonly string[],
): Promise<Names> {
  const wanted = [...new Set(ids)];
  if (deps.actors === undefined || wanted.length === 0) return () => ({ displayName: null });
  try {
    const labels = await deps.actors.labelsOf(context, wanted);
    return (id) => {
      const label = labels.get(id);
      return { displayName: label?.kind === 'member' ? label.displayName : null };
    };
  } catch {
    return () => ({ displayName: null });
  }
}

const statusOf = (menu: MegaMenuRecord): MegaMenuStatus =>
  menu.publishedVersion === null
    ? 'draft'
    : menu.publishedVersion === menu.version
      ? 'published'
      : 'changed';

type PageFacts = Pick<MenuLinkFacts, 'publishedInfoPages' | 'liveLandingPages'>;

/** The live pages among a document's targets, in the unit of the caller. */
export async function menuPageFacts(
  deps: Pick<MegaMenuDependencies, 'pages' | 'clock'>,
  market: MarketContext,
  document: MenuDocument,
): Promise<PageFacts> {
  const targets = menuTargets(document).map((entry) => entry.target);
  const infoKeys = targets.flatMap((to) => (to.kind === 'info-page' ? [to.key] : []));
  const asksLanding = targets.some((to) => to.kind === 'landing-page');
  return {
    publishedInfoPages: new Set(
      infoKeys.length === 0
        ? []
        : await deps.pages.publishedSystemKeys(market, [...new Set(infoKeys)]),
    ),
    liveLandingPages: new Set(
      asksLanding
        ? (await pageSummaries(deps, market)).flatMap((page) =>
            page.kind === 'dynamic' && page.status === 'published' && page.id !== null
              ? [page.id]
              : [],
          )
        : [],
    ),
  };
}

/** The facts of catalog's targets, asked outside any unit; a fault is null (never guessed). */
export async function menuCatalogFacts(
  deps: Pick<MegaMenuDependencies, 'menuTargets'>,
  context: CallContext,
  document: MenuDocument,
): Promise<Pick<MenuLinkFacts, 'categories' | 'products'>> {
  const targets = menuTargets(document).map((entry) => entry.target);
  const productIds = targets.flatMap((to) => (to.kind === 'product' ? [to.id] : []));
  const [categories, products] = await Promise.all([
    targets.some((to) => to.kind === 'category') ? deps.menuTargets.categories(context) : [],
    productIds.length > 0
      ? deps.menuTargets.publishedProducts(context, productIds)
      : new Set<string>(),
  ]);
  return {
    categories: categories === null ? null : new Map(categories.map((row) => [row.id, row])),
    products,
  };
}

const statusesOf = (document: MenuDocument, facts: MenuLinkFacts): Record<string, MenuLinkStatus> =>
  Object.fromEntries(
    menuTargets(document).map(({ id, target }) => [id, menuLinkStatus(target, facts)]),
  );

/** Every menu of the Market that is not archived. */
export async function listMegaMenus(
  deps: MegaMenuDependencies,
  context: CallContext,
): Promise<Result<MegaMenuListView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => {
        const menus = await deps.menus.list(context.market);
        return ok({
          menus,
          newest: await deps.menus.newestVersions(context.market, menus),
          settings: await deps.menuSettings.find(context.market),
          counts: await deps.menuSettings.assignmentCounts(context.market),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { menus, newest, settings, counts } = read.value;
    const names = await namesOf(
      deps,
      context,
      menus.map((menu) => menu.updatedBy),
    );
    return ok({
      items: menus.map((menu) => ({
        id: menu.id,
        name: menu.name,
        status: statusOf(menu),
        version: menu.version,
        publishedVersion: menu.publishedVersion,
        itemCount: newest.get(menu.id)?.document?.items.length ?? 0,
        isDefault: menu.id === settings.defaultMenuId,
        pageCount: counts.get(menu.id) ?? 0,
        updatedAt: menu.updatedAt,
        updatedBy: names(menu.updatedBy),
      })),
      settings: { enabled: settings.enabled, version: settings.version },
      limits: { menus: MENU_LIMITS.menus },
    });
  } catch (error) {
    return failed(error, 'storefront.mega-menu-list.failed', context);
  }
}

export const menuIdOf = (raw: unknown): Id<'StorefrontMegaMenu'> | null => {
  const parsed = typeof raw === 'string' ? parseId<'StorefrontMegaMenu'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** One menu for the editor: draft, what buyers see, link status, what is missing, history. */
export async function viewMegaMenu(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const menu = await deps.menus.find(market, id);
        if (menu === null) return err({ code: 'storefront.mega-menu-not-found' } as const);
        const latest = await deps.menus.findVersion(market, id, menu.version);
        const published = await deps.menus.published(market, id, MENU_VERSIONS_SHOWN + 1);
        // A damaged row (its JSON no longer parses) is passed over, never shown.
        const live = published.find((record) => record.document !== null) ?? null;
        const document = latest?.document ?? live?.document ?? EMPTY_MENU;
        const pages = await menuPageFacts(deps, market, document);
        return ok({ menu, latest, published, live, document, pages });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { menu, latest, published, live, document, pages } = read.value;
    const draftBy = latest?.changedBy ?? menu.updatedBy;
    const [catalogFacts, names] = await Promise.all([
      menuCatalogFacts(deps, context, document),
      namesOf(deps, context, [draftBy, ...published.map((record) => record.changedBy)]),
    ]);
    return ok({
      id: menu.id,
      name: menu.name,
      status: statusOf(menu),
      version: menu.version,
      hasDraftChanges: menu.publishedVersion !== menu.version,
      draft: {
        document,
        changedAt: latest?.changedAt ?? menu.updatedAt,
        changedBy: names(draftBy),
      },
      published:
        live === null
          ? null
          : { version: live.version, document: live.document!, publishedAt: live.changedAt },
      linkStatus: statusesOf(document, { ...pages, ...catalogFacts }),
      missing: missingForPublish(document),
      blockedFields: blockedPaths(menuTextsByPath(document), deps.blockedWords.termsFor(market)),
      // One more than shown is read, so the oldest shown has a "before".
      versions: published.slice(0, MENU_VERSIONS_SHOWN).map((record, index) => ({
        version: record.version,
        publishedAt: record.changedAt,
        publishedBy: names(record.changedBy),
        restoredFrom: record.restoredFrom,
        changes: menuChanges(
          published[index + 1]?.document ?? EMPTY_MENU,
          record.document ?? EMPTY_MENU,
        ),
      })),
      choices: {
        itemTypes: MENU_ITEM_TYPES,
        itemTypeOf: MENU_ITEM_TYPE_OF,
        panelKinds: MENU_PANEL_KINDS,
        limits: MENU_LIMITS,
      },
    });
  } catch (error) {
    return failed(error, 'storefront.mega-menu-view.failed', context);
  }
}

const STARTS = ['empty', 'categories', 'copy'] as const;
type Start =
  | { readonly kind: 'empty' }
  | { readonly kind: 'categories' }
  | { readonly kind: 'copy'; readonly menuId: Id<'StorefrontMegaMenu'> };

function startOf(fields: Problems, raw: unknown): Start | null {
  if (raw === undefined) {
    problem(fields, 'start', 'required');
    return null;
  }
  if (!closedObject(fields, 'start', raw, ['kind', 'menuId'])) return null;
  const kind = oneOf(fields, 'start.kind', raw['kind'], STARTS);
  if (kind === null) return null;
  if (kind !== 'copy') {
    if (raw['menuId'] !== undefined) problem(fields, 'start.menuId', 'unknown-field');
    return { kind };
  }
  const menuId = menuIdOf(raw['menuId']);
  if (menuId === null) {
    problem(fields, 'start.menuId', raw['menuId'] === undefined ? 'required' : 'format');
    return null;
  }
  return { kind, menuId };
}

/**
 * An editor adds a menu (`{ name, start }`): empty, from the category tree, or as a copy of
 * another menu's working copy. It is a draft until published. Audited.
 */
export async function createMegaMenu(
  deps: MegaMenuDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['name', 'start']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const name = parseMenuName(fields, 'name', closed['name']);
  const start = startOf(fields, closed['start']);
  if (fields.length > 0 || name === null || start === null) {
    return err({ code: 'validation.failed', fields });
  }
  const market = context.market;
  const id = deps.ids.next<'StorefrontMegaMenu'>();
  const now = deps.clock.now();
  try {
    let starter = EMPTY_MENU;
    if (start.kind === 'categories') {
      const rows = await deps.menuTargets.categories(context);
      if (rows === null) return err({ code: 'access.unavailable' });
      starter = menuFromCategories(rows);
    }
    const result = await deps.unitOfWork.run<null, MegaMenuFailure>(market, async () => {
      let document = starter;
      if (start.kind === 'copy') {
        const source = await deps.menus.find(market, start.menuId);
        const latest =
          source === null ? null : await deps.menus.findVersion(market, source.id, source.version);
        if (latest === null || latest.document === null) {
          return err({ code: 'storefront.mega-menu-not-found' });
        }
        document = latest.document;
      }
      const outcome = await deps.menus.create(
        market,
        { id, name },
        {
          version: 1,
          kind: 'draft',
          document,
          restoredFrom: null,
          changedAt: now,
          changedBy: admin.accountId,
        },
      );
      if (outcome === 'full') return err({ code: 'storefront.mega-menus-full' });
      if (outcome === 'busy') return err({ code: 'storefront.conflict' });
      await deps.audit.record(
        context,
        StorefrontMegaMenuCreated.entry(id, {
          after: { start: start.kind, itemCount: document.items.length },
        }),
      );
      return ok(null);
    });
    if (!result.ok) return result;
  } catch (error) {
    return failed(error, 'storefront.mega-menu-create.failed', context);
  }
  return viewMegaMenu(deps, context, id);
}

export interface WriteState {
  readonly menu: MegaMenuRecord;
  readonly latest: MegaMenuVersionRecord;
}

type Change = (
  state: WriteState,
  stamp: MegaMenuStamp,
  /** The settings when the change asked for their lock, else null. */
  settings: MegaMenuSettingsRecord | null,
) => Promise<Result<null, MegaMenuFailure>>;

/**
 * Runs one change of a menu in a short write unit, from the version the screen was loaded from. A
 * refusal rolls the unit back, an appended version included. `lockSettings` takes the settings row
 * before the menu (the lock order of `MegaMenuStore`).
 */
export async function change(
  deps: MegaMenuDependencies,
  context: CallContext,
  id: Id<'StorefrontMegaMenu'>,
  expected: number,
  msg: string,
  body: Change,
  { lockSettings = false }: { readonly lockSettings?: boolean } = {},
): Promise<Result<null, MegaMenuFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp = { at: deps.clock.now(), by: admin.accountId };
  try {
    return await deps.unitOfWork.run<null, MegaMenuFailure>(context.market, async () => {
      const settings = lockSettings ? await deps.menuSettings.lock(context.market) : null;
      const menu = await deps.menus.find(context.market, id);
      if (menu === null) return err({ code: 'storefront.mega-menu-not-found' });
      if (menu.version !== expected) return err({ code: 'storefront.conflict' });
      const latest = await deps.menus.findVersion(context.market, id, menu.version);
      if (latest === null) return err({ code: 'storefront.conflict' });
      return body({ menu, latest }, stamp, settings);
    });
  } catch (error) {
    return failed(error, msg, context);
  }
}

/** Appends the next version of `state.menu` and records it; a lost race is a conflict. */
async function appendNext(
  deps: MegaMenuDependencies,
  context: CallContext,
  { menu }: WriteState,
  record: NewMegaMenuVersion,
  entry: AuditEntry,
): Promise<Result<null, MegaMenuFailure>> {
  if (!(await deps.menus.append(context.market, menu.id, menu.version, record))) {
    return err({ code: 'storefront.conflict' });
  }
  await deps.audit.record(context, entry);
  return ok(null);
}

/** A draft leaves room for the version its publish appends. */
const draftFits = (version: number): boolean => version < MENU_LIMITS.versions;

/**
 * An editor saves the whole menu as the draft (`{ expectedVersion, document }`). Buyers see
 * nothing until it is published. The same document again changes nothing. Audited.
 */
export async function saveMegaMenuDraft(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const closed = closedInput(input, ['expectedVersion', 'document']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const next = parseMenu(fields, 'document', closed['document']);
  if (fields.length > 0 || next === null || expected === null) {
    return err({ code: 'validation.failed', fields });
  }
  const market = context.market;
  const result = await change(
    deps,
    context,
    id,
    expected,
    'storefront.mega-menu-save.failed',
    async (state, stamp) => {
      const before = state.latest.document;
      if (before !== null && sameMenu(before, next)) return ok(null);
      const version = state.menu.version + 1;
      if (!draftFits(version)) return err({ code: 'storefront.mega-menu-version-limit' });
      const images = menuImages(next);
      if (images.length > 0) {
        const known = await deps.slideImages.existing(market, [
          ...new Set(images.map((entry) => entry.ref)),
        ]);
        const unknown: Problems = [];
        for (const { path, ref } of images) {
          if (!known.has(ref)) problem(unknown, `document.${path}`, 'not-found');
        }
        if (unknown.length > 0) return err({ code: 'validation.failed', fields: unknown });
      }
      return appendNext(
        deps,
        context,
        state,
        {
          version,
          kind: 'draft',
          document: next,
          restoredFrom: null,
          changedAt: stamp.at,
          changedBy: stamp.by,
        },
        StorefrontMegaMenuDraftSaved.entry(id, {
          before: { version: state.menu.version, itemCount: before?.items.length ?? 0 },
          after: { version, itemCount: next.items.length },
        }),
      );
    },
  );
  return result.ok ? viewMegaMenu(deps, context, id) : result;
}

/**
 * A platform admin publishes the draft (`{ expectedVersion }`: the version they reviewed). A menu
 * that still lacks something is refused with each place; an entry that is not live is not a
 * reason to refuse: it is left out for buyers until it is. Audited.
 */
export async function publishMegaMenu(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const closed = closedInput(input, ['expectedVersion']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  const result = await change(
    deps,
    context,
    id,
    expected,
    'storefront.mega-menu-publish.failed',
    async (state, stamp) => {
      const { menu, latest } = state;
      if (latest.kind !== 'draft' || latest.document === null) {
        return err({ code: 'storefront.nothing-to-publish' });
      }
      const missing = missingForPublish(latest.document);
      if (missing.length > 0) {
        return err({ code: 'storefront.mega-menu-incomplete', fields: missing });
      }
      const version = menu.version + 1;
      return appendNext(
        deps,
        context,
        state,
        {
          version,
          kind: 'published',
          document: latest.document,
          restoredFrom: latest.restoredFrom,
          changedAt: stamp.at,
          changedBy: stamp.by,
        },
        StorefrontMegaMenuPublished.entry(id, {
          before: { version: menu.publishedVersion ?? 0 },
          after: { version, itemCount: latest.document.items.length },
        }),
      );
    },
  );
  return result.ok ? viewMegaMenu(deps, context, id) : result;
}

/**
 * A platform admin copies an earlier published version into the draft (`{ expectedVersion,
 * version }`); it is published like any draft. Audited.
 */
export async function restoreMegaMenuVersion(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const closed = closedInput(input, ['expectedVersion', 'version']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const from = closed['version'];
  if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 1) {
    problem(fields, 'version', from === undefined ? 'required' : 'type');
  }
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  const source = from as number;
  // Past the working copy no version exists (and the column holds no larger number).
  if (source > expected) return err({ code: 'storefront.version-not-found' });
  const result = await change(
    deps,
    context,
    id,
    expected,
    'storefront.mega-menu-restore.failed',
    async (state, stamp) => {
      const record = await deps.menus.findVersion(context.market, id, source);
      if (record === null || record.kind !== 'published' || record.document === null) {
        return err({ code: 'storefront.version-not-found' });
      }
      const version = state.menu.version + 1;
      if (!draftFits(version)) return err({ code: 'storefront.mega-menu-version-limit' });
      return appendNext(
        deps,
        context,
        state,
        {
          version,
          kind: 'draft',
          document: record.document,
          restoredFrom: source,
          changedAt: stamp.at,
          changedBy: stamp.by,
        },
        StorefrontMegaMenuRestored.entry(id, {
          before: { version: state.menu.version },
          after: { version, from: source },
        }),
      );
    },
  );
  return result.ok ? viewMegaMenu(deps, context, id) : result;
}

/** An editor renames a menu (`{ name }`). The name is for admins only: no version. Audited. */
export async function renameMegaMenu(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<MegaMenuAdminView, MegaMenuFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const closed = closedInput(input, ['name']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const name = parseMenuName(fields, 'name', closed['name']);
  if (fields.length > 0 || name === null) return err({ code: 'validation.failed', fields });
  const market = context.market;
  const stamp = { at: deps.clock.now(), by: admin.accountId };
  try {
    const result = await deps.unitOfWork.run<null, MegaMenuFailure>(market, async () => {
      const menu = await deps.menus.find(market, id);
      if (menu === null) return err({ code: 'storefront.mega-menu-not-found' });
      if (menu.name === name) return ok(null);
      if (!(await deps.menus.rename(market, id, name, stamp))) {
        return err({ code: 'storefront.mega-menu-not-found' });
      }
      await deps.audit.record(
        context,
        StorefrontMegaMenuRenamed.entry(id, { after: { version: menu.version } }),
      );
      return ok(null);
    });
    if (!result.ok) return result;
  } catch (error) {
    return failed(error, 'storefront.mega-menu-rename.failed', context);
  }
  return viewMegaMenu(deps, context, id);
}

// ---- the pages a menu may link to -----------------------------------------------------------

const PAGE_SEARCH_MAX = 120;
const PAGE_IDS_MAX = 100;
const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 50;

/** One page in the picker: only what the picker draws. */
export interface MenuPageChoice {
  /** `<kind>:<key or id>`: what `ids` asks for. */
  readonly ref: string;
  readonly kind: 'site-page' | 'info-page' | 'landing-page';
  /** The `key` (site and information pages) or `id` (landing pages) of the target. */
  readonly key: string;
  readonly title: string;
  readonly path: string;
  readonly live: boolean;
}

export interface MenuPageChoicesView {
  readonly items: readonly MenuPageChoice[];
  readonly total: number;
  readonly hasNext: boolean;
}

interface PageQuery {
  readonly q: string;
  readonly ids: readonly string[] | null;
  readonly page: number;
  readonly pageSize: number;
  /** The fixed pages offered: those an entry links to, or those a menu may be given to. */
  readonly fixed: readonly MenuFixedPage[];
}

const PAGE_REF = /^(?:site-page|info-page|landing-page):[a-z0-9-]{1,36}$/u;

function pageQuery(fields: Problems, input: unknown): PageQuery | null {
  const raw = closedInput(input ?? {}, ['q', 'ids', 'page', 'pageSize', 'use']);
  if (Array.isArray(raw)) {
    fields.push(...raw);
    return null;
  }
  const textOf = (key: string): string | null => {
    const value = raw[key];
    if (value === undefined) return null;
    if (typeof value === 'string') return value;
    problem(fields, key, 'type');
    return null;
  };
  const count = (key: string, fallback: number, max: number): number => {
    const value = textOf(key);
    if (value === null) return fallback;
    const parsed = /^[1-9]\d{0,3}$/u.test(value) ? Number(value) : 0;
    if (parsed >= 1 && parsed <= max) return parsed;
    problem(fields, key, 'range');
    return fallback;
  };
  const q = (textOf('q') ?? '').normalize('NFC').trim();
  if (Array.from(q).length > PAGE_SEARCH_MAX) problem(fields, 'q', 'length');
  const idsText = textOf('ids');
  const ids = idsText === null ? null : [...new Set(idsText.split(','))];
  if (ids !== null) {
    if (raw['q'] !== undefined) problem(fields, 'ids', 'not-with-q');
    if (ids.length > PAGE_IDS_MAX) problem(fields, 'ids', 'count');
    else if (!ids.every((ref) => PAGE_REF.test(ref))) problem(fields, 'ids', 'format');
  }
  const page = count('page', 1, 1000);
  const pageSize = count('pageSize', PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX);
  const use = textOf('use') ?? 'link';
  if (use !== 'link' && use !== 'shown-on') problem(fields, 'use', 'enum');
  const fixed = use === 'shown-on' ? MENU_ASSIGNABLE_PAGES : MENU_FIXED_PAGES;
  return fields.length > 0 ? null : { q, ids, page, pageSize, fixed };
}

/**
 * The pages a menu entry may go to (the picker of design v4 section 4): the pages of the site
 * with a fixed address, the information pages, then the landing pages by title. `ids` answers
 * the named ones (an archived page too, not live); `q` searches the title and the address. With
 * `use=shown-on` they are the pages a menu may be given to ("Shown on" and "Add pages").
 */
export async function listMenuPages(
  deps: LinkPagesDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<MenuPageChoicesView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const query = pageQuery(fields, input);
  if (query === null) return err({ code: 'validation.failed', fields });
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const infoKeys = query.fixed.flatMap((page) =>
          page.kind === 'info-page' ? [page.key] : [],
        );
        return ok({
          info: new Set(await deps.pages.publishedSystemKeys(market, infoKeys)),
          pages: await pageSummaries(deps, market),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const fixed = query.fixed.map(({ kind, key, title, path, live }) => ({
      ref: `${kind}:${key}`,
      kind,
      key,
      title,
      path,
      live: live ?? read.value.info.has(key),
    }));
    const landing = read.value.pages
      .flatMap((page) =>
        page.kind === 'dynamic' && page.id !== null ? [{ ...page, id: page.id }] : [],
      )
      .filter((page) => query.ids !== null || page.status !== 'archived')
      .map((page) => ({
        ref: `landing-page:${page.id}`,
        kind: 'landing-page' as const,
        key: page.id,
        title: page.title,
        path: page.path,
        live: page.status === 'published',
      }))
      .sort((a, b) => a.title.localeCompare(b.title, 'en') || (a.key < b.key ? -1 : 1));
    const all: readonly MenuPageChoice[] = [...fixed, ...landing];
    const asked = query.ids === null ? null : new Set(query.ids);
    const needle = query.q.toLowerCase();
    const found = all.filter((page) =>
      asked !== null
        ? asked.has(page.ref)
        : page.title.toLowerCase().includes(needle) || page.path.toLowerCase().includes(needle),
    );
    if (asked !== null) return ok({ items: found, total: found.length, hasNext: false });
    const from = (query.page - 1) * query.pageSize;
    return ok({
      items: found.slice(from, from + query.pageSize),
      total: found.length,
      hasNext: found.length > from + query.pageSize,
    });
  } catch (error) {
    return failed(error, 'storefront.link-pages.failed', context);
  }
}
