import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/**
 * What the assistant does for a buyer's account erasure (customers account deletion). Runs one use
 * case with the caller's `CallContext` unchanged; rule `system`. Not exposed over HTTP.
 */
export interface AssistantPrivacyFacade {
  /** Deletes every conversation of the buyer with its messages and key. Safe to run twice. */
  forgetBuyer(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly conversations: number }, { readonly code: string }>>;
}

/** Nest token of the {@link AssistantPrivacyFacade}, provided and exported by `AssistantModule`. */
export const ASSISTANT_PRIVACY_FACADE = Symbol('ASSISTANT_PRIVACY_FACADE');
