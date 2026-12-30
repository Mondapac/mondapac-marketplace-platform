import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { SecurityEvents } from '../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PayoutTermsResolver } from './payout-terms-resolver';
import type { CommissionDocumentTasks } from './ports/commission-documents';
import type { CommissionPolicy } from './ports/commission-policy';
import type { EligibilityAnchorRepository } from './ports/eligibility-anchor.repository';
import type { LedgerRepository } from './ports/ledger.repository';
import type { CreditBooks, MoneyBooksReader } from './ports/money-books';
import type { MoneyCheckSource } from './ports/money-check-source';
import type { MoneyCheckRepository } from './ports/money-check.repository';
import type { PayoutCursorRepository } from './ports/payout-cursor.repository';
import type {
  PaymentsPayouts,
  PayoutPolicy,
  PayoutPrerequisites,
  SellerPayoutAccess,
} from './ports/payout-gateways';
import type { PayoutFundingRepository } from './ports/payout-funding.repository';
import type { PayoutHoldRepository } from './ports/payout-hold.repository';
import type { PayoutRepository } from './ports/payout.repository';
import type { AdminNames } from './ports/admin-names';
import type { OrderLabels } from './ports/order-labels';
import type { SellerNames } from './ports/seller-names';

/** What the payout use cases need (package 6d); built from the same ports as the others. */
export interface PayoutDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payouts: PayoutRepository;
  /** Mondapac's invoice for the commission is owed from the moment a payout is final (tax 3.5). */
  readonly documents: CommissionDocumentTasks;
  readonly cursors: PayoutCursorRepository;
  /** What the last run found about the platform's Stripe balance. */
  readonly funding: PayoutFundingRepository;
  readonly ledger: LedgerRepository;
  readonly anchors: EligibilityAnchorRepository;
  readonly holds: PayoutHoldRepository;
  readonly terms: PayoutTermsResolver;
  readonly policy: CommissionPolicy;
  readonly payoutPolicy: PayoutPolicy;
  readonly access: SellerPayoutAccess;
  readonly prerequisites: PayoutPrerequisites;
  readonly payments: PaymentsPayouts;
  readonly sellerNames: SellerNames;
  /** Ordering's references of the orders on an admin page. */
  readonly orderLabels: OrderLabels;
  readonly adminNames: AdminNames;
  readonly securityEvents: SecurityEvents;
  /** Spends the admin step-up of an approval once, in the approval's own unit. */
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** The nightly money check (accounting 1.3) also has its results and payments' comparison. */
export interface MoneyCheckDependencies extends PayoutDependencies {
  readonly moneyChecks: MoneyCheckRepository;
  readonly moneySource: MoneyCheckSource;
}

/** The checks of our own books (accounting 1.4) store their results as the nightly check does. */
export interface MoneyBooksDependencies extends MoneyCheckDependencies {
  readonly books: MoneyBooksReader;
  readonly credit: CreditBooks;
}
