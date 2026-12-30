import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Whether a name holds a certification term of the Market (`certification.matchClaimTerms`, the
 * check store texts and product texts pass). `null` when it could not be asked: the caller refuses
 * the save. Called before any unit opens, because the facade opens one of its own.
 */
export interface NameClaimCheck {
  holdsClaim(context: CallContext, name: string): Promise<boolean | null>;
}

export const NAME_CLAIM_CHECK = Symbol('PROMOTIONS_NAME_CLAIM_CHECK');
