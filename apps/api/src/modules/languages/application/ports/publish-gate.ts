import type { CallContext, Id } from '@mondapac/shared-kernel';

/** The gate's answer for one language: ready, or how many checks are still not done. */
export interface PublishGateAnswer {
  readonly ready: boolean;
  readonly checksLeft: number;
  /** Nothing but the legal pages is left; only the owner’s order may go on without them. */
  readonly onlyLegalPagesLeft?: boolean;
  /**
   * The admin who signed the language off as its native reviewer: they may not publish it. Null when nobody
   * did, which who publishes has to say.
   */
  readonly nativeReviewer?: Id<'Account'> | null;
}

/**
 * The pre-publish gate of a language (ADR-0057 decision 7: publish only with a green gate, checked
 * again on the server). Asked before the publish's unit; an error counts as not ready. Bound to
 * `StorePublishGate` (application/gate-flow.ts): site text and buyer emails reviewed, fixed lists,
 * claim words and the lawyer's sign-off of the legal pages.
 */
export interface PublishGate {
  check(context: CallContext, language: string): Promise<PublishGateAnswer>;
  /**
   * The same answer for several languages, for a page that shows them side by side: what they share is
   * read once. A language the Market has not added is left out.
   */
  checkMany(
    context: CallContext,
    languages: readonly string[],
  ): Promise<ReadonlyMap<string, PublishGateAnswer>>;
}

export const PUBLISH_GATE = Symbol('PUBLISH_GATE');
