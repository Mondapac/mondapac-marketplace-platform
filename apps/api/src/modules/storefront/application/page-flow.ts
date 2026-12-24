import { createHash } from 'node:crypto';
import { err, ok, parseId, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  StorefrontDraftChanged,
  StorefrontLayoutConverted,
  StorefrontPageArchived,
  StorefrontPageCreated,
  StorefrontPageDeleted,
  StorefrontPagePublished,
  StorefrontPageUpdated,
} from '../domain/audit';
import type { Problems } from '../domain/fields';
import { diffVersions, type VersionChanges, type VersionContent } from '../domain/version-changes';
import { moduleFields, MODULE_KEYS, type ModuleKey } from '../domain/modules';
import {
  parseArchive,
  parseDynamicSettings,
  parseNewPage,
  parseNewPageParts,
  parseStoredSettings,
  parseSystemSettings,
  storedSettings,
  type Linked,
  type PageStart,
  type PendingSettings,
  type Seo,
} from '../domain/page-settings';
import {
  addPlacement,
  defaultPlacements,
  placeholderProblems,
  placementCount,
  placementsFrom,
  publishProblems,
  removePlacement,
  reorderPlacements,
  sizeProblems,
  storedPlacements,
  updatePlacement,
  type AddInput,
  type PlacementFailure,
  type Placements,
} from '../domain/placements';
import {
  isLegalPage,
  NAVIGATION_KEY,
  SYSTEM_PAGE_LIST,
  SYSTEM_PAGES,
  TEMPLATES,
  templateOf,
  type EditLevel,
  type SlotDefinition,
  type TemplateDefinition,
} from '../domain/templates';
import {
  ARRANGEMENTS,
  arrangementContent,
  arrangementOf,
  copyContent,
  type StartContent,
} from '../domain/page-starts';
import type { PageRecord, Stamp, VersionRecord } from './ports/page.repository';
import type { ScheduleRecord } from './ports/page-schedule.repository';
import { localTimeOf } from '../domain/page-schedule';
import { blockedPaths, textsOf } from './blocked-fields';
import type { StorefrontDependencies } from './storefront-dependencies';
import { STOREFRONT_LEGAL_PAGE_PUBLISH_STEP_UP } from '../contracts/step-up';
import { isActingAs } from './seo-flow';
import { translationPrefixOf } from './page-translation-flow';
import {
  StorefrontInfoPagePublishedEvent,
  StorefrontSiteMenuTextsChangedEvent,
} from '../domain/events';
import {
  knownPrograms,
  programsNamedIn,
  publishedPlanProblems,
  savedPlanProblems,
  type KnownPrograms,
} from './page-programs';
import { showsPlans, statesPriceOrRate } from '../domain/plan-modules';
import { referenceProblems, syncReferences } from './page-references';
import { holdsSlider, withHomeSlider } from '../domain/home-slider';
import { homeTopForOldVersion } from './slider/home-top';
import { cancelScheduleInUnit } from './schedule-cancel';
import { moduleImageProblems } from './module-images';
import {
  applyLayout,
  impliedLayout,
  layoutPublishProblems,
  layoutRulesOf,
  layoutTooLarge,
  layoutWithAdded,
  layoutWithout,
  parseTarget,
  readContent,
  sectionCount,
  storedLayout,
  type Layout,
  type LayoutRules,
} from '../domain/layout';

// The admin side of the storefront (content-management analysis 5 to 7): the page list, a page's
// settings, its draft (modules added, changed, switched on or off, removed and reordered inside
// the slots its template allows), publishing, restoring an old version and archiving. A system
// page has no row until its first change; until then buyers see its template's defaults. Every
// change locks the page row first, and is audited.

export type PageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.page-not-found' }
  | { readonly code: 'storefront.version-not-found' }
  | { readonly code: 'storefront.slot-not-found' }
  | { readonly code: 'storefront.placement-not-found' }
  /** A locked system page (checkout, confirmation, account) takes no change. */
  | { readonly code: 'storefront.page-locked' }
  | { readonly code: 'storefront.page-archived' }
  | { readonly code: 'storefront.slot-full' }
  /** The page already holds 8 showcases (design v5, section 6). */
  | { readonly code: 'storefront.page-showcases-full' }
  /** The page already holds 6 sliders. */
  | { readonly code: 'storefront.page-sliders-full' }
  /** The page already holds 40 modules (design v5, section 3). */
  | { readonly code: 'storefront.page-modules-full' }
  /** The page already holds 20 sections. */
  | { readonly code: 'storefront.page-sections-full' }
  /** The draft's layout changed since the layout revision the editor saw (page editor PR 2.1). */
  | { readonly code: 'storefront.layout-changed' }
  /** The module changed since the revision the editor saw. */
  | { readonly code: 'storefront.module-changed' }
  /** The slot order route on a page whose layout is stored: the layout command moves modules. */
  | { readonly code: 'storefront.page-has-layout' }
  /** A page that takes no sections and columns (navigation, locked pages). */
  | { readonly code: 'storefront.layout-not-offered' }
  | { readonly code: 'storefront.slug-taken' }
  /** A saved layout that is not there (or whose template is no longer offered). */
  | { readonly code: 'storefront.page-layout-not-found' }
  /** The Market already holds the most saved layouts (page editor PR 3.1). */
  | { readonly code: 'storefront.page-layouts-full' }
  /** Publish with no draft: there is nothing new to publish. */
  | { readonly code: 'storefront.nothing-to-publish' }
  /** Discard of a draft when the page has no published version to go back to, or no draft. */
  | { readonly code: 'storefront.nothing-to-discard' }
  /** Publish of a draft that changed after the version and time the publisher reviewed. */
  | { readonly code: 'storefront.draft-changed' }
  /** A legal page's draft is published by a second admin, never one who changed it. */
  | { readonly code: 'storefront.page-own-draft' }
  /** A publish now while a schedule waits: the publisher says whether it stays (page editor 4.1). */
  | { readonly code: 'storefront.page-scheduled' }
  /** Delete of a page that was published once: buyers may have seen it, so it is archived instead. */
  | { readonly code: 'storefront.page-published' }
  /** The page already has a schedule (one per page): cancel it first. */
  | { readonly code: 'storefront.page-already-scheduled' }
  /** Legal pages are never scheduled: their second admin and two-step code stay at publish. */
  | { readonly code: 'storefront.page-legal-not-scheduled' }
  /** No such schedule of this page, or it is no longer waiting. */
  | { readonly code: 'storefront.schedule-not-found' }
  /** A legal page's publish spends a fresh two-step code of the publisher. */
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | { readonly code: 'access.unavailable' };

export type PageStatus = 'default' | 'draft' | 'scheduled' | 'published' | 'ended' | 'archived';

export interface PageSummaryView {
  /** null for a system page that was never changed. */
  readonly id: Id<'StorefrontPage'> | null;
  readonly kind: 'system' | 'dynamic';
  readonly systemKey: string | null;
  readonly slug: string | null;
  /** The buyer-site path: a system page's fixed path, or `/l/<slug>`. */
  readonly path: string;
  readonly templateKey: string;
  readonly title: string;
  readonly editLevel: EditLevel;
  /** A legal page (terms, privacy, seller terms): a second admin publishes it. */
  readonly legal: boolean;
  readonly status: PageStatus;
  readonly hasDraft: boolean;
  readonly publishedVersionNo: number | null;
  readonly publishedAt: Temporal.Instant | null;
  readonly updatedAt: Temporal.Instant | null;
}

/** Who last changed a draft or published a version, as an admin may see it. */
export interface VersionActor {
  /** null: a former team member, who cannot be named any more. */
  readonly displayName: string | null;
}

export interface VersionView {
  readonly id: Id<'StorefrontPageVersion'>;
  readonly versionNo: number;
  readonly state: 'draft' | 'published' | 'retired';
  readonly createdAt: Temporal.Instant;
  readonly publishedAt: Temporal.Instant | null;
  /** The name an admin gave the version; null: none. */
  readonly name: string | null;
  /** The account behind `by`: never sent to the browser, resolved by {@link nameVersionAuthors}. */
  readonly byAccountId: Id<'Account'> | null;
  /** Filled by {@link nameVersionAuthors}; null: not named (or nobody recorded). */
  readonly by: VersionActor | null;
  /** The version carries page settings a restore can bring back. */
  readonly hasSettings: boolean;
  /** Nothing older to compare with: its changes list is everything it holds. */
  readonly baseline: boolean;
  /** What it changed compared with the version before it (a draft: with the published one). */
  readonly changes: VersionChanges;
}

/** A module text of a draft that holds a blocked word: where it is, never what it says. */
export interface BlockedPageField {
  readonly slot: string;
  readonly placementId: string;
  readonly module: string;
  /** The setting's path inside the module, such as `title` or `items.0.question`. */
  readonly path: string;
}

/** The draft's module texts with a blocked word (a warning only; owner decision Q2). */
export function blockedPageFields(
  placements: Placements,
  terms: readonly string[],
): readonly BlockedPageField[] {
  if (terms.length === 0) return [];
  return Object.entries(placements).flatMap(([slot, list]) =>
    list.flatMap((entry) =>
      blockedPaths(textsOf(entry.config), terms).map((path) => ({
        slot,
        placementId: entry.id,
        module: entry.module,
        path,
      })),
    ),
  );
}

/**
 * The draft's texts that state a price or a percentage, on a page that shows plans: the number
 * does not follow the plan when it changes (a warning only; membership plan section 13).
 */
export function pricePageFields(
  templateKey: string,
  placements: Placements,
): readonly BlockedPageField[] {
  if (!showsPlans(templateKey, placements)) return [];
  return Object.entries(placements).flatMap(([slot, list]) =>
    list.flatMap((entry) =>
      Object.entries(textsOf(entry.config))
        .filter(([, text]) => statesPriceOrRate(text))
        .map(([path]) => ({ slot, placementId: entry.id, module: entry.module, path })),
    ),
  );
}

export interface PageDetailView extends PageSummaryView {
  readonly seo: Seo;
  readonly linked: Linked | null;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly archivedRedirect: string | null;
  readonly slots: readonly SlotDefinition[];
  /**
   * The draft, or (no draft) what a new draft would start from. `settings`: the settings the
   * draft puts on the page when it is published (null: it leaves them as they are); the page's
   * own settings above are the ones buyers see.
   */
  readonly draft: {
    readonly versionNo: number | null;
    /** In layout order; each module carries its `revision`. */
    readonly placements: Placements;
    /**
     * Sections and columns: the stored layout, or (`layoutStored` false) the implied one, each
     * module its own one-column section whose id is the placement id. null: the page takes none.
     */
    readonly layout: Layout | null;
    readonly layoutStored: boolean;
    /** Sent back by the layout command and the module routes; a stale one is refused (409). */
    readonly layoutRevision: number;
    readonly settings: PendingSettings | null;
    readonly updatedAt: Temporal.Instant | null;
    /** Whether the reader changed this draft (on a legal page they may then not publish it). */
    readonly editedByYou: boolean;
  };
  readonly published: {
    readonly versionNo: number;
    readonly placements: Placements;
    /** The stored layout only; null: one column. */
    readonly layout: Layout | null;
  } | null;
  /** What the page's layout may hold; null: it takes no layout. */
  readonly layoutRules: LayoutRules | null;
  /** The draft's module texts with a blocked word: a warning, the draft is saved all the same. */
  readonly blockedFields: readonly BlockedPageField[];
  /** The draft's module texts with a price or a percentage, on a page that shows plans: a warning. */
  readonly priceFields: readonly BlockedPageField[];
  /** Newest first, at most {@link MAX_VERSIONS_SHOWN}. */
  readonly versions: readonly VersionView[];
  /** The page's active schedule (page editor PR 4.1); null: none. */
  readonly schedule: ScheduleView | null;
}

/** A page's active schedule as the editor shows it (page editor PR 4.1). */
export interface ScheduleView {
  readonly id: Id<'StorefrontPageSchedule'>;
  /** `scheduled`: waits to publish; `live`: published, its automatic return waits. */
  readonly state: 'scheduled' | 'live';
  readonly publishAt: Temporal.Instant;
  readonly revertAt: Temporal.Instant | null;
  /** The Market's zone and the two times in it, as the dialog shows and takes them. */
  readonly timeZone: string;
  readonly publishAtLocal: string;
  readonly revertAtLocal: string | null;
  /** The draft number that was frozen. */
  readonly versionNo: number;
  /** The draft was changed after it was frozen: those changes are not part of the schedule. */
  readonly draftChangedSince: boolean;
  readonly showcaseIds: readonly string[];
  readonly createdAt: Temporal.Instant;
}

export interface CatalogueView {
  readonly templates: readonly {
    readonly key: string;
    readonly scope: 'dynamic' | 'system';
    readonly linkable: readonly string[];
    readonly slots: readonly SlotDefinition[];
  }[];
  readonly modules: readonly { readonly key: ModuleKey; readonly fields: readonly string[] }[];
  readonly systemPages: readonly {
    readonly key: string;
    readonly templateKey: string;
    readonly editLevel: EditLevel;
    readonly path: string;
    readonly legal: boolean;
  }[];
  /** The ready arrangements a new page may start from (page editor PR 3.1). */
  readonly arrangements: readonly { readonly key: string; readonly templateKey: string }[];
}

export const MAX_PAGES_LISTED = 500;
export const MAX_VERSIONS_SHOWN = 50;

type Admin = { readonly accountId: Id<'Account'> };

export function adminOf(context: CallContext): Admin | null {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'admin' ? actor : null;
}

const invalid = (path: string, code = 'format'): PageFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

/**
 * Every admin who changed a draft: its editors list, and its creator and last editor (a draft saved
 * before the list existed knows only those two).
 */
export const editorsOf = (draft: VersionRecord): readonly Id<'Account'>[] => [
  ...new Set([draft.createdBy, draft.updatedBy, ...draft.editedBy]),
];

/** A page reference of the admin routes: a page id, or the key of a system page. */
export type PageRef =
  | { readonly kind: 'id'; readonly id: Id<'StorefrontPage'> }
  | { readonly kind: 'system'; readonly key: string };

export function pageRefOf(value: unknown): PageRef | null {
  if (typeof value !== 'string') return null;
  if (SYSTEM_PAGES.has(value)) return { kind: 'system', key: value };
  const parsed = parseId<'StorefrontPage'>(value);
  return parsed.ok ? { kind: 'id', id: parsed.value } : null;
}

export const pathOf = (page: Pick<PageRecord, 'kind' | 'systemKey' | 'slug'>): string =>
  page.kind === 'dynamic'
    ? `/l/${page.slug}`
    : (SYSTEM_PAGES.get(page.systemKey ?? '')?.path ?? '/');

function statusOf(
  page: PageRecord | null,
  publishedVersionNo: number | null,
  now: Temporal.Instant,
): PageStatus {
  if (page === null || page.kind === 'system')
    return publishedVersionNo === null ? 'default' : 'published';
  if (page.archivedAt !== null) return 'archived';
  if (publishedVersionNo === null) return 'draft';
  if (page.startsAt !== null && Temporal.Instant.compare(now, page.startsAt) < 0)
    return 'scheduled';
  if (page.endsAt !== null && Temporal.Instant.compare(now, page.endsAt) >= 0) return 'ended';
  return 'published';
}

export const editLevelOf = (page: Pick<PageRecord, 'kind' | 'systemKey'>): EditLevel =>
  page.kind === 'dynamic'
    ? 'full'
    : (SYSTEM_PAGES.get(page.systemKey ?? '')?.editLevel ?? 'locked');

/** A system page that has no row yet, as the list and the detail show it. */
function virtualSystemPage(key: string): Omit<PageSummaryView, 'status' | 'hasDraft'> {
  const definition = SYSTEM_PAGES.get(key)!;
  return {
    id: null,
    kind: 'system',
    systemKey: key,
    slug: null,
    path: definition.path,
    templateKey: definition.templateKey,
    title: key,
    editLevel: definition.editLevel,
    legal: definition.legal,
    publishedVersionNo: null,
    publishedAt: null,
    updatedAt: null,
  };
}

function summaryOf(
  page: PageRecord,
  summary: {
    draftVersionNo: number | null;
    publishedVersionNo: number | null;
    publishedAt: Temporal.Instant | null;
  },
  now: Temporal.Instant,
): PageSummaryView {
  return {
    id: page.id,
    kind: page.kind,
    systemKey: page.systemKey,
    slug: page.slug,
    path: pathOf(page),
    templateKey: page.templateKey,
    title: page.title,
    editLevel: editLevelOf(page),
    legal: isLegalPage(page),
    status: statusOf(page, summary.publishedVersionNo, now),
    hasDraft: summary.draftVersionNo !== null,
    publishedVersionNo: summary.publishedVersionNo,
    publishedAt: summary.publishedAt,
    updatedAt: page.updatedAt,
  };
}

/** The templates, modules and system pages, for the admin editor. Code only. */
export function viewCatalogue(context: CallContext): Result<CatalogueView, PageFailure> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  return ok({
    templates: [...TEMPLATES.values()].map((template) => ({
      key: template.key,
      scope: template.scope,
      linkable: template.linkable,
      slots: template.slots,
    })),
    modules: MODULE_KEYS.map((key) => ({ key, fields: moduleFields(key) })),
    systemPages: SYSTEM_PAGE_LIST.map((page) => ({ ...page })),
    arrangements: ARRANGEMENTS.map(({ key, templateKey }) => ({ key, templateKey })),
  });
}

/** Every system page (changed or not) and every dynamic page of the Market. */
export async function listPages(
  deps: StorefrontDependencies,
  context: CallContext,
): Promise<Result<readonly PageSummaryView[], PageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<readonly PageSummaryView[], PageFailure>(
    context.market,
    async () => ok(await pageSummaries(deps, context.market)),
    { readOnly: true },
  );
}

/** Every page of the Market with its status, read inside the caller's unit. */
export async function pageSummaries(
  deps: Pick<StorefrontDependencies, 'pages' | 'clock'>,
  market: MarketContext,
): Promise<readonly PageSummaryView[]> {
  const now = deps.clock.now();
  const rows = await deps.pages.listPages(market, MAX_PAGES_LISTED);
  const summaries = new Map(
    (await deps.pages.summaries(market)).map((entry) => [entry.pageId, entry]),
  );
  const none = { draftVersionNo: null, publishedVersionNo: null, publishedAt: null };
  const systemRows = new Map(
    rows.filter((row) => row.kind === 'system').map((row) => [row.systemKey, row]),
  );
  const system = SYSTEM_PAGE_LIST.map((definition) => {
    const row = systemRows.get(definition.key);
    return row === undefined
      ? { ...virtualSystemPage(definition.key), status: 'default' as const, hasDraft: false }
      : summaryOf(row, summaries.get(row.id) ?? none, now);
  });
  const dynamic = rows
    .filter((row) => row.kind === 'dynamic')
    .map((row) => summaryOf(row, summaries.get(row.id) ?? none, now));
  return [...system, ...dynamic];
}

/** The landing pages among these ids with their status, read inside the caller's unit. */
export async function landingPageSummaries(
  deps: Pick<StorefrontDependencies, 'pages' | 'clock'>,
  market: MarketContext,
  ids: readonly Id<'StorefrontPage'>[],
): Promise<readonly PageSummaryView[]> {
  if (ids.length === 0) return [];
  const now = deps.clock.now();
  const rows = await deps.pages.pagesByIds(market, ids);
  const summaries = new Map(
    (await deps.pages.summaries(market, ids)).map((entry) => [entry.pageId, entry]),
  );
  const none = { draftVersionNo: null, publishedVersionNo: null, publishedAt: null };
  return rows
    .filter((row) => row.kind === 'dynamic')
    .map((row) => summaryOf(row, summaries.get(row.id) ?? none, now));
}

/**
 * The version list with what each version changed: a draft against the published version, every
 * other against the next older one that buyers saw (the oldest listed against nothing).
 */
function versionViews(
  template: TemplateDefinition,
  legal: boolean,
  versions: readonly VersionRecord[],
): VersionView[] {
  const content = new Map<string, VersionContent>();
  const contentOf = (version: VersionRecord): VersionContent => {
    let cached = content.get(version.id);
    if (cached === undefined) {
      const read = readContent(template, version, legal);
      cached = { placements: read.placements, layout: read.layout };
      content.set(version.id, cached);
    }
    return cached;
  };
  const seen = versions.filter((version) => version.state !== 'draft');
  return versions.map((version) => {
    const previous =
      version.state === 'draft'
        ? (seen.find((other) => other.state === 'published') ?? null)
        : (seen[seen.findIndex((other) => other.id === version.id) + 1] ?? null);
    return {
      id: version.id,
      versionNo: version.versionNo,
      state: version.state as VersionView['state'],
      createdAt: version.createdAt,
      publishedAt: version.publishedAt,
      name: version.name,
      byAccountId: version.state === 'draft' ? version.updatedBy : version.publishedBy,
      by: null,
      hasSettings: version.settings !== null && version.settings !== undefined,
      baseline: previous === null,
      changes: diffVersions(
        previous === null ? null : contentOf(previous),
        contentOf(version),
        // The settings the version before it last set, however far back.
        seen.find((other) => other.versionNo < version.versionNo && other.settings != null)
          ?.settings ?? null,
        version.settings,
      ),
    };
  });
}

/** The detail of a page as it now stands, read inside the caller's unit. */
export async function detailOf(
  deps: StorefrontDependencies,
  context: CallContext,
  ref: PageRef,
): Promise<PageDetailView | null> {
  const market = context.market;
  const now = deps.clock.now();
  const reader = adminOf(context)?.accountId ?? null;
  const page =
    ref.kind === 'id'
      ? await deps.pages.findPage(market, ref.id)
      : await deps.pages.findSystemPage(market, ref.key);
  if (page === null) {
    if (ref.kind === 'id') return null;
    const definition = SYSTEM_PAGES.get(ref.key)!;
    const template = templateOf(definition.templateKey);
    const rules = layoutRulesOf(template, definition.legal);
    const starting = startingPlacements(deps, context, template, {
      id: null,
      systemKey: ref.key,
      title: ref.key,
    });
    return {
      ...virtualSystemPage(ref.key),
      status: 'default',
      hasDraft: false,
      seo: {},
      linked: null,
      startsAt: null,
      endsAt: null,
      archivedRedirect: null,
      slots: template.slots,
      draft: {
        versionNo: null,
        placements: starting,
        layout: rules === null ? null : impliedLayout(template, starting, definition.legal),
        layoutStored: false,
        layoutRevision: 1,
        settings: null,
        updatedAt: null,
        editedByYou: false,
      },
      published: null,
      layoutRules: rules,
      blockedFields: [],
      priceFields: [],
      versions: [],
      schedule: null,
    };
  }
  const template = templateOf(page.templateKey);
  const versions = await deps.pages.versions(market, page.id, MAX_VERSIONS_SHOWN);
  const draft =
    versions.find((v) => v.state === 'draft') ?? (await deps.pages.findDraft(market, page.id));
  const published =
    versions.find((v) => v.state === 'published') ??
    (await deps.pages.findPublished(market, page.id));
  const legal = isLegalPage(page);
  const rules = layoutRulesOf(template, legal);
  const base = published !== null ? readContent(template, published, legal) : null;
  const current = draft !== null ? readContent(template, draft, legal) : null;
  const draftPlacements = current?.placements ?? null;
  const starting =
    current !== null || base !== null ? null : startingPlacements(deps, context, template, page);
  const shownContent = current ?? base;
  const draftView = shownContent?.placements ?? starting!;
  const draftLayout =
    rules === null ? null : (shownContent?.layout ?? impliedLayout(template, draftView, legal));
  return {
    ...summaryOf(
      page,
      {
        draftVersionNo: draft?.versionNo ?? null,
        publishedVersionNo: published?.versionNo ?? null,
        publishedAt: published?.publishedAt ?? null,
      },
      now,
    ),
    seo: page.seo,
    linked: page.linked,
    startsAt: page.startsAt,
    endsAt: page.endsAt,
    archivedRedirect: page.archivedRedirect,
    slots: template.slots,
    draft:
      draft !== null
        ? {
            versionNo: draft.versionNo,
            placements: draftView,
            layout: draftLayout,
            layoutStored: current?.layout != null,
            layoutRevision: draft.layoutRevision,
            settings: parseStoredSettings(draft.settings, page),
            updatedAt: draft.updatedAt,
            editedByYou: reader !== null && editorsOf(draft).includes(reader),
          }
        : {
            versionNo: null,
            placements: draftView,
            layout: draftLayout,
            layoutStored: base?.layout != null,
            // The revision the draft will start at, so the first change from this view matches.
            layoutRevision: await firstLayoutRevision(deps, context, page.id),
            settings: null,
            updatedAt: null,
            editedByYou: false,
          },
    published:
      published !== null && base !== null
        ? { versionNo: published.versionNo, placements: base.placements, layout: base.layout }
        : null,
    layoutRules: rules,
    // Only a saved draft is warned about; the template's own defaults are code texts.
    blockedFields:
      draftPlacements === null
        ? []
        : blockedPageFields(draftPlacements, deps.blockedWords.termsFor(market)),
    priceFields: draftPlacements === null ? [] : pricePageFields(template.key, draftPlacements),
    versions: versionViews(template, legal, versions),
    schedule: scheduleView(await deps.schedules?.findActive(market, page.id), draft),
  };
}

function scheduleView(
  schedule: ScheduleRecord | null | undefined,
  draft: VersionRecord | null,
): ScheduleView | null {
  if (schedule == null || (schedule.state !== 'scheduled' && schedule.state !== 'live')) {
    return null;
  }
  return {
    id: schedule.id,
    state: schedule.state,
    publishAt: schedule.publishAt,
    revertAt: schedule.revertAt,
    timeZone: schedule.timeZone,
    publishAtLocal: localTimeOf(schedule.publishAt, schedule.timeZone),
    revertAtLocal:
      schedule.revertAt === null ? null : localTimeOf(schedule.revertAt, schedule.timeZone),
    versionNo: schedule.sourceVersionNo,
    draftChangedSince:
      schedule.state === 'scheduled' &&
      draft !== null &&
      (draft.id !== schedule.sourceVersionId || !draft.updatedAt.equals(schedule.sourceUpdatedAt)),
    showcaseIds: schedule.showcases.map((one) => one.id),
    createdAt: schedule.createdAt,
  };
}

/** A page's detail: settings, slots, draft, published version and version list. */
export async function viewPage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown },
  navigation = false,
): Promise<Result<PageDetailView, PageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null || isNavigation(ref) !== navigation)
    return err({ code: 'storefront.page-not-found' });
  const result = await deps.unitOfWork.run<PageDetailView, PageFailure>(
    context.market,
    async () => {
      const detail = await detailOf(deps, context, ref);
      if (detail === null || (detail.systemKey === NAVIGATION_KEY) !== navigation) {
        return err({ code: 'storefront.page-not-found' } as const);
      }
      return ok(detail);
    },
    { readOnly: true },
  );
  return result.ok ? ok(await nameVersionAuthors(deps, context, result.value)) : result;
}

/**
 * Names who last changed a draft or published each version, through identity's change-actors rule
 * and outside any unit (the account ids never leave the server). When identity cannot answer the
 * versions stay unnamed: the tab still opens.
 */
export async function nameVersionAuthors(
  deps: StorefrontDependencies,
  context: CallContext,
  detail: PageDetailView,
): Promise<PageDetailView> {
  const ids = [
    ...new Set(
      detail.versions.flatMap((version) =>
        version.byAccountId === null ? [] : [version.byAccountId],
      ),
    ),
  ];
  if (deps.actors === undefined || ids.length === 0) return detail;
  let labels: Awaited<ReturnType<NonNullable<StorefrontDependencies['actors']>['labelsOf']>>;
  try {
    labels = await deps.actors.labelsOf(context, ids);
  } catch {
    return detail;
  }
  return {
    ...detail,
    versions: detail.versions.map((version) => {
      if (version.byAccountId === null) return version;
      const label = labels.get(version.byAccountId);
      return {
        ...version,
        by: { displayName: label?.kind === 'member' ? label.displayName : null },
      };
    }),
  };
}

export const isNavigation = (ref: PageRef): boolean =>
  ref.kind === 'system' && ref.key === NAVIGATION_KEY;

/**
 * Locks the referenced page, creating a system page's row on its first change (audited). Refuses
 * a locked or archived page, and keeps the navigation to its own use cases.
 */
export async function lockForChange(
  deps: StorefrontDependencies,
  context: CallContext,
  ref: PageRef,
  stamp: Stamp,
  navigation: boolean,
): Promise<
  | { readonly ok: true; readonly page: PageRecord }
  | { readonly ok: false; readonly error: PageFailure }
> {
  const market = context.market;
  let page =
    ref.kind === 'id'
      ? await deps.pages.lockPage(market, ref.id)
      : await deps.pages.findSystemPage(market, ref.key);
  if (page === null && ref.kind === 'system') {
    const definition = SYSTEM_PAGES.get(ref.key)!;
    if (definition.editLevel === 'locked')
      return { ok: false, error: { code: 'storefront.page-locked' } };
    const created: PageRecord = {
      id: deps.ids.next<'StorefrontPage'>(),
      kind: 'system',
      systemKey: ref.key,
      slug: null,
      templateKey: definition.templateKey,
      title: ref.key,
      seo: {},
      linked: null,
      startsAt: null,
      endsAt: null,
      archivedAt: null,
      archivedRedirect: null,
      createdAt: stamp.at,
      updatedAt: stamp.at,
    };
    // A concurrent first edit may insert the row first: this edit then goes onto that row.
    if (await deps.pages.insertSystemPageIfAbsent(market, created, stamp.by)) {
      await deps.audit.record(
        context,
        StorefrontPageCreated.entry(created.id, {
          after: { template: created.templateKey, linkedType: null, start: null },
        }),
      );
    }
    const row = await deps.pages.findSystemPage(market, ref.key);
    page = row === null ? null : await deps.pages.lockPage(market, row.id);
  } else if (page !== null && ref.kind === 'system') {
    page = await deps.pages.lockPage(market, page.id);
  }
  if (page === null) return { ok: false, error: { code: 'storefront.page-not-found' } };
  if ((page.systemKey === NAVIGATION_KEY) !== navigation) {
    return { ok: false, error: { code: 'storefront.page-not-found' } };
  }
  if (editLevelOf(page) === 'locked')
    return { ok: false, error: { code: 'storefront.page-locked' } };
  if (page.archivedAt !== null) return { ok: false, error: { code: 'storefront.page-archived' } };
  return { ok: true, page };
}

/**
 * The id of the `n`th starting module of a page: a version 7 UUID made from its place alone. Its
 * time part is zero on purpose, so the id depends only on the Market, the page and `n`.
 */
function startingPlacementId(marketId: string, pageKey: string, n: number): string {
  const hash = createHash('sha256').update(`${marketId}/${pageKey}/${n}`, 'utf8').digest();
  return uuidV7(0, new Uint8Array(hash.subarray(0, 10)));
}

/**
 * A page's first draft: the Market's starting text of a system page when it has one (footer pages
 * phase 1: the legal drafts), else the template's defaults. Only admins read it; buyers see a page
 * only once it is published.
 *
 * The ids are the same on every call: the editor sees them before any draft is stored, and its
 * first change (a layout, a module's settings) names them.
 */
function startingPlacements(
  deps: StorefrontDependencies,
  context: CallContext,
  template: TemplateDefinition,
  page: {
    readonly id: string | null;
    readonly systemKey: string | null;
    readonly title: string;
  },
): Placements {
  let n = 0;
  const nextId = () =>
    startingPlacementId(
      context.market.marketId,
      page.systemKey ?? page.id ?? template.key,
      (n += 1),
    );
  const seed =
    page.systemKey === null
      ? null
      : (deps.pageSeeds?.forPage(context.market, page.systemKey) ?? null);
  return seed === null
    ? defaultPlacements(template, page, nextId)
    : placementsFrom(template, seed, nextId);
}

/**
 * The layout revision a new draft of the page starts at: above every revision any earlier
 * version reached, so an editor still holding a revision from an earlier draft gets 409.
 */
async function firstLayoutRevision(
  deps: StorefrontDependencies,
  context: CallContext,
  pageId: Id<'StorefrontPage'>,
): Promise<number> {
  return (await deps.pages.lastLayoutRevision(context.market, pageId)) + 1;
}

/** The page's draft, created from the published version (or its starting text) if none. */
async function draftOf(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  template: TemplateDefinition,
  stamp: Stamp,
  start?: StartContent,
): Promise<{
  readonly draft: VersionRecord;
  readonly placements: Placements;
  readonly layout: Layout | null;
}> {
  const market = context.market;
  const legal = isLegalPage(page);
  const existing = await deps.pages.findDraft(market, page.id);
  if (existing !== null) {
    const content = readContent(template, existing, legal);
    return { draft: existing, placements: content.placements, layout: content.layout };
  }
  // A new draft copies the published version: its modules and its layout.
  const published = await deps.pages.findPublished(market, page.id);
  const content = published !== null ? readContent(template, published, legal) : null;
  const placements =
    content?.placements ?? start?.placements ?? startingPlacements(deps, context, template, page);
  const layout = content?.layout ?? (content === null ? (start?.layout ?? null) : null);
  const id = deps.ids.next<'StorefrontPageVersion'>();
  const versionNo = (await deps.pages.lastVersionNo(market, page.id)) + 1;
  const layoutRevision = await firstLayoutRevision(deps, context, page.id);
  const stored = storedPlacements(placements);
  const keptLayout = layout === null ? null : storedLayout(layout);
  await deps.pages.insertDraft(
    market,
    { id, pageId: page.id, versionNo, placements: stored, layout: keptLayout, layoutRevision },
    stamp,
  );
  return {
    layout,
    draft: {
      id,
      pageId: page.id,
      versionNo,
      state: 'draft',
      placements: stored,
      layout: keptLayout,
      layoutRevision,
      settings: null,
      createdAt: stamp.at,
      createdBy: stamp.by,
      updatedAt: stamp.at,
      updatedBy: stamp.by,
      editedBy: [stamp.by],
      publishedAt: null,
      publishedBy: null,
      name: null,
    },
    placements,
  };
}

/** What a draft change sees: the draft's modules and (stored only) its layout, with the rules. */
export interface DraftState {
  readonly template: TemplateDefinition;
  readonly placements: Placements;
  /** The stored layout; null: none yet (one column). */
  readonly layout: Layout | null;
  readonly rules: LayoutRules | null;
  readonly legal: boolean;
  readonly page: PageRecord;
}

type DraftChange = (state: DraftState) =>
  | {
      readonly ok: true;
      readonly value: Placements;
      readonly module?: ModuleKey | null;
      /**
       * The new layout (null: none), when this change arranges modules. Absent: the layout is
       * left as it is; `moves` then says whether modules were added, removed or moved.
       */
      readonly layout?: Layout | null;
      readonly moves?: boolean;
    }
  | { readonly ok: false; readonly error: PlacementFailure | PageFailure };

type Operation = 'add' | 'update' | 'remove' | 'reorder' | 'restore' | 'replace' | 'layout';

/** A layout revision the editor sent: absent (not checked), or a whole number of at least 1. */
function expectedRevision(value: unknown, path: string): number | undefined | PageFailure {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && /^[1-9][0-9]{0,9}$/u.test(value)) return Number(value);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) return value;
  return invalid(path, 'format');
}

/**
 * Runs one change of a page's draft: lock, draft, check the layout revision, change, store,
 * audit, answer the detail. Placements and layout are written in one statement, so they never
 * disagree; adding, removing and moving raise the layout revision, a module's own edit does not.
 */
export async function changeDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  pageInput: unknown,
  operation: Operation,
  change: DraftChange,
  navigation = false,
  options: { readonly layoutRevision?: unknown; readonly requireRevision?: boolean } = {},
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(pageInput);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const expected = expectedRevision(options.layoutRevision, 'layoutRevision');
  if (typeof expected === 'object') return err(expected);
  if (options.requireRevision === true && expected === undefined) {
    return err(invalid('layoutRevision', 'required'));
  }
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, navigation);
    if (!locked.ok) return err(locked.error);
    const template = templateOf(locked.page.templateKey);
    const legal = isLegalPage(locked.page);
    const { draft, placements, layout } = await draftOf(
      deps,
      context,
      locked.page,
      template,
      stamp,
    );
    if (expected !== undefined && expected !== draft.layoutRevision) {
      return err({ code: 'storefront.layout-changed' } as const);
    }
    const changed = change({
      template,
      placements,
      layout,
      rules: layoutRulesOf(template, legal),
      legal,
      page: locked.page,
    });
    if (!changed.ok) return err(changed.error);
    const tooLarge = sizeProblems(changed.value);
    if (changed.layout != null && layoutTooLarge(changed.layout)) {
      tooLarge.push({ path: 'layout', code: 'too-large' });
    }
    if (tooLarge.length > 0) return err({ code: 'validation.failed', fields: tooLarge } as const);
    const references = await referenceProblems(deps, context, template, changed.value, placements);
    if (references.length > 0) {
      return err({ code: 'validation.failed', fields: references } as const);
    }
    const images = await moduleImageProblems(deps, context, changed.value, placements);
    if (images.length > 0) return err({ code: 'validation.failed', fields: images } as const);
    const nextLayout = changed.layout === undefined ? layout : changed.layout;
    const arranged = changed.layout !== undefined || changed.moves === true;
    await deps.pages.updateDraft(
      context.market,
      draft.id,
      storedPlacements(changed.value),
      stamp,
      true,
      arranged
        ? {
            layout: nextLayout === null ? null : storedLayout(nextLayout),
            revision: draft.layoutRevision + 1,
          }
        : undefined,
    );
    await deps.pages.updatePage(context.market, locked.page.id, {}, stamp);
    await syncReferences(deps, context, locked.page, template);
    await deps.audit.record(
      context,
      StorefrontDraftChanged.entry(locked.page.id, {
        after: {
          operation,
          module: changed.module ?? null,
          versionNo: draft.versionNo,
          placementCount: placementCount(changed.value),
        },
      }),
    );
    if (layout === null && nextLayout !== null)
      await converted(deps, context, locked.page, draft, nextLayout);
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

/** The first stored layout of a page's draft is audited (design v5, section 11). */
async function converted(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  draft: VersionRecord,
  layout: Layout,
): Promise<void> {
  await deps.audit.record(
    context,
    StorefrontLayoutConverted.entry(page.id, {
      after: { versionNo: draft.versionNo, sectionCount: sectionCount(layout) },
    }),
  );
}

/** A slot change that keeps a stored layout in step, or leaves the page in one column. */
function arranged(
  state: DraftState,
  placements: Placements,
  layout: Layout,
): { readonly ok: true; readonly value: Placements; readonly layout: Layout } | PageFailure {
  if (state.rules === null) return { code: 'storefront.layout-not-offered' };
  const applied = applyLayout(state.template, state.rules, placements, storedLayout(layout));
  if (!applied.ok) return { code: 'validation.failed', fields: applied.problems };
  return { ok: true, value: applied.placements, layout: applied.layout };
}

const slotKeyOf = (value: unknown): string | null =>
  typeof value === 'string' && /^[a-z][a-z0-9-]{0,39}$/u.test(value) ? value : null;

/**
 * Adds a module to a slot of the page's draft. With a `target` (a section and column of the
 * stored or implied layout) it goes there and the layout is stored; with a stored layout and no
 * target it gets a new one-column section; with neither, the page stays one column.
 */
export async function addModule(
  deps: StorefrontDependencies,
  context: CallContext,
  input: {
    readonly page: unknown;
    readonly slot: unknown;
    readonly body: AddInput & { readonly target?: unknown; readonly layoutRevision?: unknown };
  },
) {
  const slot = slotKeyOf(input?.slot);
  const { target: rawTarget, layoutRevision, ...body } = input?.body ?? ({} as AddInput);
  const problems: Problems = [];
  const target = rawTarget === undefined ? undefined : parseTarget(problems, rawTarget);
  const programs = await programsNamedIn(deps, context, body.config);
  return changeDraft(
    deps,
    context,
    input?.page,
    'add',
    (state) => {
      if (slot === null) return { ok: false, error: { code: 'storefront.slot-not-found' } };
      if (problems.length > 0) {
        return { ok: false, error: { code: 'validation.failed', fields: problems } };
      }
      const id = deps.ids.next<'StorefrontPlacement'>();
      const changed = addPlacement(state.template, state.placements, slot, body, id);
      if (!changed.ok) return changed;
      const module = body.module as ModuleKey;
      const wrong = planRefusal(changed.value, slot, id, programs);
      if (wrong !== null) return wrong;
      if (state.layout === null && target === undefined) {
        return { ...changed, module, moves: true };
      }
      if (state.rules === null)
        return { ok: false, error: { code: 'storefront.layout-not-offered' } };
      const base = state.layout ?? impliedLayout(state.template, state.placements, state.legal);
      if (target === undefined && sectionCount(base) >= state.rules.maxSections) {
        return { ok: false, error: { code: 'storefront.page-sections-full' } };
      }
      const next = layoutWithAdded(
        base,
        slot,
        id,
        {
          ...(target !== undefined && target !== null ? { target } : {}),
          ...(typeof body.position === 'number' ? { position: body.position } : {}),
          sectionId: deps.ids.next<'StorefrontSection'>(),
        },
        state.legal,
      );
      if (!next.ok) {
        return {
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: next.path, code: 'not-found' }] },
        };
      }
      const placed = arranged(state, changed.value, next.layout);
      return 'code' in placed ? { ok: false, error: placed } : { ...placed, module };
    },
    false,
    { layoutRevision },
  );
}

/** The refusal of a module just saved whose program or plans are not ones it may show, or null. */
function planRefusal(
  placements: Placements,
  slot: string,
  placementId: string,
  programs: KnownPrograms,
): { readonly ok: false; readonly error: PageFailure } | null {
  const saved = (placements[slot] ?? []).find((entry) => entry.id === placementId);
  const problems =
    saved === undefined ? [] : savedPlanProblems(saved.module, saved.config, programs);
  return problems.length === 0
    ? null
    : { ok: false, error: { code: 'validation.failed', fields: problems } };
}

/** Changes a module's settings, switches it on or off, or both. */
export async function updateModule(
  deps: StorefrontDependencies,
  context: CallContext,
  input: {
    readonly page: unknown;
    readonly slot: unknown;
    readonly placementId: unknown;
    readonly body: {
      readonly config?: unknown;
      readonly enabled?: unknown;
      /** The module's revision the editor saw; stale: 409 `storefront.module-changed`. */
      readonly revision?: unknown;
    };
  },
) {
  const slot = slotKeyOf(input?.slot);
  const programs = await programsNamedIn(deps, context, input?.body?.config);
  return changeDraft(deps, context, input?.page, 'update', ({ template, placements }) => {
    if (slot === null) return { ok: false, error: { code: 'storefront.slot-not-found' } };
    const changed = updatePlacement(
      template,
      placements,
      slot,
      String(input.placementId),
      input.body,
    );
    if (!changed.ok) return changed;
    // Switching a module on or off names nothing new.
    const wrong =
      input.body.config === undefined
        ? null
        : planRefusal(changed.value, slot, String(input.placementId), programs);
    if (wrong !== null) return wrong;
    const module = (placements[slot] ?? []).find((entry) => entry.id === input.placementId)?.module;
    return { ...changed, module: module ?? null };
  });
}

export function removeModule(
  deps: StorefrontDependencies,
  context: CallContext,
  input: {
    readonly page: unknown;
    readonly slot: unknown;
    readonly placementId: unknown;
    readonly layoutRevision?: unknown;
  },
) {
  const slot = slotKeyOf(input?.slot);
  return changeDraft(
    deps,
    context,
    input?.page,
    'remove',
    (state) => {
      if (slot === null) return { ok: false, error: { code: 'storefront.slot-not-found' } };
      const id = String(input.placementId);
      const module = (state.placements[slot] ?? []).find((entry) => entry.id === id)?.module;
      const changed = removePlacement(state.template, state.placements, slot, id);
      if (!changed.ok) return changed;
      if (state.layout === null) return { ...changed, module: module ?? null, moves: true };
      const placed = arranged(state, changed.value, layoutWithout(state.layout, id));
      return 'code' in placed
        ? { ok: false, error: placed }
        : { ...placed, module: module ?? null };
    },
    false,
    { layoutRevision: input?.layoutRevision },
  );
}

export function reorderModules(
  deps: StorefrontDependencies,
  context: CallContext,
  input: {
    readonly page: unknown;
    readonly slot: unknown;
    readonly placementIds: unknown;
    readonly layoutRevision?: unknown;
  },
) {
  const slot = slotKeyOf(input?.slot);
  return changeDraft(
    deps,
    context,
    input?.page,
    'reorder',
    ({ template, placements, layout }) => {
      if (slot === null) return { ok: false, error: { code: 'storefront.slot-not-found' } };
      // With a stored layout the order is the layout's: only the layout command moves modules.
      if (layout !== null) return { ok: false, error: { code: 'storefront.page-has-layout' } };
      const changed = reorderPlacements(template, placements, slot, input.placementIds);
      return changed.ok ? { ...changed, moves: true } : changed;
    },
    false,
    { layoutRevision: input?.layoutRevision },
  );
}

/**
 * Stores a page draft's whole layout (page editor PR 2.1): one command for every move of a
 * module, every section added, removed or moved, and every section setting. It names every
 * placement of the draft exactly once, and must carry the draft's current layout revision.
 */
export function setLayout(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
) {
  const body = (input?.body ?? {}) as {
    readonly layout?: unknown;
    readonly layoutRevision?: unknown;
  };
  return changeDraft(
    deps,
    context,
    input?.page,
    'layout',
    (state) => {
      if (state.rules === null)
        return { ok: false, error: { code: 'storefront.layout-not-offered' } };
      const applied = applyLayout(state.template, state.rules, state.placements, body.layout);
      if (!applied.ok) {
        return { ok: false, error: { code: 'validation.failed', fields: applied.problems } };
      }
      return { ok: true, value: applied.placements, layout: applied.layout };
    },
    false,
    { layoutRevision: body.layoutRevision, requireRevision: true },
  );
}

/**
 * Restores a version: copies an earlier version's modules into the draft (the version itself is
 * kept as it was). Like {@link changeDraft}, with the version read inside the same unit after
 * the page is locked.
 */
export async function restoreVersion(
  deps: StorefrontDependencies,
  context: CallContext,
  input: {
    readonly page: unknown;
    readonly versionId: unknown;
    readonly layoutRevision?: unknown;
    /** `content` (default): modules and layout; `content-and-settings`: the page settings too. */
    readonly scope?: unknown;
  },
  navigation = false,
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const parsed =
    typeof input?.versionId === 'string' ? parseId<'StorefrontPageVersion'>(input.versionId) : null;
  if (parsed === null || !parsed.ok) return err(invalid('versionId'));
  if (
    input?.scope !== undefined &&
    input.scope !== 'content' &&
    input.scope !== 'content-and-settings'
  ) {
    return err(invalid('scope', 'enum'));
  }
  const withSettings = input?.scope === 'content-and-settings';
  const expected = expectedRevision(input?.layoutRevision, 'layoutRevision');
  if (typeof expected === 'object') return err(expected);
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, navigation);
    if (!locked.ok) return err(locked.error);
    const source = await deps.pages.findVersion(context.market, locked.page.id, parsed.value);
    if (source === null || source.state === 'draft' || source.state === 'discarded') {
      return err({ code: 'storefront.version-not-found' } as const);
    }
    const template = templateOf(locked.page.templateKey);
    const legal = isLegalPage(locked.page);
    const content = readContent(template, source, legal);
    // The version's page settings, only when it holds some and they still read as this page's.
    const sourceSettings = withSettings ? parseStoredSettings(source.settings, locked.page) : null;
    if (withSettings && sourceSettings === null) return err(invalid('scope', 'no-settings'));
    const {
      draft,
      placements: before,
      layout: layoutBefore,
    } = await draftOf(deps, context, locked.page, template, stamp);
    if (expected !== undefined && expected !== draft.layoutRevision) {
      return err({ code: 'storefront.layout-changed' } as const);
    }
    // Every restored module's revision goes above the draft's, so an editor holding the draft's
    // revision can never match a module the restore replaced.
    const seen = new Map(
      Object.values(before)
        .flat()
        .map((entry) => [entry.id, entry.revision]),
    );
    let restored: Placements = Object.fromEntries(
      Object.entries(content.placements).map(([slot, list]) => [
        slot,
        list.map((entry) => ({
          ...entry,
          revision: Math.max(seen.get(entry.id) ?? 0, entry.revision) + 1,
        })),
      ]),
    );
    let restoredLayout = content.layout;
    // A home version from before the move of today's slides has no Home top: it goes back first
    // into Top (slider PR 1.4), so only an admin who removes it from a newer version loses it.
    const homeTop = await homeTopForOldVersion(deps, context, locked.page, source.publishedAt);
    if (homeTop !== null && !holdsSlider(restored, homeTop)) {
      const next = withHomeSlider(
        template,
        { placements: restored, layout: restoredLayout },
        homeTop,
        {
          placement: deps.ids.next<'StorefrontPlacement'>(),
          section: deps.ids.next<'StorefrontSection'>(),
        },
      );
      if (next !== null) {
        restored = next.placements;
        restoredLayout = next.layout;
      }
    }
    const references = await referenceProblems(deps, context, template, restored, before);
    if (references.length > 0) {
      return err({ code: 'validation.failed', fields: references } as const);
    }
    await deps.pages.updateDraft(
      context.market,
      draft.id,
      storedPlacements(restored),
      stamp,
      true,
      {
        layout: restoredLayout === null ? null : storedLayout(restoredLayout),
        revision: draft.layoutRevision + 1,
      },
    );
    if (sourceSettings !== null) {
      await deps.pages.updateDraftSettings(
        context.market,
        draft.id,
        storedSettings(sourceSettings),
        stamp,
      );
    }
    await deps.pages.updatePage(context.market, locked.page.id, {}, stamp);
    await syncReferences(deps, context, locked.page, template);
    await deps.audit.record(
      context,
      StorefrontDraftChanged.entry(locked.page.id, {
        after: {
          operation: 'restore',
          module: null,
          versionNo: draft.versionNo,
          placementCount: placementCount(restored),
        },
      }),
    );
    if (layoutBefore === null && restoredLayout !== null) {
      await converted(deps, context, locked.page, draft, restoredLayout);
    }
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

export const VERSION_NAME_MAX = 80;

/** An admin names a version of a page ("Spring sale"), or clears its name (`name`: null). */
export async function nameVersion(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly versionId: unknown; readonly name: unknown },
  navigation = false,
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const parsed =
    typeof input?.versionId === 'string' ? parseId<'StorefrontPageVersion'>(input.versionId) : null;
  if (parsed === null || !parsed.ok) return err(invalid('versionId'));
  let name: string | null = null;
  if (input?.name !== null) {
    if (typeof input?.name !== 'string') return err(invalid('name', 'type'));
    name = input.name.trim().replace(/\s+/gu, ' ');
    if (name === '') name = null;
    else if ([...name].length > VERSION_NAME_MAX) return err(invalid('name', 'length'));
    else if (/\p{Cc}/u.test(name)) return err(invalid('name', 'format'));
  }
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, navigation);
    if (!locked.ok) return err(locked.error);
    const version = await deps.pages.findVersion(context.market, locked.page.id, parsed.value);
    if (version === null || version.state === 'discarded') {
      return err({ code: 'storefront.version-not-found' } as const);
    }
    await deps.pages.setVersionName(context.market, version.id, name);
    await deps.audit.record(
      context,
      StorefrontDraftChanged.entry(locked.page.id, {
        after: {
          operation: 'name',
          module: null,
          versionNo: version.versionNo,
          placementCount: placementCount(
            readContent(templateOf(locked.page.templateKey), version, isLegalPage(locked.page))
              .placements,
          ),
        },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

/**
 * An admin drops the draft: it is marked discarded (never deleted, so its number and layout
 * revision stay used and a stale editor can never match the next draft) and the page goes back to
 * its published version, with no draft.
 */
export async function discardDraft(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly layoutRevision?: unknown },
  navigation = false,
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const expected = expectedRevision(input?.layoutRevision, 'layoutRevision');
  if (typeof expected === 'object') return err(expected);
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, navigation);
    if (!locked.ok) return err(locked.error);
    const draft = await deps.pages.findDraft(context.market, locked.page.id);
    const published = await deps.pages.findPublished(context.market, locked.page.id);
    if (draft === null || published === null) {
      return err({ code: 'storefront.nothing-to-discard' } as const);
    }
    if (expected !== undefined && expected !== draft.layoutRevision) {
      return err({ code: 'storefront.layout-changed' } as const);
    }
    const template = templateOf(locked.page.templateKey);
    const legal = isLegalPage(locked.page);
    const dropped = readContent(template, draft, legal).placements;
    await deps.pages.discardDraft(context.market, draft.id, stamp);
    await deps.pages.updatePage(context.market, locked.page.id, {}, stamp);
    await syncReferences(deps, context, locked.page, template);
    await deps.audit.record(
      context,
      StorefrontDraftChanged.entry(locked.page.id, {
        after: {
          operation: 'discard',
          module: null,
          versionNo: draft.versionNo,
          placementCount: placementCount(dropped),
        },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

/** An admin creates a dynamic page from a template; its draft starts with the template's defaults. */
export async function createPage(
  deps: StorefrontDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const parts = parseNewPageParts(body);
  if (!parts.ok) return err({ code: 'validation.failed', fields: parts.problems });
  const request = parts.value;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const source = await startSource(deps, context, request.start, request.templateKey);
    if (!source.ok) return err(source.error);
    const parsed = parseNewPage({
      templateKey: source.templateKey,
      ...source.inherited,
      ...request.settings,
    });
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems } as const);
    const settings = parsed.value;
    if (await slugTaken(deps, context, settings.slug, null)) {
      return err({ code: 'storefront.slug-taken' } as const);
    }
    const template = templateOf(settings.templateKey);
    const content = startContent(deps, source, template, settings.title);
    if (content !== undefined) {
      const references = await referenceProblems(deps, context, template, content.placements);
      if (references.length > 0) {
        return err({ code: 'validation.failed', fields: references } as const);
      }
    }
    const page: PageRecord = {
      id: deps.ids.next<'StorefrontPage'>(),
      kind: 'dynamic',
      systemKey: null,
      slug: settings.slug,
      templateKey: settings.templateKey,
      title: settings.title,
      seo: settings.seo,
      linked: settings.linked,
      startsAt: settings.startsAt,
      endsAt: settings.endsAt,
      archivedAt: null,
      archivedRedirect: null,
      createdAt: stamp.at,
      updatedAt: stamp.at,
    };
    await deps.pages.insertPage(context.market, page, stamp.by);
    await draftOf(deps, context, page, template, stamp, content);
    if (content !== undefined) await syncReferences(deps, context, page, template);
    await deps.audit.record(
      context,
      StorefrontPageCreated.entry(page.id, {
        after: {
          template: page.templateKey,
          linkedType: page.linked?.type ?? null,
          start: request.start.kind,
        },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: page.id }))!);
  });
}

/** What a new page starts from, once read: its template and the settings it brings along. */
type StartSource =
  | {
      readonly ok: true;
      readonly kind: PageStart['kind'];
      readonly templateKey: string;
      /** Settings a copy keeps (SEO and what it is linked to); the request may override them. */
      readonly inherited: Record<string, unknown>;
      /** The modules and layout of the page or saved layout to copy; null: the arrangement/blank. */
      readonly copied: StartContent | null;
      readonly arrangement: string | null;
    }
  | { readonly ok: false; readonly error: PageFailure };

/** Reads the page, the saved layout or the arrangement a new page starts from. */
async function startSource(
  deps: StorefrontDependencies,
  context: CallContext,
  start: PageStart,
  templateKey: string | null,
): Promise<StartSource> {
  const market = context.market;
  const none = { copied: null, arrangement: null, inherited: {} } as const;
  if (start.kind === 'blank') {
    return { ok: true, kind: 'blank', templateKey: templateKey ?? '', ...none };
  }
  if (start.kind === 'arrangement') {
    const arrangement = arrangementOf(start.key);
    if (arrangement === undefined) {
      return { ok: false, error: { code: 'validation.failed', fields: [] } };
    }
    return {
      ok: true,
      kind: 'arrangement',
      templateKey: arrangement.templateKey,
      ...none,
      arrangement: arrangement.key,
    };
  }
  if (start.kind === 'copy') {
    const page = await deps.pages.findPage(market, start.pageId as Id<'StorefrontPage'>);
    if (page === null || page.kind !== 'dynamic') {
      return { ok: false, error: { code: 'storefront.page-not-found' } };
    }
    const template = templateOf(page.templateKey);
    // Its newest content: the draft, else the published version, else the template's defaults.
    const version =
      (await deps.pages.findDraft(market, page.id)) ??
      (await deps.pages.findPublished(market, page.id));
    return {
      ok: true,
      kind: 'copy',
      templateKey: page.templateKey,
      // The live window and the address are never copied, so two pages are never mixed up.
      inherited: {
        seo: page.seo,
        ...(page.linked === null ? {} : { linked: { type: page.linked.type, id: page.linked.id } }),
      },
      copied: version === null ? null : readContent(template, version, false),
      arrangement: null,
    };
  }
  const saved = await deps.layouts?.find(market, start.layoutId as Id<'StorefrontPageLayout'>);
  const known =
    saved === undefined || saved === null ? undefined : TEMPLATES.get(saved.templateKey);
  if (saved === undefined || saved === null || known === undefined || known.scope !== 'dynamic') {
    return { ok: false, error: { code: 'storefront.page-layout-not-found' } };
  }
  return {
    ok: true,
    kind: 'saved',
    templateKey: saved.templateKey,
    ...none,
    copied: readContent(known, saved, false),
  };
}

/** The content a new page's first draft starts with; undefined: the template's own defaults. */
function startContent(
  deps: StorefrontDependencies,
  source: Extract<StartSource, { ok: true }>,
  template: TemplateDefinition,
  title: string,
): StartContent | undefined {
  const nextId = () => deps.ids.next<'StorefrontPlacement'>();
  if (source.arrangement !== null) {
    return arrangementContent(arrangementOf(source.arrangement)!, { title }, nextId);
  }
  if (source.copied !== null) return copyContent(template, source.copied, nextId);
  return undefined;
}

/** True when another page holds `slug`, or it is an old slug of another page. */
async function slugTaken(
  deps: StorefrontDependencies,
  context: CallContext,
  slug: string,
  self: Id<'StorefrontPage'> | null,
): Promise<boolean> {
  const holder = await deps.pages.findBySlug(context.market, slug);
  if (holder !== null && holder.id !== self) return true;
  const redirect = await deps.pages.findRedirect(context.market, slug);
  return redirect !== null && redirect !== self;
}

/**
 * An admin changes a page's settings. They go into the page's draft and reach buyers only when a
 * platform admin publishes it (security review H-1): a dynamic page's whole settings are
 * replaced, a system page changes its title and SEO fields only.
 */
export async function updateSettings(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null || isNavigation(ref)) return err({ code: 'storefront.page-not-found' });
  if (ref.kind === 'system') {
    const parsed = parseSystemSettings(input.body);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  }
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, false);
    if (!locked.ok) return err(locked.error);
    const page = locked.page;
    let pending: PendingSettings;
    if (page.kind === 'system') {
      const parsed = parseSystemSettings(input.body);
      if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems } as const);
      pending = { kind: 'system', ...parsed.value };
    } else {
      const parsed = parseDynamicSettings(input.body, page.templateKey);
      if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems } as const);
      // Checked again on publish, when the slug is taken.
      if (
        parsed.value.slug !== page.slug &&
        (await slugTaken(deps, context, parsed.value.slug, page.id))
      ) {
        return err({ code: 'storefront.slug-taken' } as const);
      }
      pending = { kind: 'dynamic', ...parsed.value };
    }
    const template = templateOf(page.templateKey);
    const { draft } = await draftOf(deps, context, page, template, stamp);
    await deps.pages.updateDraftSettings(context.market, draft.id, storedSettings(pending), stamp);
    await deps.pages.updatePage(context.market, page.id, {}, stamp);
    // A first settings change copies the published version into a new draft: its rows too.
    await syncReferences(deps, context, page, template);
    await deps.audit.record(
      context,
      StorefrontPageUpdated.entry(page.id, {
        after: {
          slugChanged: pending.kind === 'dynamic' && pending.slug !== page.slug,
          windowSet:
            pending.kind === 'dynamic' && (pending.startsAt !== null || pending.endsAt !== null),
        },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: page.id }))!);
  });
}

/** What the publisher reviewed: the draft's version number and last change time. */
export function reviewedOf(body: unknown): ReviewedDraft | Problems {
  const problems: Problems = [];
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return [{ path: '', code: 'format' }];
  }
  const { versionNo, updatedAt, schedule, ...rest } = body as Record<string, unknown>;
  for (const key of Object.keys(rest).slice(0, 5))
    problems.push({ path: key, code: 'unknown-field' });
  // What to do with the page's waiting schedule (page editor PR 4.1): asked only when one exists.
  if (schedule !== undefined && schedule !== 'keep' && schedule !== 'cancel') {
    problems.push({ path: 'schedule', code: 'enum' });
  }
  if (typeof versionNo !== 'number' || !Number.isInteger(versionNo) || versionNo < 1) {
    problems.push({ path: 'versionNo', code: versionNo === undefined ? 'required' : 'format' });
  }
  let reviewedAt: Temporal.Instant | null = null;
  if (typeof updatedAt === 'string' && updatedAt.length <= 40) {
    try {
      reviewedAt = Temporal.Instant.from(updatedAt);
    } catch {
      // Falls through to `format`.
    }
  }
  if (reviewedAt === null) {
    problems.push({ path: 'updatedAt', code: updatedAt === undefined ? 'required' : 'format' });
  }
  return problems.length > 0
    ? problems
    : {
        versionNo: versionNo as number,
        updatedAt: reviewedAt!,
        ...(schedule === undefined ? {} : { schedule: schedule as 'keep' | 'cancel' }),
      };
}

/**
 * Puts a published draft's pending settings on the page row. A dynamic page's new slug must be
 * free; the old one, if buyers could reach it, then sends them to the new one.
 */
async function applySettings(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  pending: PendingSettings,
  wasPublished: boolean,
  stamp: Stamp,
): Promise<PageFailure | null> {
  const market = context.market;
  if (pending.kind === 'system') {
    await deps.pages.updatePage(market, page.id, { title: pending.title, seo: pending.seo }, stamp);
    return null;
  }
  const settings = {
    slug: pending.slug,
    title: pending.title,
    seo: pending.seo,
    linked: pending.linked,
    startsAt: pending.startsAt,
    endsAt: pending.endsAt,
  };
  if (settings.slug !== page.slug) {
    if (await slugTaken(deps, context, settings.slug, page.id)) {
      return { code: 'storefront.slug-taken' };
    }
    await deps.pages.deleteRedirect(market, settings.slug);
    if (wasPublished) {
      await deps.pages.insertRedirect(
        market,
        { id: deps.ids.next<'StorefrontRedirect'>(), fromSlug: page.slug!, pageId: page.id },
        stamp.at,
      );
    }
  }
  await deps.pages.updatePage(market, page.id, settings, stamp);
  return null;
}

/**
 * A platform admin publishes a page's draft (or, `navigation`, approves the navigation draft):
 * the draft must be the one they reviewed (its version number and last change time, security
 * review M-1) and fill every slot's minimum. Its pending settings go onto the page; the version
 * buyers saw is kept as `retired`.
 */
export async function publishPage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
  navigation = false,
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const reviewed = reviewedOf(input.body);
  if (Array.isArray(reviewed)) return err({ code: 'validation.failed', fields: reviewed });
  const programs = await knownPrograms(deps, context);
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const published = await publishPageInUnit(deps, context, {
      ref,
      reviewed,
      programs,
      stamp,
      navigation,
    });
    if (!published.ok) return published;
    return ok((await detailOf(deps, context, { kind: 'id', id: published.value.page.id }))!);
  });
}

/** The draft a publisher reviewed: its number and the time of its last save. */
export interface ReviewedDraft {
  readonly versionNo: number;
  readonly updatedAt: Temporal.Instant;
  /**
   * The page's waiting schedule, if it has one (page editor PR 4.1): kept, or cancelled in the
   * same unit. Absent while one waits: the publish is refused with `storefront.page-scheduled`, so
   * the dialog asks first.
   */
  readonly schedule?: 'keep' | 'cancel';
}

/**
 * Content frozen by a schedule (page editor PR 4.1): a draft as it was when scheduled, or for the
 * automatic return the version that was live before. Published only by the worker (system actor).
 */
export interface FrozenContent {
  readonly placements: unknown;
  readonly layout: unknown;
  readonly layoutRevision: number;
  /** Pending settings in their stored form; null: the page keeps its settings. */
  readonly settings: unknown;
  /**
   * When the content was frozen (a schedule's creation): a home page frozen before the move of
   * today's slides gets Home top back first when it is published (slider PR 1.4). Absent: as is.
   */
  readonly frozenAt?: Temporal.Instant;
  /**
   * The draft the content was frozen from and its last save then: when the draft is still that
   * save, it is the draft itself that goes live (no copy, no draft left behind). Null: a copy.
   */
  readonly source: {
    readonly versionId: Id<'StorefrontPageVersion'>;
    readonly updatedAt: Temporal.Instant;
  } | null;
}

/**
 * Frozen home content from before the move of today's slides, with Home top put back first (slider
 * PR 1.4); any other content as it is.
 */
async function withOldHomeTop<T extends { readonly placements: unknown; readonly layout: unknown }>(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  stored: T,
  frozenAt: Temporal.Instant,
): Promise<T> {
  const homeTop = await homeTopForOldVersion(deps, context, page, frozenAt);
  if (homeTop === null) return stored;
  const template = templateOf(page.templateKey);
  const content = readContent(template, stored);
  if (holdsSlider(content.placements, homeTop)) return stored;
  const next = withHomeSlider(template, content, homeTop, {
    placement: deps.ids.next<'StorefrontPlacement'>(),
    section: deps.ids.next<'StorefrontSection'>(),
  });
  return next === null
    ? stored
    : {
        ...stored,
        placements: storedPlacements(next.placements),
        layout: next.layout === null ? null : storedLayout(next.layout),
      };
}

/** What a page publish put live: the page, its template and the placements now published. */
export interface PublishedPage {
  readonly page: PageRecord;
  readonly template: TemplateDefinition;
  readonly placements: Placements;
  /** The version now published, and the one it replaced (null: the page's first publish). */
  readonly versionId: Id<'StorefrontPageVersion'>;
  readonly versionNo: number;
  readonly previous: { readonly id: Id<'StorefrontPageVersion'> } | null;
  /** The page's own settings before this publish, in their stored form (the return puts them back). */
  readonly previousSettings: Record<string, unknown>;
}

/**
 * A page's publish inside the caller's write unit (the page publish on its own, the page with its
 * ticked showcases, page editor 1.2, and a schedule's publish or return, page editor 4.1): the page
 * row is locked, a legal page needs a second admin and a fresh two-step code (and is never
 * published from a schedule), every check of the content passes, and the content becomes the
 * published version (showcase placements, audit and the information-page event in the same unit).
 * An admin publishes the draft they reviewed; the worker publishes frozen content, which is the
 * draft itself when the draft is still the save that was frozen, else a new version copied from it
 * (the draft, if any, stays a draft). A refusal leaves the caller's unit to roll back.
 */
export async function publishPageInUnit(
  deps: StorefrontDependencies,
  context: CallContext,
  input:
    | {
        readonly ref: PageRef;
        readonly reviewed: ReviewedDraft;
        /** {@link knownPrograms}, read before the unit. */
        readonly programs: KnownPrograms;
        readonly stamp: Stamp;
        readonly navigation: boolean;
      }
    | {
        readonly ref: PageRef;
        readonly frozen: FrozenContent;
        readonly stamp: Stamp;
        readonly navigation: false;
      },
): Promise<Result<PublishedPage, PageFailure>> {
  const { ref, stamp, navigation } = input;
  const frozen = 'frozen' in input ? input.frozen : null;
  const admin = adminOf(context);
  // Frozen content is the worker's alone; an admin publishes a draft they reviewed.
  if (frozen === null ? admin === null : context.actor.kind !== 'system') {
    return err({ code: 'access.denied' });
  }
  if (
    ref.kind === 'system' &&
    (await deps.pages.findSystemPage(context.market, ref.key)) === null
  ) {
    if (SYSTEM_PAGES.get(ref.key)!.editLevel === 'locked') {
      return err({ code: 'storefront.page-locked' } as const);
    }
    if (isNavigation(ref) !== navigation)
      return err({ code: 'storefront.page-not-found' } as const);
    return err({ code: 'storefront.nothing-to-publish' } as const);
  }
  const locked = await lockForChange(deps, context, ref, stamp, navigation);
  if (!locked.ok) return err(locked.error);
  const page = locked.page;
  const draft = await deps.pages.findDraft(context.market, page.id);
  // The version that goes live: the reviewed draft, or the frozen content (the draft itself when
  // it is still the frozen save).
  let source: VersionRecord | null;
  if (frozen === null) {
    const reviewed = (input as { readonly reviewed: ReviewedDraft }).reviewed;
    if (draft === null) return err({ code: 'storefront.nothing-to-publish' } as const);
    if (draft.versionNo !== reviewed.versionNo || !draft.updatedAt.equals(reviewed.updatedAt)) {
      return err({ code: 'storefront.draft-changed' } as const);
    }
    // Two people for a legal page (john's Q5): the publisher changed none of this draft.
    if (isLegalPage(page)) {
      if (editorsOf(draft).includes(admin!.accountId)) {
        return err({ code: 'storefront.page-own-draft' } as const);
      }
      // Not in an acting-as session, and only with a fresh two-step code, spent in this unit.
      if (isActingAs(context)) return err({ code: 'access.denied' } as const);
      const spent = await deps.stepUp.consume(context, STOREFRONT_LEGAL_PAGE_PUBLISH_STEP_UP);
      if (!spent.ok) {
        const refusal = spent.error;
        return err(
          refusal.code === 'second-factor.required' ||
            refusal.code === 'second-factor.enrolment-required'
            ? { code: refusal.code, actionKey: refusal.actionKey }
            : refusal.code === 'access.unavailable'
              ? ({ code: 'access.unavailable' } as const)
              : ({ code: 'access.denied' } as const),
        );
      }
    }
    // A waiting schedule is kept or cancelled as the publisher chose; never silently (4.1).
    const waiting = await deps.schedules?.findActive(context.market, page.id);
    if (waiting != null && waiting.state === 'scheduled') {
      if (reviewed.schedule === undefined) {
        return err({ code: 'storefront.page-scheduled' } as const);
      }
      if (reviewed.schedule === 'cancel') {
        await cancelScheduleInUnit(deps, context, page, waiting, stamp);
      }
    }
    source = draft;
  } else {
    // Legal pages keep their second admin and step-up code: never published from a schedule.
    if (isLegalPage(page)) return err({ code: 'storefront.page-legal-not-scheduled' } as const);
    source =
      draft !== null &&
      frozen.source !== null &&
      draft.id === frozen.source.versionId &&
      draft.updatedAt.equals(frozen.source.updatedAt)
        ? draft
        : null;
  }
  let stored = source ?? {
    placements: frozen!.placements,
    layout: frozen!.layout,
    layoutRevision: frozen!.layoutRevision,
    settings: frozen!.settings,
  };
  if (source === null && frozen?.frozenAt !== undefined) {
    stored = await withOldHomeTop(deps, context, page, stored, frozen.frozenAt);
  }
  const { pending, template, content, problems } = await checkedContent(
    deps,
    context,
    page,
    stored,
    'programs' in input ? input.programs : undefined,
  );
  const { placements } = content;
  if (problems.length > 0) return err({ code: 'validation.failed', fields: problems } as const);
  const previous = await deps.pages.findPublished(context.market, page.id);
  const previousSettings = storedSettings(currentSettingsOf(page));
  if (pending !== null) {
    const refused = await applySettings(deps, context, page, pending, previous !== null, stamp);
    if (refused !== null) return err(refused);
  } else {
    await deps.pages.updatePage(context.market, page.id, {}, stamp);
  }
  const keptLayout = content.layout === null ? null : storedLayout(content.layout);
  let published: { readonly id: Id<'StorefrontPageVersion'>; readonly versionNo: number };
  if (source !== null) {
    // The stored draft is rewritten as checked now, so what is published is what was checked.
    await deps.pages.updateDraft(
      context.market,
      source.id,
      storedPlacements(placements),
      stamp,
      false,
      { layout: keptLayout, revision: source.layoutRevision },
    );
    await deps.pages.publishDraft(context.market, page.id, source.id, stamp);
    published = { id: source.id, versionNo: source.versionNo };
  } else {
    published = {
      id: deps.ids.next<'StorefrontPageVersion'>(),
      versionNo: (await deps.pages.lastVersionNo(context.market, page.id)) + 1,
    };
    await deps.pages.publishCopy(
      context.market,
      page.id,
      {
        ...published,
        placements: storedPlacements(placements),
        layout: keptLayout,
        // Above every revision of the page, like a new draft's: no editor's revision matches it.
        layoutRevision: (await deps.pages.lastLayoutRevision(context.market, page.id)) + 1,
        settings: pending === null ? null : storedSettings(pending),
      },
      stamp,
    );
  }
  await syncReferences(deps, context, page, template);
  await deps.audit.record(
    context,
    StorefrontPagePublished.entry(page.id, {
      after: {
        versionNo: published.versionNo,
        placementCount: placementCount(placements),
        navigation,
      },
    }),
  );
  // The words of an information page, the home page or a landing page, and its section titles, go
  // to translation once they are what buyers read.
  if (translationPrefixOf(page) !== null) {
    await deps.outbox.append(context, [
      StorefrontInfoPagePublishedEvent.record({
        aggregateId: page.id,
        aggregateVersion: published.versionNo,
        occurredAt: stamp.at,
        payload: { versionNo: published.versionNo },
      }),
    ]);
  }
  // The older navigation page still holds the left menu and the Browse menu until their own
  // editors open (Menus PRs 3.1, 3.2): their words go to translation once buyers read them.
  if (navigation) {
    await deps.outbox.append(context, [
      StorefrontSiteMenuTextsChangedEvent.record({
        aggregateId: page.id,
        aggregateVersion: published.versionNo,
        occurredAt: stamp.at,
        payload: {},
      }),
    ]);
  }
  return ok({
    page,
    template,
    placements,
    versionId: published.id,
    versionNo: published.versionNo,
    previous: previous === null ? null : { id: previous.id },
    previousSettings,
  });
}

/**
 * The content a publish would put live, read and checked as a publish checks it: every slot's
 * minimum for the linked type, the layout, no `{{...}}` gap left, and every showcase it names
 * still there (locked, so an archive waits for the caller's unit). Run under the page's lock. The
 * schedule runs it when an admin schedules, and again when the worker publishes.
 */
export async function checkedContent(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
  stored: Pick<VersionRecord, 'placements' | 'layout' | 'layoutRevision' | 'settings'>,
  /**
   * The programs an admin may name. The worker passes none: they were checked when the page was
   * scheduled, and buyers never see a module whose program is not live.
   */
  programs?: KnownPrograms,
): Promise<{
  readonly pending: PendingSettings | null;
  readonly template: TemplateDefinition;
  readonly content: ReturnType<typeof readContent>;
  readonly problems: Problems;
}> {
  const pending = parseStoredSettings(stored.settings, page);
  const linked = pending?.kind === 'dynamic' ? pending.linked : page.linked;
  const template = templateOf(page.templateKey);
  const content = readContent(template, stored, isLegalPage(page));
  const { placements } = content;
  // A starting text's `{{...}}` gaps (company name, ABN) must be filled before it goes live.
  const problems = [
    ...publishProblems(template, placements, linked?.type ?? null, content.shown),
    ...(content.layout === null ? [] : layoutPublishProblems(content.layout, placements)),
    ...placeholderProblems(placements),
    // Every showcase and slider the version names must still exist and not be archived (locked here, so an
    // archive waits for this publish and then sees the page).
    ...(await referenceProblems(deps, context, template, placements)),
    ...(programs === undefined ? [] : publishedPlanProblems(placements, programs)),
  ];
  return { pending, template, content, problems };
}

/** The settings buyers see on the page now, as pending settings (the return puts them back). */
function currentSettingsOf(page: PageRecord): PendingSettings {
  return page.kind === 'system'
    ? { kind: 'system', title: page.title, seo: page.seo }
    : {
        kind: 'dynamic',
        title: page.title,
        slug: page.slug ?? '',
        seo: page.seo,
        linked: page.linked,
        startsAt: page.startsAt,
        endsAt: page.endsAt,
      };
}

/** A platform admin archives a dynamic page; its URL then sends buyers to `redirectTo`, or is gone. */
export async function archivePage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
): Promise<Result<PageDetailView, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  if (ref.kind === 'system') return err({ code: 'storefront.page-locked' });
  const parsed = parseArchive(input.body);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageFailure>(context.market, async () => {
    const locked = await lockForChange(deps, context, ref, stamp, false);
    if (!locked.ok) return err(locked.error);
    if (locked.page.kind !== 'dynamic') return err({ code: 'storefront.page-locked' } as const);
    // A landing page sends buyers only to a landing page that is still up (no redirect loop).
    const target = /^\/l\/([a-z0-9-]+)$/u.exec(parsed.value.redirectTo ?? '')?.[1];
    if (target !== undefined) {
      const to = await deps.pages.findBySlug(context.market, target);
      if (to === null || to.id === locked.page.id || to.archivedAt !== null) {
        return err(invalid('redirectTo', 'not-live'));
      }
    }
    await deps.pages.updatePage(
      context.market,
      locked.page.id,
      { archivedAt: stamp.at, archivedRedirect: parsed.value.redirectTo },
      stamp,
    );
    // An archived page is never published again: its schedule (or its return) ends with it.
    const active = await deps.schedules?.findActive(context.market, locked.page.id);
    if (active != null) await cancelScheduleInUnit(deps, context, locked.page, active, stamp);
    // An archived page shows nothing: its showcases and sliders are no longer "used" by it.
    await syncReferences(
      deps,
      context,
      { ...locked.page, archivedAt: stamp.at },
      templateOf(locked.page.templateKey),
    );
    await deps.audit.record(
      context,
      StorefrontPageArchived.entry(locked.page.id, {
        after: { redirected: parsed.value.redirectTo !== null },
      }),
    );
    return ok((await detailOf(deps, context, { kind: 'id', id: locked.page.id }))!);
  });
}

/**
 * A platform admin deletes a landing page that was never published, for good: its draft, preview
 * links and finished schedules go with it and its address is free again. A page buyers could have
 * seen is archived instead, and one with a waiting schedule is refused until it is cancelled.
 *
 * The page's row lock is what every publish, schedule and edit takes first. So a publish that got
 * there first is seen here (`storefront.page-published`), and one that waited finds no page.
 *
 * Nothing that names the page blocks it: a menu entry, slide, popup or menu choice that goes to a
 * page which is not live shows buyers nothing, and to its editor a deleted page reads as an
 * archived one. It has no translatable texts: those are made by the first publish.
 */
export async function deletePage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown },
): Promise<Result<null, PageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  if (ref.kind === 'system') return err({ code: 'storefront.page-locked' });
  const market = context.market;
  return deps.unitOfWork.run<null, PageFailure>(market, async () => {
    const page = await deps.pages.lockPage(market, ref.id);
    if (page === null) return err({ code: 'storefront.page-not-found' } as const);
    if (page.kind !== 'dynamic') return err({ code: 'storefront.page-locked' } as const);
    if (await deps.pages.everPublished(market, page.id)) {
      return err({ code: 'storefront.page-published' } as const);
    }
    if ((await deps.schedules?.findActive(market, page.id)) != null) {
      return err({ code: 'storefront.page-scheduled' } as const);
    }
    // Like an archive: its showcases and sliders are no longer "used" by it.
    await syncReferences(
      deps,
      context,
      { ...page, archivedAt: page.archivedAt ?? deps.clock.now() },
      templateOf(page.templateKey),
    );
    await deps.pages.deletePage(market, page.id);
    await deps.audit.record(
      context,
      StorefrontPageDeleted.entry(page.id, {
        before: {
          template: page.templateKey,
          linkedType: page.linked?.type ?? null,
          archived: page.archivedAt !== null,
        },
      }),
    );
    return ok(null);
  });
}
