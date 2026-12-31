import type { Result } from '@mondapac/shared-kernel';
import type { AccountSnapshot } from '../../domain/connected-account';

export type ConnectFailure =
  /** Stripe could not be reached or answered with an error: try again later. */
  | {
      readonly code: 'payment.provider-unavailable';
      /** True when Stripe answered with an error status (not a timeout or a lost connection). */
      readonly answered?: boolean;
    }
  /** Stripe refused the request: do not repeat it unchanged. */
  | {
      readonly code: 'payment.provider-rejected';
      /** Stripe gave one of the reasons the call asked about. */
      readonly named?: boolean;
    };

export type CloseFailure = ConnectFailure | { readonly code: 'balance-remaining' };

export interface AccountClosure {
  readonly closed: boolean;
  /** Null once the account is closed: Stripe erases the metadata then. */
  readonly metadataMarketId: string | null;
  readonly metadataSellerId: string | null;
}

/** The payout schedules payments sets: `manual` pauses payouts, the other is the Market's own. */
export type NormalPayoutSchedule = 'daily';
export type PayoutSchedule = 'manual' | NormalPayoutSchedule;

/** What payments asks Stripe about connected accounts, in the mode of this server (ADR-0086). */
export interface ConnectGateway {
  /**
   * Creates an account with the Express Dashboard and the recipient configuration (Accounts v2,
   * `stripe_balance.stripe_transfers`). The key makes a repeated call return the same account; it
   * is stored before the call and never replaced. `contactEmail` is the Seller Owner's verified
   * address, which Stripe requires: personal data, sent to Stripe only, never logged or stored.
   */
  createAccount(request: {
    readonly idempotencyKey: string;
    readonly country: string;
    readonly marketId: string;
    readonly sellerId: string;
    readonly contactEmail: string;
  }): Promise<Result<{ readonly accountRef: string }, ConnectFailure>>;

  /** A one-time hosted onboarding (or update) page; the URL is returned, never stored. */
  createAccountLink(request: {
    readonly accountRef: string;
    readonly kind: 'onboarding' | 'update';
    readonly returnUrl: string;
    readonly refreshUrl: string;
  }): Promise<Result<{ readonly url: string }, ConnectFailure>>;

  /** The account as Stripe reports it now. */
  readAccount(accountRef: string): Promise<Result<AccountSnapshot, ConnectFailure>>;

  /**
   * Whose account this is and whether it is closed. Stripe still says so of a closed account, which
   * {@link readAccount} no longer shows. Refused for an account the key has nothing to do with.
   */
  closureOf(accountRef: string): Promise<Result<AccountClosure, ConnectFailure>>;

  /** Whether money, also money owed, is still in the account at Stripe, in any currency. */
  hasBalance(accountRef: string): Promise<Result<boolean, ConnectFailure>>;

  /**
   * Closes the account at Stripe, for good. `balance-remaining`: Stripe keeps it open for money or a
   * payment that is still in it. A repeated call on a closed account is refused: ask {@link closureOf}.
   */
  closeAccount(accountRef: string): Promise<Result<void, CloseFailure>>;

  /**
   * Sets the account's payout schedule (`manual` pauses Stripe payouts). The key makes a repeated
   * call a no-op; only the `payments.sync-payout-schedules` job calls it.
   */
  setPayoutSchedule(
    accountRef: string,
    schedule: PayoutSchedule,
    idempotencyKey: string,
  ): Promise<Result<void, ConnectFailure>>;
}

export const CONNECT_GATEWAY = Symbol('CONNECT_GATEWAY');
