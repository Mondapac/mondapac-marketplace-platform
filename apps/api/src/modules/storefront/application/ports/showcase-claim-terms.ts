import type { CallContext, Result } from '@mondapac/shared-kernel';

/** The only failure: there is no partial answer, and a publish is refused (fail closed). */
export interface ShowcaseClaimTermsUnavailable {
  readonly code: 'claim-text.check-unavailable';
}

/**
 * Whether a showcase text names a certification (design v5, section 7: a title never claims a
 * certification; badges come only from the live evaluation, ADR-0010). Bound to
 * `certification.matchClaimTerms`, so every certification type of the Market and every locale's
 * terms are matched by the one matcher, and no type is named in storefront code. The facade opens
 * a read-only unit of its own: never call it inside a unit of work. The call carries the caller's
 * {@link CallContext} unchanged.
 */
export interface ShowcaseClaimTerms {
  /** Per text, in order: true when a claim term occurs in it. */
  find(
    context: CallContext,
    texts: readonly string[],
  ): Promise<Result<readonly boolean[], ShowcaseClaimTermsUnavailable>>;
}

export const SHOWCASE_CLAIM_TERMS = Symbol('STOREFRONT_SHOWCASE_CLAIM_TERMS');
