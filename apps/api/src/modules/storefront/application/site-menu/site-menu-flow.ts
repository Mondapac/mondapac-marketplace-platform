import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry } from '@mondapac/shared-kernel';
import {
  StorefrontSiteMenuDraftSaved,
  StorefrontSiteMenuPublished,
  StorefrontSiteMenuRestored,
} from '../../domain/audit';
import { problem, type Problems } from '../../domain/fields';
import {
  MENU_ITEM_TYPES,
  MENU_ITEM_TYPE_OF,
  type MenuLinkFacts,
  type MenuLinkStatus,
} from '../../domain/link-targets';
import { readPlacements } from '../../domain/placements';
import {
  DEFAULT_SITE_MENUS,
  SITE_MENUS,
  SITE_MENU_LIMITS,
  parseSiteMenu,
  sameSiteMenu,
  siteMenuChanges,
  siteMenuCounts,
  siteMenuEntries,
  siteMenuFromNavigation,
  siteMenuLinkStatus,
  siteMenuNeeds,
  siteMenuTextsByPath,
  type SiteMenu,
  type SiteMenuChanges,
  type SiteMenuCounts,
  type SiteMenuDocument,
} from '../../domain/site-menu';
import { NAVIGATION_KEY, TEMPLATES } from '../../domain/templates';
import { blockedPaths } from '../blocked-fields';
import { failed, namesOf, type MenuActorView } from '../mega-menu/mega-menu-flow';
import { adminOf } from '../page-flow';
import type { VersionRecord } from '../ports/page.repository';
import type { NewSiteMenuVersion, SiteMenuVersionRecord } from '../ports/site-menu.store';
import type { SiteMenuDependencies } from '../storefront-dependencies';
import { closedInput, expectedVersionOf } from '../versioned-input';
import { siteMenuTextsChanged } from './site-menu-events';

// The left menu and the Browse menu of the buyer site, each with its own draft, publish and
// versions (Menus upgrade design v7, section 10, PR 2.1). They work like the footer: the history
// is insert-only (`storefront.site_menu_versions`), every save, publish and restore appends a
// version, and a stale `expectedVersion` is a conflict.
//
// Until a menu has a version of its own, its history is the older navigation page's, converted on
// every read: the published page is version 1 and an unpublished draft that differs is the next
// one. The first change stores those rows, with their own time and admin, before its own, in one
// unit. So what buyers see does not change with the first draft, and it can be restored later.
//
// A menu's writes are refused until its editor moves here (`openMenus`): the older form is its
// one editor until then.

/** The published versions the history shows (design: under 50 rows, so no super list). */
export const SITE_MENU_VERSIONS_SHOWN = 30;

/** Published versions read to find the newest readable one: a damaged row is passed over. */
const PUBLISHED_LOOKBACK = 10;

export type SiteMenuFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.site-menu-not-found' }
  /** The menu is still edited in the older Menus form. */
  | { readonly code: 'storefront.site-menu-not-open' }
  /** Another admin saved, published or restored since this screen was loaded. */
  | { readonly code: 'storefront.conflict' }
  /** Publish with no unpublished change. */
  | { readonly code: 'storefront.nothing-to-publish' }
  | { readonly code: 'storefront.version-not-found' };

/** `default`: never changed; `draft`: never published; `changed`: published, with a newer draft. */
export type SiteMenuStatus = 'default' | 'draft' | 'published' | 'changed';

export interface SiteMenuRowView {
  readonly menu: SiteMenu;
  readonly status: SiteMenuStatus;
  readonly version: number;
  /** What the working copy holds. */
  readonly counts: SiteMenuCounts;
  readonly updatedAt: Temporal.Instant | null;
  readonly updatedBy: MenuActorView | null;
  /** Its editor is the new one; false: the older Menus form. */
  readonly open: boolean;
}

export interface SiteMenuListView {
  readonly items: readonly SiteMenuRowView[];
}

export interface SiteMenuVersionView {
  readonly version: number;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: MenuActorView;
  readonly restoredFrom: number | null;
  /** Against the version published before it (the default menu for the first). */
  readonly changes: SiteMenuChanges;
}

export interface SiteMenuAdminView {
  readonly menu: SiteMenu;
  readonly open: boolean;
  readonly status: SiteMenuStatus;
  /** The newest version (0 before the first change); send it back as `expectedVersion`. */
  readonly version: number;
  readonly hasDraftChanges: boolean;
  /** The working copy: the newest version, or the default menu before the first change. */
  readonly draft: {
    readonly document: SiteMenuDocument;
    readonly changedAt: Temporal.Instant | null;
    readonly changedBy: MenuActorView | null;
  };
  /** What an admin published last; null before the first publish. */
  readonly published: {
    readonly version: number;
    readonly document: SiteMenuDocument;
    readonly publishedAt: Temporal.Instant;
  } | null;
  /** Each entry of the draft, by id: `live`, or hidden on the site and why. */
  readonly linkStatus: Readonly<Record<string, MenuLinkStatus>>;
  /** Draft texts that hold a blocked word: a warning only, by path; never the text or the word. */
  readonly blockedFields: readonly string[];
  /** Published versions, newest first, at most {@link SITE_MENU_VERSIONS_SHOWN}. */
  readonly versions: readonly SiteMenuVersionView[];
  /** "Reset to default" puts this in the draft. */
  readonly defaults: SiteMenuDocument;
  readonly choices: {
    readonly itemTypes: readonly string[];
    readonly itemTypeOf: typeof MENU_ITEM_TYPE_OF;
    readonly limits: typeof SITE_MENU_LIMITS;
  };
}

const menuOf = (raw: unknown): SiteMenu | null => SITE_MENUS.find((menu) => menu === raw) ?? null;

// ---- the history, stored or converted -------------------------------------------------------

/** The versions a menu has from the older navigation page, oldest first; none when it has no page. */
async function navigationVersions(
  deps: Pick<SiteMenuDependencies, 'pages'>,
  market: MarketContext,
  menu: SiteMenu,
): Promise<readonly NewSiteMenuVersion[]> {
  const page = await deps.pages.findSystemPage(market, NAVIGATION_KEY);
  const template = page === null ? undefined : TEMPLATES.get(page.templateKey);
  if (page === null || template === undefined) return [];
  const documentOf = (version: VersionRecord) =>
    siteMenuFromNavigation(menu, readPlacements(template, version.placements).placements);
  const published = await deps.pages.findPublished(market, page.id);
  const draft = await deps.pages.findDraft(market, page.id);
  const versions: NewSiteMenuVersion[] = [];
  if (published !== null) {
    versions.push({
      version: 1,
      kind: 'published',
      document: documentOf(published),
      restoredFrom: null,
      changedAt: published.publishedAt ?? published.updatedAt,
      changedBy: published.publishedBy ?? published.updatedBy,
    });
  }
  if (draft !== null) {
    const document = documentOf(draft);
    // The page has one draft for all its lists: one that leaves this menu as it is, is none here.
    if (!sameSiteMenu(versions[0]?.document ?? DEFAULT_SITE_MENUS[menu], document)) {
      versions.push({
        version: versions.length + 1,
        kind: 'draft',
        document,
        restoredFrom: null,
        changedAt: draft.updatedAt,
        changedBy: draft.updatedBy,
      });
    }
  }
  return versions;
}

/**
 * Whether a menu still follows the navigation page while that page's draft holds an unpublished
 * change of it: approving the page would then change what the menu's history calls published,
 * with no version of its own. The older form refuses that for a menu whose editor moved. In the
 * unit of the caller.
 */
export async function siteMenuWaitsInNavigation(
  deps: Pick<SiteMenuDependencies, 'pages' | 'siteMenus'>,
  market: MarketContext,
  menu: SiteMenu,
): Promise<boolean> {
  if ((await deps.siteMenus.latest(market, menu)) !== null) return false;
  return (await navigationVersions(deps, market, menu)).at(-1)?.kind === 'draft';
}

interface History {
  readonly latest: SiteMenuVersionRecord | null;
  /** Newest first, at most the asked number. */
  readonly published: readonly SiteMenuVersionRecord[];
  /** The versions converted from the navigation page, not stored yet. */
  readonly unsaved: readonly NewSiteMenuVersion[];
}

/** A menu's versions, in the unit of the caller. */
async function historyOf(
  deps: Pick<SiteMenuDependencies, 'pages' | 'siteMenus'>,
  market: MarketContext,
  menu: SiteMenu,
  publishedLimit: number,
): Promise<History> {
  const latest = await deps.siteMenus.latest(market, menu);
  if (latest !== null) {
    const published = await deps.siteMenus.published(market, menu, publishedLimit);
    return { latest, published, unsaved: [] };
  }
  const unsaved = await navigationVersions(deps, market, menu);
  return {
    latest: unsaved.at(-1) ?? null,
    published: unsaved.filter((record) => record.kind === 'published'),
    unsaved,
  };
}

const readable = (records: readonly SiteMenuVersionRecord[]) =>
  records.find((record) => record.document !== null) ?? null;

/** A history's working copy; a damaged newest row falls back to the published one. */
const workingCopy = (menu: SiteMenu, { latest, published }: History): SiteMenuDocument =>
  latest?.document ?? readable(published)?.document ?? DEFAULT_SITE_MENUS[menu];

/**
 * What buyers see of a menu now, in the unit of the caller: the newest readable published version,
 * stored or converted from the navigation page by the same reading the editor has, or the default
 * menu (version 0) before anything was published. The public read and the translations use it.
 */
export async function publishedSiteMenu(
  deps: Pick<SiteMenuDependencies, 'pages' | 'siteMenus'>,
  market: MarketContext,
  menu: SiteMenu,
): Promise<{ readonly version: number; readonly document: SiteMenuDocument }> {
  const found = readable((await historyOf(deps, market, menu, PUBLISHED_LOOKBACK)).published);
  return found === null || found.document === null
    ? { version: 0, document: DEFAULT_SITE_MENUS[menu] }
    : { version: found.version, document: found.document };
}

const statusOf = ({ latest, published }: History): SiteMenuStatus =>
  latest === null
    ? 'default'
    : latest.kind === 'published'
      ? 'published'
      : published.length > 0
        ? 'changed'
        : 'draft';

// ---- reading --------------------------------------------------------------------------------

/** Both menus, for CMS › Menus. */
export async function listSiteMenus(
  deps: SiteMenuDependencies,
  context: CallContext,
): Promise<Result<SiteMenuListView, SiteMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    const read = await deps.unitOfWork.run<{ menu: SiteMenu; history: History }[], never>(
      context.market,
      async () => {
        const rows: { menu: SiteMenu; history: History }[] = [];
        for (const menu of SITE_MENUS) {
          const history = await historyOf(deps, context.market, menu, PUBLISHED_LOOKBACK);
          rows.push({ menu, history });
        }
        return ok(rows);
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const names = await namesOf(
      deps,
      context,
      read.value.flatMap(({ history }) =>
        history.latest === null ? [] : [history.latest.changedBy],
      ),
    );
    return ok({
      items: read.value.map(({ menu, history }) => ({
        menu,
        status: statusOf(history),
        version: history.latest?.version ?? 0,
        counts: siteMenuCounts(workingCopy(menu, history)),
        updatedAt: history.latest?.changedAt ?? null,
        updatedBy: history.latest === null ? null : names(history.latest.changedBy),
        open: deps.openMenus.has(menu),
      })),
    });
  } catch (error) {
    return failed(error, 'storefront.site-menu-list.failed', context);
  }
}

/** What is live now of a document's entries, each asked of its owner; pages in a unit of its own. */
async function linkFacts(
  deps: SiteMenuDependencies,
  context: CallContext,
  document: SiteMenuDocument,
): Promise<MenuLinkFacts> {
  const { market } = context;
  const needs = siteMenuNeeds(document);
  const pages = await deps.unitOfWork.run<
    Pick<MenuLinkFacts, 'publishedInfoPages' | 'liveLandingPages'>,
    never
  >(
    market,
    async () =>
      ok({
        publishedInfoPages: new Set(
          needs.infoPages.length === 0
            ? []
            : await deps.pages.publishedSystemKeys(market, needs.infoPages),
        ),
        liveLandingPages: new Set(
          needs.landingPages.length === 0
            ? []
            : (
                await deps.pages.liveLandingSlugs(market, needs.landingPages, deps.clock.now())
              ).keys(),
        ),
      }),
    { readOnly: true },
  );
  if (!pages.ok) throw new Error('storefront.site-menu-pages');
  const [categories, products] = await Promise.all([
    needs.categories ? deps.menuTargets.categories(context) : [],
    needs.products.length > 0
      ? deps.menuTargets.publishedProducts(context, needs.products)
      : new Set<string>(),
  ]);
  return {
    ...pages.value,
    categories: categories === null ? null : new Map(categories.map((row) => [row.id, row])),
    products,
  };
}

/** One menu for its editor: draft, what is published, link status and the history. */
export async function viewSiteMenu(
  deps: SiteMenuDependencies,
  context: CallContext,
  menuInput: unknown,
): Promise<Result<SiteMenuAdminView, SiteMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const menu = menuOf(menuInput);
  if (menu === null) return err({ code: 'storefront.site-menu-not-found' });
  try {
    const read = await deps.unitOfWork.run<History, never>(
      context.market,
      // One more than shown is read, so the oldest shown has a "before".
      async () => ok(await historyOf(deps, context.market, menu, SITE_MENU_VERSIONS_SHOWN + 1)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const history = read.value;
    const { latest, published } = history;
    const document = workingCopy(menu, history);
    const live = readable(published);
    const defaults = DEFAULT_SITE_MENUS[menu];
    const [facts, names] = await Promise.all([
      linkFacts(deps, context, document),
      namesOf(deps, context, [
        ...(latest === null ? [] : [latest.changedBy]),
        ...published.map((record) => record.changedBy),
      ]),
    ]);
    return ok({
      menu,
      open: deps.openMenus.has(menu),
      status: statusOf(history),
      version: latest?.version ?? 0,
      hasDraftChanges: latest?.kind === 'draft',
      draft: {
        document,
        changedAt: latest?.changedAt ?? null,
        changedBy: latest === null ? null : names(latest.changedBy),
      },
      published:
        live === null
          ? null
          : { version: live.version, document: live.document!, publishedAt: live.changedAt },
      linkStatus: Object.fromEntries(
        siteMenuEntries(document).map(({ id, target }) => [id, siteMenuLinkStatus(target, facts)]),
      ),
      blockedFields: blockedPaths(
        siteMenuTextsByPath(document),
        deps.blockedWords.termsFor(context.market),
      ),
      versions: published.slice(0, SITE_MENU_VERSIONS_SHOWN).map((record, index) => ({
        version: record.version,
        publishedAt: record.changedAt,
        publishedBy: names(record.changedBy),
        restoredFrom: record.restoredFrom,
        changes: siteMenuChanges(
          published[index + 1]?.document ?? defaults,
          record.document ?? defaults,
        ),
      })),
      defaults,
      choices: {
        itemTypes: MENU_ITEM_TYPES,
        itemTypeOf: MENU_ITEM_TYPE_OF,
        limits: SITE_MENU_LIMITS,
      },
    });
  } catch (error) {
    return failed(error, 'storefront.site-menu-view.failed', context);
  }
}

// ---- changing -------------------------------------------------------------------------------

interface NextVersion {
  readonly record: Pick<NewSiteMenuVersion, 'kind' | 'document' | 'restoredFrom'>;
  readonly entry: (version: number) => AuditEntry;
}

type Change = (history: History) => Promise<Result<NextVersion | 'unchanged', SiteMenuFailure>>;

/**
 * Runs one change of a menu in a short write unit, from the version the screen was loaded from,
 * then answers the admin view. The first change of a menu stores its converted versions first; a
 * refusal rolls all of it back.
 */
async function change(
  deps: SiteMenuDependencies,
  context: CallContext,
  menu: SiteMenu,
  expected: number,
  msg: string,
  body: Change,
): Promise<Result<SiteMenuAdminView, SiteMenuFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  try {
    const result = await deps.unitOfWork.run<null, SiteMenuFailure>(market, async () => {
      const history = await historyOf(deps, market, menu, PUBLISHED_LOOKBACK);
      const current = history.latest?.version ?? 0;
      if (current !== expected) return err({ code: 'storefront.conflict' });
      const next = await body(history);
      if (!next.ok) return next;
      if (next.value === 'unchanged') return ok(null);
      const version = current + 1;
      const rows: readonly NewSiteMenuVersion[] = [
        ...history.unsaved,
        { ...next.value.record, version, changedAt: now, changedBy: admin.accountId },
      ];
      for (const row of rows) {
        if (!(await deps.siteMenus.append(market, menu, row))) {
          return err({ code: 'storefront.conflict' });
        }
      }
      await deps.audit.record(context, next.value.entry(version));
      // What buyers read changed: its words go to translation (storefront's own subscriber).
      if (next.value.record.kind === 'published') {
        await deps.outbox.append(context, [siteMenuTextsChanged(market, menu, version, now)]);
      }
      return ok(null);
    });
    if (!result.ok) return result;
  } catch (error) {
    return failed(error, msg, context);
  }
  return viewSiteMenu(deps, context, menu);
}

/** The menu a write names, when its writes are open. */
function openMenu(deps: SiteMenuDependencies, raw: unknown): Result<SiteMenu, SiteMenuFailure> {
  const menu = menuOf(raw);
  if (menu === null) return err({ code: 'storefront.site-menu-not-found' });
  return deps.openMenus.has(menu) ? ok(menu) : err({ code: 'storefront.site-menu-not-open' });
}

const versionOf = (record: SiteMenuVersionRecord | null): number => record?.version ?? 0;

/**
 * An editor saves the whole menu as the draft (`{ expectedVersion, document }`). Buyers see
 * nothing until it is published. The same document again changes nothing. Audited.
 */
export async function saveSiteMenuDraft(
  deps: SiteMenuDependencies,
  context: CallContext,
  menuInput: unknown,
  input: unknown,
): Promise<Result<SiteMenuAdminView, SiteMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const opened = openMenu(deps, menuInput);
  if (!opened.ok) return opened;
  const menu = opened.value;
  const closed = closedInput(input, ['expectedVersion', 'document']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  const document = parseSiteMenu(fields, 'document', menu, closed['document']);
  if (fields.length > 0 || document === null || expected === null) {
    return err({ code: 'validation.failed', fields });
  }
  return change(deps, context, menu, expected, 'storefront.site-menu-save.failed', (history) => {
    const { latest } = history;
    // A damaged newest row is replaced also by the document the screen shows in its place.
    const before = latest === null ? DEFAULT_SITE_MENUS[menu] : latest.document;
    if (before !== null && sameSiteMenu(before, document)) return Promise.resolve(ok('unchanged'));
    return Promise.resolve(
      ok({
        record: { kind: 'draft', document, restoredFrom: null },
        entry: (version) =>
          StorefrontSiteMenuDraftSaved.entry(menu, {
            before: { version: versionOf(latest) },
            after: { version, entryCount: siteMenuEntries(document).length },
          }),
      }),
    );
  });
}

/**
 * A platform admin publishes the draft (`{ expectedVersion }`: the version they reviewed). An
 * entry that is not live is no reason to refuse: buyers do not get it until it is. A left menu
 * with no live entry is published too; the site then shows its default links. Audited.
 */
export async function publishSiteMenu(
  deps: SiteMenuDependencies,
  context: CallContext,
  menuInput: unknown,
  input: unknown,
): Promise<Result<SiteMenuAdminView, SiteMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const opened = openMenu(deps, menuInput);
  if (!opened.ok) return opened;
  const menu = opened.value;
  const closed = closedInput(input, ['expectedVersion']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  if (fields.length > 0 || expected === null) return err({ code: 'validation.failed', fields });
  return change(deps, context, menu, expected, 'storefront.site-menu-publish.failed', (history) => {
    const { latest, published } = history;
    if (latest === null || latest.kind !== 'draft' || latest.document === null) {
      return Promise.resolve(err({ code: 'storefront.nothing-to-publish' }));
    }
    const { document, restoredFrom } = latest;
    return Promise.resolve(
      ok({
        record: { kind: 'published', document, restoredFrom },
        entry: (version) =>
          StorefrontSiteMenuPublished.entry(menu, {
            before: { version: versionOf(published[0] ?? null) },
            after: { version, entryCount: siteMenuEntries(document).length },
          }),
      }),
    );
  });
}

/**
 * An editor copies an earlier published version into the draft (`{ expectedVersion, version }`);
 * buyers see nothing until it is published. Audited.
 */
export async function restoreSiteMenuVersion(
  deps: SiteMenuDependencies,
  context: CallContext,
  menuInput: unknown,
  input: unknown,
): Promise<Result<SiteMenuAdminView, SiteMenuFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const opened = openMenu(deps, menuInput);
  if (!opened.ok) return opened;
  const menu = opened.value;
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
  return change(
    deps,
    context,
    menu,
    expected,
    'storefront.site-menu-restore.failed',
    async ({ latest, unsaved }) => {
      const record: SiteMenuVersionRecord | null =
        unsaved.find((row) => row.version === source) ??
        (await deps.siteMenus.find(context.market, menu, source));
      if (record === null || record.kind !== 'published' || record.document === null) {
        return err({ code: 'storefront.version-not-found' });
      }
      return ok({
        record: { kind: 'draft', document: record.document, restoredFrom: source },
        entry: (version) =>
          StorefrontSiteMenuRestored.entry(menu, {
            before: { version: versionOf(latest) },
            after: { version, from: source },
          }),
      });
    },
  );
}
