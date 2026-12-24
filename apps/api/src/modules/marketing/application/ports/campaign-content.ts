import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ContentFacts, ContentKind, ContentRef } from '../../domain/content';

/** A piece of site content as a campaign shows it. */
export interface CampaignContentView extends ContentFacts, ContentRef {
  /** Of the page, popup or showcase, or of the slider that holds the slide. */
  readonly name: string;
  /** A page's address or a slide's words. */
  readonly detail: string | null;
}

/** Why content of a kind cannot be shown: no key to read it, or an outage. */
export type ContentUnread = 'denied' | 'unavailable';

/** Reads site content as the caller (R3). Called outside every unit of marketing. */
export interface CampaignContent {
  /** The pieces named, all of `kind`, by `contentKey`; an unknown one is absent. */
  describe(
    context: CallContext,
    kind: ContentKind,
    refs: readonly ContentRef[],
  ): Promise<Result<ReadonlyMap<string, CampaignContentView>, ContentUnread>>;
}

export const CAMPAIGN_CONTENT = Symbol('MARKETING_CAMPAIGN_CONTENT');
