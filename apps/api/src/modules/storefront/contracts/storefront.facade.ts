import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { Linked, Seo } from '../domain/page-settings';
import type { PagePreviewVersion } from '../domain/page-preview';
import type { ServedSection } from '../domain/layout';
import type { ServedSlot } from '../domain/placements';
import type { PageProgram } from '../domain/plan-modules';
import type { PublicSlider } from '../domain/slider-public';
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

/** A popup buyers may be shown now and its live version (popup upgrade PR 2.1, for engagement's counts). */
export interface LivePopup {
  readonly id: Id<'StorefrontPopup'>;
  readonly versionNo: number;
  /** Whether that version is a sign-up form (guest sign-up PR 1.2). */
  readonly signUpForm: boolean;
}

/**
 * One slider buyers may be shown now, with the ids of its slides that are on and inside their
 * dates (slider PR 4.1, for engagement's counts). Ids only.
 */
export interface LiveSlider {
  readonly id: Id<'StorefrontSlider'>;
  readonly slideIds: readonly string[];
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
 * One version of one page as the buyer site draws it in an admin's Preview window (page editor
 * design v5 section 6): the same shape as the public page answer (`GET storefront/pages/:key`,
 * `GET storefront/landing/:slug`), for the version the preview link was made for.
 */
export interface PagePreviewPage {
  readonly kind: 'system' | 'dynamic';
  readonly key: string | null;
  readonly slug: string | null;
  readonly templateKey: string;
  /** null for a system page: the buyer app names it in the buyer's language. */
  readonly title: string | null;
  readonly seo: Seo;
  readonly linked: Linked | null;
  readonly versionNo: number;
  readonly publishedAt: Temporal.Instant | null;
  readonly slots: readonly ServedSlot[];
  /** Sections and columns per slot, as the public page answers them; null: one column. */
  readonly layout: Readonly<Record<string, readonly ServedSection[]>> | null;
  /** Each published slider as buyers see it now, and each never-published one from its draft. */
  readonly sliders: readonly PublicSlider[];
  /**
   * The programs the plan modules name. `draft`: shown from drafts, or off, so buyers do not see it
   * now; only for an admin who may read the plans. A program that is absent cannot be drawn.
   */
  readonly programs: readonly (PageProgram & { readonly draft: boolean })[];
}

/** A slider of the previewed page that buyers do not see now, for the preview's note. */
export interface PagePreviewSliderNote {
  readonly id: Id<'StorefrontSlider'>;
  /** The admin's own name of the slider. */
  readonly name: string;
  /**
   * `draft`: never published, drawn from its draft; `empty`: no slide of it is live now. Only of
   * the slider whose editor opened the preview: `changes`, published, but drawn with changes that
   * are not; `nothing`, the version it was opened for has no slide to show now. That slider is
   * also drawn while `paused` (`shown`).
   */
  readonly status: 'draft' | 'paused' | 'empty' | 'changes' | 'nothing';
  readonly shown: boolean;
}

/** A showcase of the previewed page that buyers do not see now, for the preview's note. */
export interface PagePreviewShowcaseNote {
  readonly id: Id<'StorefrontShowcase'>;
  /** The admin's own name of the showcase (the preview is an admin's view). */
  readonly name: string;
  /** Its admin status; `draft`: never published, drawn in the preview from its draft. */
  readonly status: 'draft' | 'scheduled' | 'ended' | 'paused' | 'archived';
  /** Whether the preview draws it (only a never-published draft is drawn). */
  readonly shown: boolean;
}

/** What a spent preview link shows: the page version and the showcases to draw on it. */
export interface PagePreviewRead {
  readonly version: PagePreviewVersion | 'earlier';
  readonly page: PagePreviewPage;
  /**
   * The showcases the preview draws, in page order: each live one as buyers see it now, and each
   * never-published draft from its draft (so the admin sees it before publishing it with the page).
   * Ids are those of the page's showcase modules; at most 8.
   */
  readonly showcases: readonly LiveShowcase[];
  readonly notes: readonly PagePreviewShowcaseNote[];
  readonly sliderNotes: readonly PagePreviewSliderNote[];
}

/** The most showcases one {@link StorefrontFacade.handPickedProducts} read takes. */
export const MAX_HAND_PICKED_LISTS = 50;

/** The products of each hand-picked showcase, as its published version lists them. */
export type HandPickedProducts = ReadonlyMap<Id<'StorefrontShowcase'>, readonly Id<'Product'>[]>;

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
   * The published product list of each showcase among `ids` (at most 50; more are not read) whose
   * products an admin picked by hand, for promotions aimed at a collection (marketing plan PR 2.1).
   * Any other showcase, an archived and a never published one, an unknown id and another Market's
   * are left out, all alike. A pause or the showcase's window does not change the answer: a
   * promotion has dates of its own. An `anonymous` / `system` pair. In-process only.
   */
  handPickedProducts(
    context: CallContext,
    ids: readonly string[],
  ): Promise<Result<HandPickedProducts, AccessDenied>>;

  /**
   * The sliders among `ids` (at most 6) that are published, not paused and not archived in the
   * context's Market, each with the slides that are on and inside their dates now; any other id is
   * left out, all alike. Rule `anonymous` (slider PR 4.1: engagement counts only real slides).
   */
  liveSlides(
    context: CallContext,
    ids: readonly string[],
  ): Promise<Result<readonly LiveSlider[], AccessDenied>>;

  /**
   * The popup `id` with the number of its live version, when it is approved, not paused and inside
   * its window in the context's Market; null for any other id, all alike. Rule `anonymous` (popup
   * upgrade PR 2.1: engagement counts only the live version).
   */
  livePopup(context: CallContext, id: string): Promise<Result<LivePopup | null, AccessDenied>>;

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
  /**
   * Spends a page preview link (rule `anonymous`: the buyer site's server sends the token it was
   * opened with) and answers the version it was made for. A token that is malformed, unknown,
   * already spent, expired, of another Market, or whose admin no longer holds a live session and
   * the read permission is `storefront.preview-invalid`, all alike. The token is spent by the
   * first attempt, whatever follows.
   */
  redeemPagePreview(
    context: CallContext,
    token: unknown,
  ): Promise<
    Result<PagePreviewRead, AccessDenied | { readonly code: 'storefront.preview-invalid' }>
  >;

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
