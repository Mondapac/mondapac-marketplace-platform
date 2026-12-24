import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  StorefrontMegaMenuArchived,
  StorefrontMegaMenuPageChanged,
  StorefrontMegaMenuSettingsChanged,
} from '../../domain/audit';
import { problem, type Problems } from '../../domain/fields';
import {
  assignablePage,
  groupTitle,
  hasRecord,
  MENU_PAGE_GROUPS,
  MENU_PAGE_LIMITS,
  menuPageRef,
  parseMenuPageChanges,
  parseMenuPageRef,
  sameChoice,
  settingsVersionOf,
  type MenuPageAssignment,
  type MenuPageChoice,
  type MenuPageKind,
  type MenuPageTarget,
} from '../../domain/mega-menu-pages';
import { adminOf, landingPageSummaries } from '../page-flow';
import type { MegaMenuSettingsRecord } from '../ports/mega-menu-settings.store';
import type { MegaMenuStamp } from '../ports/mega-menu.store';
import type { MenuBrand, MenuSeller } from '../ports/menu-targets';
import type { MegaMenuDependencies } from '../storefront-dependencies';
import { openPages } from '../plan-pages';
import { closedInput, expectedVersionOf } from '../versioned-input';
import { menuTextsChanged, change, failed, menuIdOf, namesOf } from './mega-menu-flow';
import type { MegaMenuFailure, MenuActorView } from './mega-menu-flow';

// Which mega menu a page shows, for admins (design v4, sections 8 and 9; PR 1.2): the switch, the
// default menu and the menu of a page or group of pages. All of it acts at once, so it has one
// version for the Market and one lock, the settings row: every change carries the version its
// screen was loaded from, and a later one is a conflict, never a silent overwrite. The precedence
// rule itself is in `domain/mega-menu-pages.ts`; the buyer's read (PR 1.3) applies it.

const invalid = (fields: Problems) => err({ code: 'validation.failed', fields } as const);

export interface MegaMenuSettingsView {
  readonly enabled: boolean;
  readonly defaultMenu: { readonly id: Id<'StorefrontMegaMenu'>; readonly name: string } | null;
  /** Send it back as `expectedVersion`, here and for the pages. */
  readonly version: number;
  readonly updatedAt: Temporal.Instant | null;
  readonly updatedBy: MenuActorView | null;
  /** The published menus by name: what may be the default or be given to a page. */
  readonly menus: readonly {
    readonly id: Id<'StorefrontMegaMenu'>;
    readonly name: string;
    readonly pageCount: number;
  }[];
  /** How many pages and groups have "No mega menu". */
  readonly noMenuPageCount: number;
  readonly choices: {
    readonly groups: readonly { readonly ref: string; readonly title: string }[];
    readonly limits: typeof MENU_PAGE_LIMITS;
  };
}

/** The switch, the default menu and the menus to choose from. */
export async function viewMegaMenuSettings(
  deps: MegaMenuDependencies,
  context: CallContext,
): Promise<Result<MegaMenuSettingsView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          settings: await deps.menuSettings.find(market),
          menus: await deps.menus.list(market),
          counts: await deps.menuSettings.assignmentCounts(market),
        }),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { settings, menus, counts } = read.value;
    const names = await namesOf(
      deps,
      context,
      settings.updatedBy === null ? [] : [settings.updatedBy],
    );
    const chosen = menus.find((menu) => menu.id === settings.defaultMenuId);
    return ok({
      enabled: settings.enabled,
      defaultMenu: chosen === undefined ? null : { id: chosen.id, name: chosen.name },
      version: settings.version,
      updatedAt: settings.updatedAt,
      updatedBy: settings.updatedBy === null ? null : names(settings.updatedBy),
      menus: menus
        .filter((menu) => menu.publishedVersion !== null)
        .map((menu) => ({ id: menu.id, name: menu.name, pageCount: counts.get(menu.id) ?? 0 })),
      noMenuPageCount: counts.get(null) ?? 0,
      choices: {
        groups: MENU_PAGE_GROUPS.map(({ key, title }) => ({ ref: `group:${key}`, title })),
        limits: MENU_PAGE_LIMITS,
      },
    });
  } catch (error) {
    return failed(error, 'storefront.mega-menu-settings-view.failed', context);
  }
}

type SettingsChange = (
  locked: MegaMenuSettingsRecord,
  stamp: MegaMenuStamp,
) => Promise<Result<null, MegaMenuFailure>>;

/** Runs one change under the lock of the settings, from the version the screen was loaded from. */
async function changeSettings(
  deps: MegaMenuDependencies,
  context: CallContext,
  expected: number,
  msg: string,
  body: SettingsChange,
): Promise<Result<null, MegaMenuFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const stamp = { at: deps.clock.now(), by: admin.accountId };
  try {
    return await deps.unitOfWork.run<null, MegaMenuFailure>(context.market, async () => {
      const locked = await deps.menuSettings.lock(context.market);
      if (locked.version !== expected) return err({ code: 'storefront.conflict' });
      return body(locked, stamp);
    });
  } catch (error) {
    return failed(error, msg, context);
  }
}

/** Pushes why a menu may not be shown: it must be published. Under the lock of the settings. */
async function checkShowable(
  deps: MegaMenuDependencies,
  context: CallContext,
  fields: Problems,
  path: string,
  id: Id<'StorefrontMegaMenu'>,
): Promise<void> {
  const menu = await deps.menus.find(context.market, id);
  if (menu === null) problem(fields, path, 'not-found');
  else if (menu.publishedVersion === null) problem(fields, path, 'not-published');
}

/**
 * A platform admin sets the switch and the default menu (`{ expectedVersion, enabled,
 * defaultMenuId }`). Switching on needs a published default menu; switching off keeps every menu
 * and every page's choice. The same values again change nothing. Audited.
 */
export async function saveMegaMenuSettings(
  deps: MegaMenuDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<MegaMenuSettingsView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion', 'enabled', 'defaultMenuId']);
  if (Array.isArray(closed)) return invalid(closed);
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const enabled = closed['enabled'];
  if (typeof enabled !== 'boolean') {
    problem(fields, 'enabled', enabled === undefined ? 'required' : 'type');
  }
  const rawMenu = closed['defaultMenuId'];
  const defaultMenuId = menuIdOf(rawMenu);
  if (rawMenu === undefined || (rawMenu === null && enabled === true)) {
    problem(fields, 'defaultMenuId', 'required');
  } else if (rawMenu !== null && defaultMenuId === null) {
    problem(fields, 'defaultMenuId', 'format');
  }
  if (fields.length > 0 || expected === null) return invalid(fields);
  const next = { enabled: enabled as boolean, defaultMenuId };
  const result = await changeSettings(
    deps,
    context,
    expected,
    'storefront.mega-menu-settings-save.failed',
    async (locked, stamp) => {
      if (locked.enabled === next.enabled && locked.defaultMenuId === defaultMenuId) {
        return ok(null);
      }
      if (defaultMenuId !== null) {
        const refused: Problems = [];
        await checkShowable(deps, context, refused, 'defaultMenuId', defaultMenuId);
        if (refused.length > 0) return invalid(refused);
      }
      await deps.menuSettings.save(context.market, locked, next, stamp);
      await deps.audit.record(
        context,
        StorefrontMegaMenuSettingsChanged.entry('mega-menu-settings', {
          before: {
            version: locked.version,
            enabled: locked.enabled,
            defaultMenuId: locked.defaultMenuId,
          },
          after: { version: locked.version + 1, ...next },
        }),
      );
      return ok(null);
    },
  );
  return result.ok ? viewMegaMenuSettings(deps, context) : result;
}

// ---- the menu of a page ---------------------------------------------------------------------

/**
 * `live`: buyers can open it; `not-live`: it exists, but they cannot now (an unpublished page, a
 * store that is not selling); `missing`: archived or gone, so its choice has no effect;
 * `unknown`: the owner could not answer.
 */
export type MenuPageStatus = 'live' | 'not-live' | 'missing' | 'unknown';

export interface MenuPageView extends MenuPageChoice {
  /** `<kind>:<key>`: how every route names the page. */
  readonly target: string;
  readonly kind: MenuPageKind;
  readonly status: MenuPageStatus;
  /**
   * Null when missing or unknown, and for a landing page that is not live: the names of
   * unpublished pages are read with the page picker (`link-pages`), which has its own permission.
   */
  readonly title: string | null;
  readonly path: string | null;
}

export interface MenuPagesView {
  /** The settings version; send it back as `expectedVersion`. */
  readonly version: number;
  /** A target that is asked for and absent follows the default menu. */
  readonly items: readonly MenuPageView[];
}

type Label = Pick<MenuPageView, 'status' | 'title' | 'path'>;
const MISSING: Label = { status: 'missing', title: null, path: null };
const UNKNOWN: Label = { status: 'unknown', title: null, path: null };

/** What each target is now, asked of its owner in one batch per kind; never stored. */
async function labelsOf(
  deps: MegaMenuDependencies,
  context: CallContext,
  targets: readonly MenuPageTarget[],
): Promise<ReadonlyMap<string, Label>> {
  const market = context.market;
  const keysOf = (kind: MenuPageKind) =>
    targets.flatMap((target) => (target.kind === kind ? [target.key] : []));
  const [infoKeys, landingIds, sellerIds, brandIds] = [
    keysOf('info-page'),
    keysOf('landing-page'),
    keysOf('seller'),
    keysOf('brand'),
  ];
  const asksCategories = keysOf('category').length > 0;
  const own =
    infoKeys.length === 0 && landingIds.length === 0
      ? null
      : await deps.unitOfWork.run(
          market,
          async () =>
            ok({
              info: new Set(await deps.pages.publishedSystemKeys(market, infoKeys)),
              landing: new Map(
                (
                  await landingPageSummaries(deps, market, landingIds as Id<'StorefrontPage'>[])
                ).map((page) => [page.id as string, page]),
              ),
            }),
          { readOnly: true },
        );
  if (own !== null && !own.ok) throw new Error('storefront.menu-page-labels');
  const pages =
    own === null ? null : { ...own.value, info: await openPages(deps, context, own.value.info) };
  // The owners are asked outside any unit.
  const [categories, sellers, brands] = await Promise.all([
    asksCategories ? deps.menuTargets.categories(context) : [],
    sellerIds.length > 0
      ? deps.menuTargets.sellers(context, sellerIds)
      : new Map<string, MenuSeller>(),
    brandIds.length > 0 ? deps.menuTargets.brands(context, brandIds) : new Map<string, MenuBrand>(),
  ]);
  const categoryById = categories && new Map(categories.map((row) => [row.id, row]));

  const labelOf = (target: MenuPageTarget): Label => {
    const { kind, key } = target;
    switch (kind) {
      case 'group':
        return { status: 'live', title: groupTitle(key), path: null };
      case 'site-page':
      case 'info-page': {
        const page = assignablePage(target);
        // A key an older release knew: nothing shows it any more.
        if (page === null) return MISSING;
        const live = page.live ?? pages?.info.has(key) === true;
        return { status: live ? 'live' : 'not-live', title: page.title, path: page.path };
      }
      case 'landing-page': {
        const page = pages?.landing.get(key);
        if (page === undefined || page.status === 'archived') return MISSING;
        return page.status === 'published'
          ? { status: 'live', title: page.title, path: page.path }
          : { status: 'not-live', title: null, path: null };
      }
      case 'category': {
        if (categoryById === null) return UNKNOWN;
        const row = categoryById.get(key);
        // A category that is kept out of menus still has its page.
        return row === undefined
          ? MISSING
          : { status: 'live', title: row.name, path: `/c/${row.slug}` };
      }
      case 'seller': {
        if (sellers === null) return UNKNOWN;
        const row = sellers.get(key);
        if (row === undefined) return MISSING;
        return row.slug === null
          ? { status: 'not-live', title: row.name, path: null }
          : { status: 'live', title: row.name, path: `/s/${row.slug}` };
      }
      case 'brand': {
        if (brands === null) return UNKNOWN;
        const row = brands.get(key);
        return row === undefined
          ? MISSING
          : { status: 'live', title: row.name, path: `/brands/${row.slug}` };
      }
    }
  };
  return new Map(targets.map((target) => [menuPageRef(target), labelOf(target)]));
}

const TARGETS_MAX = MENU_PAGE_LIMITS.changes;

function pagesFilter(
  fields: Problems,
  input: unknown,
): { readonly menuId: string | null } | { readonly targets: readonly MenuPageTarget[] } | null {
  const raw = closedInput(input ?? {}, ['menuId', 'targets']);
  if (Array.isArray(raw)) {
    fields.push(...raw);
    return null;
  }
  const { menuId, targets } = raw;
  if ((menuId === undefined) === (targets === undefined)) {
    problem(fields, 'menuId', menuId === undefined ? 'required' : 'not-with-targets');
    return null;
  }
  if (targets === undefined) {
    if (menuId === 'none') return { menuId: null };
    const id = menuIdOf(menuId);
    if (id === null) problem(fields, 'menuId', 'format');
    return id === null ? null : { menuId: id };
  }
  if (typeof targets !== 'string') {
    problem(fields, 'targets', 'type');
    return null;
  }
  const refs = [...new Set(targets.split(','))];
  if (refs.length > TARGETS_MAX) {
    problem(fields, 'targets', 'count');
    return null;
  }
  const parsed = refs.flatMap((ref) => parseMenuPageRef(fields, 'targets', ref) ?? []);
  return parsed.length === refs.length ? { targets: parsed } : null;
}

/**
 * The pages one menu is given (`{ menuId }`, or `none` for "No mega menu"), or the choice of the
 * named pages (`{ targets }`): the "Shown on" tab, and the card in a page's own settings.
 */
export async function listMegaMenuPages(
  deps: MegaMenuDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<MenuPagesView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const filter = pagesFilter(fields, input);
  if (filter === null) return invalid(fields);
  const market = context.market;
  try {
    const read = await deps.unitOfWork.run<
      { readonly version: number; readonly rows: readonly MenuPageAssignment[] },
      MegaMenuFailure
    >(
      market,
      async () => {
        if ('menuId' in filter && filter.menuId !== null) {
          const menu = await deps.menus.find(market, filter.menuId as Id<'StorefrontMegaMenu'>);
          if (menu === null) return err({ code: 'storefront.mega-menu-not-found' });
        }
        // The version first: a change between the two reads makes the next save a conflict.
        const { version } = await deps.menuSettings.find(market);
        return ok({ version, rows: await deps.menuSettings.assignments(market, filter) });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { version, rows } = read.value;
    const labels = await labelsOf(
      deps,
      context,
      rows.map((row) => row.target),
    );
    return ok({
      version,
      items: rows.map(({ target, menuId, includeSubcategories, includeProducts }) => ({
        target: menuPageRef(target),
        kind: target.kind,
        menuId,
        includeSubcategories,
        includeProducts,
        ...(labels.get(menuPageRef(target)) ?? UNKNOWN),
      })),
    });
  } catch (error) {
    return failed(error, 'storefront.mega-menu-pages-list.failed', context);
  }
}

const auditedChoice = (choice: MenuPageChoice | null) => ({
  shows:
    choice === null
      ? ('default' as const)
      : choice.menuId === null
        ? ('none' as const)
        : ('menu' as const),
  menuId: (choice?.menuId ?? null) as Id | null,
  includeSubcategories: choice?.includeSubcategories ?? false,
  includeProducts: choice?.includeProducts ?? false,
});

interface AppliedChange {
  readonly target: MenuPageTarget;
  readonly before: MenuPageChoice | null;
  readonly after: MenuPageChoice | null;
}

/** Writes these changes and one audit row each, as one step of the settings version. */
async function applyChanges(
  deps: MegaMenuDependencies,
  context: CallContext,
  locked: MegaMenuSettingsRecord,
  changes: readonly AppliedChange[],
  stamp: MegaMenuStamp,
): Promise<void> {
  await deps.menuSettings.replaceAssignments(
    context.market,
    changes.map(({ target }) => target),
    changes.flatMap(({ target, after }) => (after === null ? [] : [{ target, ...after }])),
    stamp,
  );
  await deps.menuSettings.save(context.market, locked, locked, stamp);
  for (const { target, before, after } of changes) {
    await deps.audit.record(
      context,
      StorefrontMegaMenuPageChanged.entry('mega-menu-settings', {
        before: auditedChoice(before),
        after: {
          ...auditedChoice(after),
          pageKind: target.kind,
          pageKey: hasRecord(target) ? null : target.key,
          pageId: hasRecord(target) ? (target.key as Id) : null,
          version: locked.version + 1,
        },
      }),
    );
  }
}

/**
 * A platform admin gives pages another menu, no menu, or the default again (`{ expectedVersion,
 * changes: [{ target, choice }] }`), all of them or none. A page has one choice, so giving it to
 * another menu takes it from the first. It acts at once. What a page has already changes nothing.
 * Audited per page. Answers the choices of the named pages.
 */
export async function saveMegaMenuPages(
  deps: MegaMenuDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<MenuPagesView, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const closed = closedInput(input, ['expectedVersion', 'changes']);
  if (Array.isArray(closed)) return invalid(closed);
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const changes = parseMenuPageChanges(fields, 'changes', closed['changes']);
  if (fields.length > 0 || expected === null || changes === null) return invalid(fields);
  // A choice for a record that is gone would do nothing; taking one away is always possible.
  let labels: ReadonlyMap<string, Label>;
  try {
    labels = await labelsOf(
      deps,
      context,
      changes.flatMap((entry) => (entry.choice === null ? [] : [entry.target])),
    );
  } catch (error) {
    return failed(error, 'storefront.mega-menu-pages-save.failed', context);
  }
  for (const [index, entry] of changes.entries()) {
    const status = labels.get(menuPageRef(entry.target))?.status;
    if (status === 'unknown') return err({ code: 'access.unavailable' });
    if (status === 'missing') problem(fields, `changes[${index}].target`, 'not-found');
  }
  if (fields.length > 0) return invalid(fields);
  const market = context.market;
  const targets = changes.map((entry) => entry.target);
  const result = await changeSettings(
    deps,
    context,
    expected,
    'storefront.mega-menu-pages-save.failed',
    async (locked, stamp) => {
      const current = new Map(
        (await deps.menuSettings.assignments(market, { targets })).map((row) => [
          menuPageRef(row.target),
          row,
        ]),
      );
      const refused: Problems = [];
      const checked = new Set<string>();
      for (const [index, { choice }] of changes.entries()) {
        const menuId = choice?.menuId ?? null;
        if (menuId === null || checked.has(menuId)) continue;
        checked.add(menuId);
        const path = `changes[${index}].choice.menuId`;
        await checkShowable(deps, context, refused, path, menuId as Id<'StorefrontMegaMenu'>);
      }
      if (refused.length > 0) return invalid(refused);
      const applied = changes
        .map(({ target, choice }) => ({
          target,
          before: current.get(menuPageRef(target)) ?? null,
          after: choice,
        }))
        .filter(({ before, after }) => !sameChoice(before, after));
      if (applied.length === 0) return ok(null);
      await applyChanges(deps, context, locked, applied, stamp);
      const counts = await deps.menuSettings.assignmentCounts(market);
      const grown = new Set(applied.flatMap(({ after }) => (after === null ? [] : [after.menuId])));
      for (const menuId of grown) {
        if ((counts.get(menuId) ?? 0) > MENU_PAGE_LIMITS.perMenu) {
          // The refusal rolls the unit back.
          return err({ code: 'storefront.mega-menu-pages-full' });
        }
      }
      return ok(null);
    },
  );
  return result.ok
    ? listMegaMenuPages(deps, context, { targets: targets.map(menuPageRef).join(',') })
    : result;
}

/**
 * A platform admin archives a menu (`{ expectedVersion, settingsVersion? }`): it leaves the list
 * and frees its place; its versions stay in the database. The default menu is refused. A menu that
 * pages were given is archived only with the settings version the admin saw those pages at; they
 * follow the default menu from then on. Audited.
 */
export async function archiveMegaMenu(
  deps: MegaMenuDependencies,
  context: CallContext,
  idInput: unknown,
  input: unknown,
): Promise<Result<null, MegaMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = menuIdOf(idInput);
  if (id === null) return err({ code: 'storefront.mega-menu-not-found' });
  const closed = closedInput(input, ['expectedVersion', 'settingsVersion']);
  if (Array.isArray(closed)) return invalid(closed);
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const confirmed =
    closed['settingsVersion'] === undefined
      ? null
      : settingsVersionOf(fields, closed['settingsVersion']);
  if (fields.length > 0 || expected === null) return invalid(fields);
  const market = context.market;
  return change(
    deps,
    context,
    id,
    expected,
    'storefront.mega-menu-archive.failed',
    async ({ menu }, stamp, locked) => {
      if (locked === null) throw new Error('storefront.mega-menu-settings-not-locked');
      if (locked.defaultMenuId === id) return err({ code: 'storefront.mega-menu-is-default' });
      const pages = await deps.menuSettings.assignments(market, { menuId: id });
      if (pages.length > 0) {
        if (confirmed === null) return err({ code: 'storefront.mega-menu-in-use' });
        if (confirmed !== locked.version) return err({ code: 'storefront.conflict' });
        const released = pages.map((row) => ({ target: row.target, before: row, after: null }));
        await applyChanges(deps, context, locked, released, stamp);
      }
      if (!(await deps.menus.archive(market, id, expected, stamp))) {
        return err({ code: 'storefront.conflict' });
      }
      await deps.outbox.append(context, [menuTextsChanged(id, menu.version + 1, stamp)]);
      await deps.audit.record(
        context,
        StorefrontMegaMenuArchived.entry(id, {
          before: { version: menu.version, published: menu.publishedVersion !== null },
        }),
      );
      return ok(null);
    },
    { lockSettings: true },
  );
}
