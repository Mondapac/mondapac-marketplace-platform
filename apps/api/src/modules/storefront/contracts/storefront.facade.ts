import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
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
}

/**
 * What other modules may ask `storefront`. Read-only: nothing here changes a page, and nothing
 * about a shopper is known to storefront.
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
   * cannot tell them apart. For search's `GET search/showcases` (showcases phase 1). Rule
   * `anonymous`.
   */
  liveShowcases(
    context: CallContext,
    ids: readonly string[],
  ): Promise<Result<readonly LiveShowcase[], AccessDenied>>;
}

/** Nest token of the {@link StorefrontFacade}, provided and exported by `StorefrontModule`. */
export const STOREFRONT_FACADE = Symbol('STOREFRONT_FACADE');
