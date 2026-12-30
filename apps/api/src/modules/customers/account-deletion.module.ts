import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import {
  ASSISTANT_PRIVACY_FACADE,
  AssistantModule,
  type AssistantPrivacyFacade,
} from '../assistant';
import { CART_PRIVACY_FACADE, CartModule, type CartPrivacyFacade } from '../cart';
import { CATALOG_PRIVACY_FACADE, CatalogModule, type CatalogPrivacyFacade } from '../catalog';
import { ENGAGEMENT_FACADE, EngagementModule, type EngagementFacade } from '../engagement';
import { IDENTITY_FACADE, IdentityModule, type IdentityFacade } from '../identity';
import { LOYALTY_PRIVACY_FACADE, LoyaltyModule, type LoyaltyPrivacyFacade } from '../loyalty';
import {
  MEMBERSHIPS_PRIVACY_FACADE,
  MembershipsModule,
  type MembershipsPrivacyFacade,
} from '../memberships';
import { ORDERING_FACADE, OrderingModule, type OrderingFacade } from '../ordering';
import {
  PROMOTIONS_PRIVACY_FACADE,
  PromotionsModule,
  type PromotionsPrivacyFacade,
} from '../promotions';
import { REVIEWS_FACADE, ReviewsModule, type ReviewsFacade } from '../reviews';
import {
  WALLET_FACADE,
  WALLET_SETTLEMENT_FACADE,
  WalletModule,
  type WalletFacade,
  type WalletSettlementFacade,
} from '../wallet';
import { ACCOUNT_DELETION_PEERS } from './application/ports/account-deletion-peers';
import type { LateBoundAccountDeletionPeers } from './infrastructure/late-bound-account-deletion-peers';
import { EMAIL_CHANGE_PEER } from './application/ports/email-change-peer';
import type { LateBoundEmailChangePeer } from './infrastructure/late-bound-email-change-peer';
import { CustomersModule } from './customers.module';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { CancelEmailChangeOnDeletion } from './application/use-cases/cancel-email-change-on-deletion.use-case';
import { emailChangeOnDeletionSubscriptions } from './presentation/subscribers/email-change-on-deletion.subscriptions';

/**
 * Binds the buyer deletion flow (customers package 5b) to the modules it asks. It is a module of
 * its own because `ordering` imports `customers`: `CustomersModule` provides the use cases, the
 * routes and the job with peers that refuse (fail closed) until this module binds the real
 * `ordering`, `wallet`, `identity`, `engagement`, `reviews` and the privacy facades of catalog,
 * memberships, promotions, loyalty, the assistant and the cart at start, and this module (which imports them all) is registered beside them in
 * `modules/index.ts`. It is not exported from the customers entry point, so no file cycle forms.
 */
@Module({
  imports: [
    CustomersModule,
    IdentityModule,
    WalletModule,
    OrderingModule,
    EngagementModule,
    ReviewsModule,
    CatalogModule,
    MembershipsModule,
    PromotionsModule,
    LoyaltyModule,
    AssistantModule,
    CartModule,
  ],
  providers: [
    // A requested deletion cancels a pending sign-in email change in identity (Hassan R6, L2).
    registerSubscriptionsFrom(
      'customers',
      [CancelEmailChangeOnDeletion],
      (cancel: CancelEmailChangeOnDeletion) => emailChangeOnDeletionSubscriptions(cancel),
    ),
  ],
})
export class CustomersAccountDeletionModule implements OnModuleInit {
  constructor(
    @Inject(ACCOUNT_DELETION_PEERS) private readonly peers: LateBoundAccountDeletionPeers,
    @Inject(EMAIL_CHANGE_PEER) private readonly emailChange: LateBoundEmailChangePeer,
    @Inject(IDENTITY_FACADE) private readonly identity: IdentityFacade,
    @Inject(WALLET_FACADE) private readonly wallet: WalletFacade,
    @Inject(WALLET_SETTLEMENT_FACADE) private readonly settlement: WalletSettlementFacade,
    @Inject(ORDERING_FACADE) private readonly ordering: OrderingFacade,
    @Inject(ENGAGEMENT_FACADE) private readonly engagement: EngagementFacade,
    @Inject(REVIEWS_FACADE) private readonly reviews: ReviewsFacade,
    @Inject(CATALOG_PRIVACY_FACADE) private readonly catalog: CatalogPrivacyFacade,
    @Inject(MEMBERSHIPS_PRIVACY_FACADE) private readonly memberships: MembershipsPrivacyFacade,
    @Inject(PROMOTIONS_PRIVACY_FACADE) private readonly promotions: PromotionsPrivacyFacade,
    @Inject(LOYALTY_PRIVACY_FACADE) private readonly loyalty: LoyaltyPrivacyFacade,
    @Inject(ASSISTANT_PRIVACY_FACADE) private readonly assistant: AssistantPrivacyFacade,
    @Inject(CART_PRIVACY_FACADE) private readonly cart: CartPrivacyFacade,
  ) {}

  onModuleInit(): void {
    // The admin email change (customers admin email change) asks identity only.
    this.emailChange.bind(this.identity);
    this.peers.bind({
      identity: this.identity,
      wallet: this.wallet,
      settlement: this.settlement,
      ordering: this.ordering,
      engagement: this.engagement,
      reviews: this.reviews,
      catalog: this.catalog,
      memberships: this.memberships,
      promotions: this.promotions,
      loyalty: this.loyalty,
      assistant: this.assistant,
      cart: this.cart,
    });
  }
}
