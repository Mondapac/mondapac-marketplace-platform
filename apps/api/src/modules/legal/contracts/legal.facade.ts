import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { EmailKind } from '../domain/marketing-consent';

/**
 * What other modules may ask `legal` (personalization package 1b). The consent record stays in
 * `legal` (ADR-0020 decision 5); notifications asks before every marketing send and withdraws
 * through the unsubscribe link. Answers carry flags only, never an address.
 */
export interface LegalFacade {
  /**
   * Whether a marketing email of this kind may be sent to this customer account now: true only
   * after an express opt-in to the kind that was not withdrawn. Rule `system`: marketing sends are jobs.
   */
  marketingEmailConsentOf(
    context: CallContext,
    accountId: Id<'Account'>,
    kind: EmailKind,
  ): Promise<Result<{ readonly granted: boolean }, AccessDenied>>;

  /**
   * A page of the customer accounts that agree now to marketing email of this kind, by account id,
   * at most 500 read. Rule `system`: a campaign email is sent by a job, which still asks
   * {@link marketingEmailConsentOf} for each account at its send.
   */
  marketingEmailAudience(
    context: CallContext,
    page: {
      readonly kind: EmailKind;
      readonly after: Id<'Account'> | null;
      readonly limit: number;
    },
  ): Promise<
    Result<
      { readonly accountIds: readonly Id<'Account'>[]; readonly nextAfter: Id<'Account'> | null },
      AccessDenied
    >
  >;

  /**
   * Withdraws the account's marketing email consent for a one-click unsubscribe link. Rule
   * `anonymous`; the caller must have verified the link's signature first. Can only withdraw;
   * `withdrawn` is false when there was nothing to withdraw (a second click).
   */
  withdrawMarketingEmailByLink(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<Result<{ readonly withdrawn: boolean }, AccessDenied>>;

  /**
   * A page of the customer accounts that agreed to marketing email for the first time from `from`
   * until before `to` (31 days at most) and agree to this kind now, by account id, at most 500 read.
   * Email only. Rule `system`: the automatic welcome email is sent by a job, which still asks
   * {@link marketingEmailConsentOf} at its send.
   */
  newMarketingEmailAgreements(
    context: CallContext,
    page: {
      readonly kind: EmailKind;
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: Id<'Account'> | null;
      readonly limit: number;
    },
  ): Promise<
    Result<
      { readonly accountIds: readonly Id<'Account'>[]; readonly nextAfter: Id<'Account'> | null },
      AccessDenied | { readonly code: 'validation.failed' }
    >
  >;

  /**
   * Whether the signed-in customer agreed to marketing notifications on their devices (channel
   * `push`, marketing plan PR 5.5). Rule `own-resources`: the account is the session's.
   */
  ownPushConsent(
    context: CallContext,
  ): Promise<Result<{ readonly granted: boolean }, AccessDenied>>;

  /**
   * The signed-in customer agrees to marketing notifications on their devices, with the version of
   * the words that were shown (`validation.failed` for any other), or takes that back. Rule
   * `own-resources`. Notifications calls it from the switch of a device, never on its own.
   */
  setOwnPushConsent(
    context: CallContext,
    consent: { readonly granted: true; readonly wording: unknown } | { readonly granted: false },
  ): Promise<
    Result<
      { readonly granted: boolean },
      | AccessDenied
      | {
          readonly code: 'validation.failed';
          readonly fields: readonly { readonly path: string; readonly code: string }[];
        }
    >
  >;

  /**
   * Whether a marketing notification of this kind may go to the devices of this customer account
   * now, from the consent of the channel `push` alone. Rule `system`.
   */
  marketingPushConsentOf(
    context: CallContext,
    accountId: Id<'Account'>,
    kind: EmailKind,
  ): Promise<Result<{ readonly granted: boolean }, AccessDenied>>;

  /**
   * A page of the customer accounts that agree now to marketing notifications of this kind, read
   * like {@link marketingEmailAudience}. Whether they still have a device is not legal's to know.
   */
  marketingPushAudience(
    context: CallContext,
    page: Parameters<LegalFacade['marketingEmailAudience']>[1],
  ): ReturnType<LegalFacade['marketingEmailAudience']>;
}

export const LEGAL_FACADE = Symbol('LEGAL_FACADE');
