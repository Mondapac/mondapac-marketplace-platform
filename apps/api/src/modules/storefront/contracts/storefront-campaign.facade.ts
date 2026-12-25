import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The site content a marketing campaign may hold (marketing plan PR 4.2). */
export const CAMPAIGN_CONTENT_KINDS = ['PAGE', 'POPUP', 'SLIDE', 'SHOWCASE'] as const;
export type CampaignContentKind = (typeof CAMPAIGN_CONTENT_KINDS)[number];

/** The most items one read answers; more is refused as a programming error. */
export const MAX_CAMPAIGN_CONTENT_READ = 50;

/**
 * One piece of content. `slideId` names the slide inside the slider `id` for a SLIDE, and is null
 * for the other kinds.
 */
export interface CampaignContentRef {
  readonly kind: CampaignContentKind;
  readonly id: string;
  readonly slideId: string | null;
}

/** What a campaign shows of one piece of content. Its own editor decides all of it. */
export interface CampaignContentFacts extends CampaignContentRef {
  /** The admins' name: of the page, popup or showcase, or of the slider that holds the slide. */
  readonly name: string;
  /** The page's address, or the words of the slide; null: none. */
  readonly detail: string | null;
  readonly status: 'draft' | 'pending' | 'scheduled' | 'live' | 'ended' | 'paused' | 'archived';
  /** Its own window; null: open. */
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  /** False: a showcase or slider that no published page shows. True for a page and a popup. */
  readonly placed: boolean;
  /** The delivery area codes a popup is limited to, empty for all; null for the other kinds. */
  readonly areas: readonly string[] | null;
}

/**
 * What `marketing` reads of the site content linked to a campaign. The caller's `CallContext`
 * passes through unchanged.
 */
export interface StorefrontCampaignFacade {
  /**
   * The facts of the named content of one kind, in no defined order; one that is unknown, of
   * another Market, or (a page) no landing page is absent. Needs the read key of the kind:
   * `storefront.page.read`, `.popup.read`, `.slide.read` or `.showcase.read`. One read-only unit,
   * so never call it inside one.
   */
  contentOf(
    context: CallContext,
    kind: CampaignContentKind,
    refs: readonly CampaignContentRef[],
  ): Promise<Result<readonly CampaignContentFacts[], AccessDenied>>;
}

/** Nest token of the {@link StorefrontCampaignFacade}, exported by `StorefrontModule`. */
export const STOREFRONT_CAMPAIGN_FACADE = Symbol('STOREFRONT_CAMPAIGN_FACADE');
