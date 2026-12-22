import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ItemRole,
  ShowcaseContent,
  ShowcaseItems,
  ShowcaseLayout,
  SourceKind,
  StoredShowcaseState,
} from '../../domain/showcases';
import type { ShowcaseRecurrence } from '../../domain/showcase-recurrence';

export interface ShowcaseRecord {
  readonly id: Id<'StorefrontShowcase'>;
  readonly content: ShowcaseContent;
  readonly internalName: string;
  readonly state: StoredShowcaseState;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  /** Weekly recurrence in the Market's zone inside the window (phase 5); null: all through it. */
  readonly recurrence: ShowcaseRecurrence | null;
  readonly liveVersionId: Id<'StorefrontShowcaseVersion'> | null;
  readonly draftVersionId: Id<'StorefrontShowcaseVersion'> | null;
  /** Rises on every publish, pause, resume, archive and window change (the buyer cache key). */
  readonly stateCounter: number;
  /**
   * The row's version: 1 for a new showcase, raised by every lock (`lockShowcase`), so inside a
   * locked unit it is the version of that change (the showcase's outbox events number with it).
   */
  readonly rowVersion: number;
  readonly publishedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export interface ShowcaseVersionRecord {
  readonly id: Id<'StorefrontShowcaseVersion'>;
  readonly showcaseId: Id<'StorefrontShowcase'>;
  readonly versionNo: number;
  readonly layout: ShowcaseLayout;
  readonly sourceKind: SourceKind;
  /** The stored JSON; read back only through `readConfig`. */
  readonly config: unknown;
  readonly items: ShowcaseItems;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: Id<'Account'>;
  readonly publishedAt: Temporal.Instant | null;
  readonly publishedBy: Id<'Account'> | null;
}

/** A version without its config and items: what a version list needs. */
export type ShowcaseVersionSummary = Pick<
  ShowcaseVersionRecord,
  'id' | 'versionNo' | 'layout' | 'sourceKind' | 'updatedAt' | 'publishedAt'
>;

/** A list row: the showcase with the layout and source of its draft, or its live version. */
export interface ShowcaseListRow extends ShowcaseRecord {
  readonly layout: ShowcaseLayout | null;
  readonly sourceKind: SourceKind | null;
  /** Pages whose published version holds the showcase, and pages whose draft does. */
  readonly publishedPages: number;
  readonly draftPages: number;
}

export interface ShowcaseStamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

export type ShowcaseChange = Partial<
  Pick<
    ShowcaseRecord,
    | 'internalName'
    | 'state'
    | 'startsAt'
    | 'endsAt'
    | 'recurrence'
    | 'liveVersionId'
    | 'draftVersionId'
    | 'publishedAt'
  >
> & { readonly bumpState?: boolean };

/** One `showcase` module of a page version (the projection row). */
export interface ShowcasePlacementRow {
  readonly showcaseId: Id<'StorefrontShowcase'>;
  readonly pageVersionId: Id<'StorefrontPageVersion'>;
  readonly versionState: 'draft' | 'published';
  readonly slotKey: string;
  readonly placementId: string;
  readonly sortOrder: number;
  readonly enabled: boolean;
}

/** The most placements `usesOf` reads; a showcase used more often is read as cut there. */
export const SHOWCASE_USES_READ_LIMIT = 200;

/** Where a showcase is placed, with the page's own facts (same module). */
export interface ShowcaseUse extends ShowcasePlacementRow {
  readonly pageId: Id<'StorefrontPage'>;
  readonly pageKind: 'system' | 'dynamic';
  readonly systemKey: string | null;
  readonly slug: string | null;
  readonly pageTitle: string;
}

/** What a live showcase showed buyers at the last health check (design v5, section 5). */
export const SHOWCASE_SHOWN = ['source', 'fallback', 'hidden'] as const;
export type ShowcaseShown = (typeof SHOWCASE_SHOWN)[number];
export const SHOWCASE_HIDDEN_REASONS = ['too-few', 'source-unavailable'] as const;
export type ShowcaseHiddenReason = (typeof SHOWCASE_HIDDEN_REASONS)[number];

/** One showcase's row of `storefront.showcase_health`. */
export interface ShowcaseHealthRow {
  readonly showcaseId: Id<'StorefrontShowcase'>;
  /** The live version and state counter that were checked. */
  readonly versionId: Id<'StorefrontShowcaseVersion'>;
  readonly stateCounter: number;
  readonly shown: ShowcaseShown;
  /** Exactly when hidden. */
  readonly reason: ShowcaseHiddenReason | null;
  readonly itemCount: number;
  readonly checkedAt: Temporal.Instant;
}

/**
 * The showcases of one Market (`storefront.showcases`, `showcase_versions`,
 * `showcase_version_items`, `showcase_placements`). Every method runs inside the caller's unit of
 * work and is scoped by the Market: a showcase of another Market is never found.
 */
export interface ShowcaseRepository {
  /** Newest first, at most `limit`, with the facts the list shows. */
  listShowcases(market: MarketContext, limit: number): Promise<readonly ShowcaseListRow[]>;
  findShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>): Promise<ShowcaseRecord | null>;
  findShowcases(
    market: MarketContext,
    ids: readonly Id<'StorefrontShowcase'>[],
  ): Promise<readonly ShowcaseRecord[]>;
  /**
   * Like `findShowcase`, and takes the row's write lock for the rest of the unit (it raises the
   * row's version, and writes no other column).
   */
  lockShowcase(market: MarketContext, id: Id<'StorefrontShowcase'>): Promise<ShowcaseRecord | null>;
  /** Locks several rows in id order (so two units never wait on each other); the found ones. */
  lockShowcases(
    market: MarketContext,
    ids: readonly Id<'StorefrontShowcase'>[],
  ): Promise<readonly ShowcaseRecord[]>;
  insertShowcase(market: MarketContext, showcase: ShowcaseRecord, by: Id<'Account'>): Promise<void>;
  updateShowcase(
    market: MarketContext,
    id: Id<'StorefrontShowcase'>,
    change: ShowcaseChange,
    stamp: ShowcaseStamp,
  ): Promise<void>;

  findVersion(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
    id: Id<'StorefrontShowcaseVersion'>,
  ): Promise<ShowcaseVersionRecord | null>;
  /** Several versions with their items, by id (the buyer read). */
  versionsByIds(
    market: MarketContext,
    ids: readonly Id<'StorefrontShowcaseVersion'>[],
  ): Promise<readonly ShowcaseVersionRecord[]>;
  /** Newest first, at most `limit`; the config and items are not read. */
  versions(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
    limit: number,
  ): Promise<readonly ShowcaseVersionSummary[]>;
  lastVersionNo(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>): Promise<number>;
  /** Inserts a draft version with its items. */
  insertVersion(
    market: MarketContext,
    version: {
      readonly id: Id<'StorefrontShowcaseVersion'>;
      readonly showcaseId: Id<'StorefrontShowcase'>;
      readonly versionNo: number;
      readonly content: ShowcaseContent;
      readonly layout: ShowcaseLayout;
      readonly sourceKind: SourceKind;
      readonly config: Record<string, unknown>;
      readonly items: ShowcaseItems;
    },
    stamp: ShowcaseStamp,
  ): Promise<void>;
  /** Replaces an unpublished draft's settings and items in place. */
  updateDraftVersion(
    market: MarketContext,
    showcase: { readonly id: Id<'StorefrontShowcase'>; readonly content: ShowcaseContent },
    id: Id<'StorefrontShowcaseVersion'>,
    draft: {
      readonly layout: ShowcaseLayout;
      readonly sourceKind: SourceKind;
      readonly config: Record<string, unknown>;
      readonly items: ShowcaseItems;
    },
    stamp: ShowcaseStamp,
  ): Promise<void>;
  /** Stamps a draft version as published; it is final from then on. */
  markPublished(
    market: MarketContext,
    id: Id<'StorefrontShowcaseVersion'>,
    stamp: ShowcaseStamp,
  ): Promise<void>;

  /**
   * Where the showcase is placed (draft and published page versions), with the page's facts; at
   * most {@link SHOWCASE_USES_READ_LIMIT}.
   */
  usesOf(
    market: MarketContext,
    showcaseId: Id<'StorefrontShowcase'>,
  ): Promise<readonly ShowcaseUse[]>;
  /** Whether a published page version holds the showcase (the archive guard). */
  isOnPublishedPage(market: MarketContext, showcaseId: Id<'StorefrontShowcase'>): Promise<boolean>;
  /**
   * Makes the page's placement rows exactly `rows` (its draft and published versions). The
   * caller holds the page's lock.
   */
  replacePagePlacements(
    market: MarketContext,
    pageId: Id<'StorefrontPage'>,
    rows: readonly ShowcasePlacementRow[],
    nextId: () => string,
  ): Promise<void>;
  /** The Market's health rows (one per checked showcase). */
  healthRows(market: MarketContext): Promise<readonly ShowcaseHealthRow[]>;
  /** Makes the Market's health rows exactly `rows` (search's 15-minute job). */
  replaceHealth(market: MarketContext, rows: readonly ShowcaseHealthRow[]): Promise<void>;
}

export const SHOWCASE_REPOSITORY = Symbol('STOREFRONT_SHOWCASE_REPOSITORY');

/** The item role order a repository reads back. */
export const ITEM_ROLE_ORDER: readonly ItemRole[] = ['chosen', 'pinned', 'excluded'];
