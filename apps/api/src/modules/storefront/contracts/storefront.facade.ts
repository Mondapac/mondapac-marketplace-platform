import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ShowcaseTranslatedTexts } from '../domain/showcase-texts';
import type { ShowcaseConfig, ShowcaseContent, ShowcaseItems } from '../domain/showcases';

/**
 * One showcase as buyers see it now: its live version's settings and items, with what a cache of
 * the products built from it keys on. Only a showcase that is live and inside its window, with a
 * live version whose stored settings still pass the schema, is ever answered.
 */
export interface LiveShowcase {
  readonly id: Id<'StorefrontShowcase'>;
  readonly content: ShowcaseContent;
  readonly versionId: Id<'StorefrontShowcaseVersion'>;
  /** Rises on every publish, pause, resume, archive and window change (design section 8). */
  readonly stateCounter: number;
  /** The showcase's own end, or null; a cached answer never outlives it. */
  readonly endsAt: Temporal.Instant | null;
  readonly config: ShowcaseConfig;
  readonly items: ShowcaseItems;
  /**
   * The Reviewed translations of the admin's own title, subtitle and fallback title in the
   * language asked (each absent where not Reviewed: the English shows), or null: no language
   * asked, the default or an unpublished language, nothing translated, or a fault.
   */
  readonly translated: ShowcaseTranslatedTexts | null;
}

/** What search's health job found one live showcase showing (design v5, section 5). */
export interface ShowcaseHealthReport {
  readonly showcaseId: Id<'StorefrontShowcase'>;
  /** The live version and state counter the job built from (from {@link LiveShowcase}). */
  readonly versionId: Id<'StorefrontShowcaseVersion'>;
  readonly stateCounter: number;
  /** Its own source, its fallback, or nothing. */
  readonly shown: 'source' | 'fallback' | 'hidden';
  /** Exactly when hidden: too few items, or a source that could not be read. */
  readonly reason: 'too-few' | 'source-unavailable' | null;
  /** Items buyers would see (0 when hidden). */
  readonly itemCount: number;
}

/**
 * What other modules may ask `storefront`. Nothing here changes a page, and nothing about a
 * shopper is known to storefront; the one write is the showcase health rows of search's job.
 */
export interface StorefrontFacade {
  /**
   * The ids of the placements (the module placements of a page) that buyers are served right now
   * on the page `pageId` in the context's Market: the enabled placements of the page's published
   * version, when the page is live (not archived, inside its live window). Empty for an unknown
   * page, a page of another Market, a page with no published version and an archived or
   * not-yet-live page, so the caller cannot tell those apart. Ids only; no module settings.
   * Rule `anonymous`.
   */
  servedPlacements(
    context: CallContext,
    pageId: Id<'StorefrontPage'>,
  ): Promise<Result<ReadonlySet<string>, AccessDenied>>;

  /**
   * The live showcases among `ids` (at most 8; more, or a malformed id, is not found) in the
   * context's Market, in the order asked, each with its live version's settings and items and the
   * facts a buyer cache keys on (version id, state counter, end). A draft, paused, archived,
   * scheduled, ended, unknown and other-Market showcase are all left out alike, so the caller
   * cannot tell them apart. For search's `GET search/showcases` (showcases phase 1). An
   * `anonymous` / `system` pair: the system actor (search's health job) reaches
   * `storefront.view-live-showcases-system`. With a buyer `language`, each also carries the
   * Reviewed translations of its own texts (showcases phase 2).
   */
  liveShowcases(
    context: CallContext,
    ids: readonly string[],
    language?: string,
  ): Promise<Result<readonly LiveShowcase[], AccessDenied>>;

  /**
   * Every showcase live now in the context's Market, with its live version (search's 15-minute
   * health job). Rule `system`.
   */
  liveShowcasesToCheck(
    context: CallContext,
  ): Promise<Result<readonly LiveShowcase[], AccessDenied>>;

  /**
   * Replaces the Market's showcase health rows with these reports (stale ones dropped). Rule
   * `system`.
   */
  recordShowcaseHealth(
    context: CallContext,
    reports: readonly ShowcaseHealthReport[],
  ): Promise<
    Result<
      { readonly recorded: number },
      | AccessDenied
      | {
          readonly code: 'validation.failed';
          readonly fields: readonly { readonly path: string; readonly code: string }[];
        }
    >
  >;
}

/** Nest token of the {@link StorefrontFacade}, provided and exported by `StorefrontModule`. */
export const STOREFRONT_FACADE = Symbol('STOREFRONT_FACADE');
