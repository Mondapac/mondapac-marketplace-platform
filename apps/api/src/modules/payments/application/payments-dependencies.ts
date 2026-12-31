import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { SecurityEvents } from '../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { IdentityFacade } from '../../identity';
import type { OrderingFacade } from '../../ordering';
import type { ConnectedAccountStore } from './ports/connected-account-store';
import type { ConnectGateway } from './ports/connect-gateway';
import type { DisputeStore } from './ports/dispute-store';
import type { ExternalAccountKeyring } from './ports/external-account-keyring';
import type { FeeStore } from './ports/fee-store';
import type { PaymentsPolicy } from './ports/payments-policy';
import type { PayoutAccountReportStore } from './ports/payout-account-report-store';
import type { StripeDisputeReader } from './ports/stripe-dispute-reader';
import type { StripeEventInbox } from './ports/stripe-event-inbox';
import type { StripeIntentReader } from './ports/stripe-intent-reader';
import type { StripeSignature } from './ports/stripe-signature';
import type { StripeTransferGateway } from './ports/transfer-gateway';
import type { TransferPermitStore } from './ports/transfer-permit-store';
import type { TransferStore } from './ports/transfer-store';

/** What every payments use case is built from. */
export interface PaymentsDependencies {
  readonly unitOfWork: UnitOfWork;
  /** Whether this server takes real money (`STRIPE_MODE`, ADR-0086); an object of the other mode is not ours. */
  readonly liveMode: boolean;
  readonly inbox: StripeEventInbox;
  readonly signature: StripeSignature;
  readonly reader: StripeIntentReader;
  readonly disputeReader: StripeDisputeReader;
  readonly disputes: DisputeStore;
  /** Stripe's fees and what is still to read of them (net revenue PR 1.3). */
  readonly fees: FeeStore;
  /** Payments' own outbox (package 8a: `payments.dispute-changed.v1`). */
  readonly outbox: OutboxWriter;
  readonly ordering: OrderingFacade;
  readonly accounts: ConnectedAccountStore;
  readonly connect: ConnectGateway;
  /** "This wasn't me": the reported changes of payout accounts (condition HP-2). */
  readonly reports: PayoutAccountReportStore;
  /** Package 6c: the transfers to sellers, Stripe's transfers API and the keys of the account hash. */
  readonly transfers: TransferStore;
  /** The one-time permits of transfers above the Market's limit (accounting 0.4). */
  readonly permits: TransferPermitStore;
  readonly transferGateway: StripeTransferGateway;
  readonly keyring: ExternalAccountKeyring;
  readonly policy: PaymentsPolicy;
  /**
   * What payments asks of identity: the actor's factor state, a recent-confirmation check, and
   * the Seller Owner's own address that Stripe requires to create the payout account.
   */
  readonly identity: Pick<
    IdentityFacade,
    'describeActor' | 'confirmSecondFactor' | 'ownOwnerEmail'
  >;
  readonly audit: AuditWriter;
  readonly securityEvents: SecurityEvents;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
