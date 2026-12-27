import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PlacedOrders } from '../contracts/placed-orders.contract';
import type { UsualCommission } from '../contracts/usual-commission.contract';
import type { AdviserAnswerRepository } from './ports/adviser-answers';
import type { AdminNames } from './ports/admin-names';
import type { CommissionTaxRule } from './ports/commission-tax-rule';
import type { OwnRegistrationRepository } from './ports/own-registrations';
import type { RateVersionRepository } from './ports/rate-version.repository';
import type { SellerRegistrations } from './ports/seller-registrations';
import type { TaxPolicy } from './ports/tax-policy';
import type { SecondAdminPolicy } from './ports/second-admin-policy';

/** What every tax use case may need; one object built from the same ports. */
export interface TaxDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly versions: RateVersionRepository;
  readonly ownRegistrations: OwnRegistrationRepository;
  readonly placedOrders: PlacedOrders;
  /** Which answers of the tax adviser are confirmed. */
  readonly answers: Pick<AdviserAnswerRepository, 'confirmed'>;
  readonly commissionTaxRule: CommissionTaxRule;
  readonly policy: TaxPolicy;
  readonly registrations: SellerRegistrations;
  readonly adminNames: AdminNames;
  readonly secondAdmin: SecondAdminPolicy;
  readonly usualCommission: UsualCommission;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
