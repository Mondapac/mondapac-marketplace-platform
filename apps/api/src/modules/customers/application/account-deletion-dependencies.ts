import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  AssistantPeer,
  CartPeer,
  EngagementPeer,
  IdentityPeer,
  OrderingPeer,
  LoyaltyPeer,
  PromotionsPeer,
  ReviewsPeer,
  SettlementPeer,
  CatalogPeer,
  MembershipsPeer,
  WalletPeer,
} from './ports/account-deletion-peers';
import type { AccountDeletionRequestRepository } from './ports/account-deletion-request.repository';
import type { AccountDeletionSettingsRepository } from './ports/account-deletion-settings.repository';
import type { AddressRepository } from './ports/address.repository';
import type { FoodPreferencesRepository } from './ports/food-preferences.repository';
import type { CustomerReadModelRepository } from './ports/customer-read-models.repository';

/**
 * What the buyer deletion flow needs (package 5b): its own ports and the facades of the modules it
 * asks, as local peer interfaces bound at start by `CustomersAccountDeletionModule` (customers
 * cannot import `ordering` without a cycle, as `ordering` imports customers). A separate object
 * from `CustomersDependencies`, which the address book use cases share.
 */
export interface AccountDeletionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly requests: AccountDeletionRequestRepository;
  readonly addresses: AddressRepository;
  /** The customers read models: the erased account's rows are removed in the erasure unit. */
  readonly readModels: CustomerReadModelRepository;
  /** The buyer's food preferences (DA5): removed in the erasure unit. */
  readonly foodPreferences: FoodPreferencesRepository;
  readonly accountDeletionSettings: AccountDeletionSettingsRepository;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  /** Ends the other sessions and, for the job, erases the account (key destroyed). */
  readonly identity: IdentityPeer;
  /** The wallet balance, a blocker. */
  readonly wallet: WalletPeer;
  /** When the buyer's credit was last settled: the email about it goes out before the erasure. */
  readonly settlement: SettlementPeer;
  /** Open orders and pending refunds, blockers. */
  readonly ordering: OrderingPeer;
  /** Forgets the account's behaviour. */
  readonly engagement: EngagementPeer;
  /** Detaches the author from the account's reviews and ratings (they stay as "Former customer"). */
  readonly reviews: ReviewsPeer;
  /** Removes the account id from the account's diet reports (FE-20261220-diet-report-retention-erasure). */
  readonly catalog: CatalogPeer;
  readonly memberships: MembershipsPeer;
  readonly promotions: PromotionsPeer;
  readonly loyalty: LoyaltyPeer;
  /** Deletes the account's conversations with the shopping assistant and their keys. */
  readonly assistant: AssistantPeer;
  /** Deletes the account's carts and saved items. */
  readonly cart: CartPeer;
  /**
   * Spends the admin step-up proof of an admin request or cancel once, inside the unit that saves it
   * (package 5c; identity implements it, the same consumer the setting change uses).
   */
  readonly stepUp: StepUpProofConsumer;
}
