import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuthorisationCheck, StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { SystemRequestRecorder } from '../../system-requests';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MarketCommissionReader } from './market-commission-reader';
import type { PayoutTermsResolver } from './payout-terms-resolver';
import type { CommissionCategories } from './ports/commission-categories';
import type { CommissionDocumentTasks } from './ports/commission-documents';
import type { CommissionPolicy, CommissionRewardTax } from './ports/commission-policy';
import type { CommissionTaxRules } from './ports/commission-tax';
import type { CommissionRewardRepository } from './ports/commission-reward.repository';
import type { DisputeRepository } from './ports/dispute.repository';
import type { EligibilityAnchorRepository } from './ports/eligibility-anchor.repository';
import type { PayoutCursorRepository } from './ports/payout-cursor.repository';
import type { OfferCategoryRepository } from './ports/offer-category.repository';
import type { PayoutHoldRepository } from './ports/payout-hold.repository';
import type { SellerSettingRepository } from './ports/seller-setting.repository';
import type { AdminNames } from './ports/admin-names';
import type { LedgerRepository } from './ports/ledger.repository';
import type { SellerDirectory } from './ports/seller-directory';

/** What every commission-payouts use case may need; one object built from the same ports. */
export interface CommissionPayoutsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ledger: LedgerRepository;
  /** The document owed for commission a refund gives back (tax 3.5). */
  readonly documents: CommissionDocumentTasks;
  /** What sellers do not have to pay of their commission (marketing plan PR 3.6). */
  readonly rewards: CommissionRewardRepository;
  /** The tax on the commission (ADR-0073 decision 7). */
  readonly commissionTax: CommissionTaxRules;
  readonly policy: CommissionPolicy & CommissionRewardTax;
  /** The categories of a product, for the difference of a category (ADR-0077). Never inside a unit. */
  readonly categories: CommissionCategories;
  /** What each Offer pays by after a move into another category. Inside an open unit. */
  readonly offerCategories: OfferCategoryRepository;
  /** The Market's general rate and exclusive rule, dated (ADR-0077). Inside an open unit. */
  readonly marketCommission: MarketCommissionReader;
  /** A seller's own payout terms and commission rate, dated (ADR-0077). */
  readonly sellerSettings: SellerSettingRepository;
  /** The payout terms through time: the seller's own values over the Market's. */
  readonly terms: PayoutTermsResolver;
  readonly anchors: EligibilityAnchorRepository;
  readonly holds: PayoutHoldRepository;
  /** The lost-chargeback decisions of a seller, for the payout anchor (Hassan L-6). */
  readonly disputes: Pick<DisputeRepository, 'decisionsForSeller'>;
  readonly sellers: SellerDirectory;
  readonly names: AdminNames;
  /** The payout schedule cursors: created with a seller's first anchor, reset by a terms change. */
  readonly cursors: PayoutCursorRepository;
  readonly outbox: OutboxWriter;
  /** Asked by a reverter: whether the deciding admin may change this setting of a seller. */
  readonly authorisation: AuthorisationCheck;
  /** Spends the admin step-up of a protected action once, in the action's own unit. */
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  /** Opens the review of a rate or terms change in Admin Inbox › System requests (area money). */
  readonly review: SystemRequestRecorder;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
