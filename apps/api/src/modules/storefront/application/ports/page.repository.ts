import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Linked, Seo } from '../../domain/page-settings';

export type PageKind = 'system' | 'dynamic';
/** `discarded`: a draft an admin dropped; never listed, restored or published. */
export type VersionState = 'draft' | 'published' | 'retired' | 'discarded';

export interface PageRecord {
  readonly id: Id<'StorefrontPage'>;
  readonly kind: PageKind;
  readonly systemKey: string | null;
  readonly slug: string | null;
  readonly templateKey: string;
  readonly title: string;
  readonly seo: Seo;
  readonly linked: Linked | null;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly archivedAt: Temporal.Instant | null;
  readonly archivedRedirect: string | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export interface VersionRecord {
  readonly id: Id<'StorefrontPageVersion'>;
  readonly pageId: Id<'StorefrontPage'>;
  readonly versionNo: number;
  readonly state: VersionState;
  /** The stored JSON; read back only through `readPlacements`. */
  readonly placements: unknown;
  /**
   * A draft's page settings (the stored JSON, read back only through `parseStoredSettings`), put
   * on the page row when it is published; null: the draft leaves them as they are.
   */
  readonly settings: unknown;
  /** Sections and columns (the stored JSON, read back only through `readLayout`); null: none. */
  readonly layout: unknown;
  /** Raised by every add, removal and move of a module of this version (page editor PR 2.1). */
  readonly layoutRevision: number;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
  /**
   * Every admin who changed this version while it was a draft (its creator included), each once.
   * A legal page is published only by an admin not in this list.
   */
  readonly editedBy: readonly Id<'Account'>[];
  readonly publishedAt: Temporal.Instant | null;
  /** Who published it; null for a draft. */
  readonly publishedBy: Id<'Account'> | null;
  /** The name an admin gave this version ("Spring sale"); null: none. */
  readonly name: string | null;
}

export interface Stamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** The live versions of a page, for the admin list. */
export interface VersionSummary {
  readonly pageId: Id<'StorefrontPage'>;
  readonly draftVersionNo: number | null;
  readonly publishedVersionNo: number | null;
  readonly publishedAt: Temporal.Instant | null;
}

/**
 * The storefront pages of one Market (`storefront.pages`, `page_versions`, `redirects`). Every
 * method runs inside the caller's unit of work and is scoped by the Market.
 */
export interface PageRepository {
  /** Every page row of the Market, newest first (system rows included), at most `limit`. */
  listPages(market: MarketContext, limit: number): Promise<readonly PageRecord[]>;
  /** The pages with these ids, in no particular order; an unknown id is absent. */
  pagesByIds(
    market: MarketContext,
    ids: readonly Id<'StorefrontPage'>[],
  ): Promise<readonly PageRecord[]>;
  /** Of every page, or only of the pages with these ids. */
  summaries(
    market: MarketContext,
    ids?: readonly Id<'StorefrontPage'>[],
  ): Promise<readonly VersionSummary[]>;
  findPage(market: MarketContext, id: Id<'StorefrontPage'>): Promise<PageRecord | null>;
  findSystemPage(market: MarketContext, key: string): Promise<PageRecord | null>;
  /** Of the system pages named by `keys`, the keys of those with a published version. */
  publishedSystemKeys(market: MarketContext, keys: readonly string[]): Promise<readonly string[]>;
  /**
   * Of the landing pages named by `ids`, those buyers can open at `now` (a published version, not
   * archived, inside their live window): id -> slug.
   */
  liveLandingSlugs(
    market: MarketContext,
    ids: readonly string[],
    now: Temporal.Instant,
  ): Promise<ReadonlyMap<string, string>>;
  findBySlug(market: MarketContext, slug: string): Promise<PageRecord | null>;

  /**
   * Like `findPage`, and takes the page row's write lock for the rest of the unit: every change
   * of a page or its versions locks the page first, so two edits of one draft serialise.
   */
  lockPage(market: MarketContext, id: Id<'StorefrontPage'>): Promise<PageRecord | null>;

  insertPage(market: MarketContext, page: PageRecord, by: Id<'Account'>): Promise<void>;
  /**
   * Inserts a system page's row unless the Market already has one for its key (a concurrent
   * first edit); true when this call inserted it.
   */
  insertSystemPageIfAbsent(
    market: MarketContext,
    page: PageRecord,
    by: Id<'Account'>,
  ): Promise<boolean>;
  updatePage(
    market: MarketContext,
    id: Id<'StorefrontPage'>,
    change: Partial<
      Pick<
        PageRecord,
        | 'slug'
        | 'title'
        | 'seo'
        | 'linked'
        | 'startsAt'
        | 'endsAt'
        | 'archivedAt'
        | 'archivedRedirect'
      >
    >,
    stamp: Stamp,
  ): Promise<void>;

  /** Whether any version of the page was ever published (its published or a retired version). */
  everPublished(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<boolean>;
  /**
   * Deletes a landing page that was never published, with all that hangs on it: preview links,
   * finished schedules, old slugs and versions. The caller holds the page's lock, checked
   * `everPublished` and that no schedule waits, and removed its showcase and slider placements;
   * the database refuses a published version, a system page and a waiting schedule by itself.
   */
  deletePage(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<void>;

  /** Newest first, at most `limit`; discarded drafts are left out. */
  versions(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    limit: number,
  ): Promise<readonly VersionRecord[]>;
  findVersion(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    id: Id<'StorefrontPageVersion'>,
  ): Promise<VersionRecord | null>;
  findDraft(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<VersionRecord | null>;
  findPublished(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<VersionRecord | null>;
  /** The version last published at or before `at`, whatever became of it since. */
  findPublishedAt(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    at: Temporal.Instant,
  ): Promise<VersionRecord | null>;
  lastVersionNo(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<number>;
  /**
   * The highest layout revision any version of the page reached (0 for none). A new draft
   * starts above it, so a revision an editor read from an earlier draft never matches again.
   */
  lastLayoutRevision(market: MarketContext, pageId: Id<'StorefrontPage'>): Promise<number>;
  insertDraft(
    market: MarketContext,
    draft: {
      readonly id: Id<'StorefrontPageVersion'>;
      readonly pageId: Id<'StorefrontPage'>;
      readonly versionNo: number;
      readonly placements: Record<string, unknown>;
      /** Absent: no layout (one column, as before). */
      readonly layout?: Record<string, unknown> | null;
      /** The draft's first layout revision; absent: 1. */
      readonly layoutRevision?: number;
    },
    stamp: Stamp,
  ): Promise<void>;
  /**
   * Rewrites a draft's placements and adds `stamp.by` to its editors, unless `editor` is false
   * (the publisher's rewrite of the checked draft is no edit). `layout`, when given, is written in
   * the same statement: the layout (null: none) and the new layout revision.
   */
  updateDraft(
    market: MarketContext,
    id: Id<'StorefrontPageVersion'>,
    placements: Record<string, unknown>,
    stamp: Stamp,
    editor?: boolean,
    layout?: { readonly layout: Record<string, unknown> | null; readonly revision: number },
  ): Promise<void>;
  /** Rewrites a draft's pending settings (null: none) and adds `stamp.by` to its editors, unless `editor` is false. */
  updateDraftSettings(
    market: MarketContext,
    id: Id<'StorefrontPageVersion'>,
    settings: Record<string, unknown> | null,
    stamp: Stamp,
    editor?: boolean,
  ): Promise<void>;
  /** Marks the draft `discarded`: the page then has no draft, and its numbers stay used. */
  discardDraft(market: MarketContext, id: Id<'StorefrontPageVersion'>, stamp: Stamp): Promise<void>;
  /** Names a version of any state (null: clears the name). Touches no other column. */
  setVersionName(
    market: MarketContext,
    id: Id<'StorefrontPageVersion'>,
    name: string | null,
  ): Promise<void>;
  /** Retires the published version (if any) and publishes the draft `draftId`. */
  publishDraft(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    draftId: Id<'StorefrontPageVersion'>,
    stamp: Stamp,
  ): Promise<void>;

  /**
   * Retires the published version (if any) and inserts `version` as the published one (a
   * schedule's frozen content or its automatic return, page editor PR 4.1). The draft, if any,
   * stays a draft.
   */
  publishCopy(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    version: {
      readonly id: Id<'StorefrontPageVersion'>;
      readonly versionNo: number;
      readonly placements: Record<string, unknown>;
      readonly layout: Record<string, unknown> | null;
      readonly layoutRevision: number;
      readonly settings: Record<string, unknown> | null;
    },
    stamp: Stamp,
  ): Promise<void>;

  /** The page an old slug sends buyers to, or null. */
  findRedirect(market: MarketContext, slug: string): Promise<Id<'StorefrontPage'> | null>;
  insertRedirect(
    market: MarketContext,
    redirect: {
      readonly id: Id<'StorefrontRedirect'>;
      readonly fromSlug: string;
      readonly pageId: Id<'StorefrontPage'>;
    },
    at: Temporal.Instant,
  ): Promise<void>;
  deleteRedirect(market: MarketContext, fromSlug: string): Promise<void>;
}

export const PAGE_REPOSITORY = Symbol('STOREFRONT_PAGE_REPOSITORY');
