import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { SheetWriter } from '../../../platform/list-export';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CampaignContent } from './ports/campaign-content';
import type { CampaignOffers } from './ports/campaign-offers';
import type { CampaignRepository } from './ports/campaign.repository';
import type { DeliveryZones } from './ports/delivery-zones';
import type { MarketingPolicy } from './ports/marketing-policy';
import type { OccasionDatesRepository } from './ports/occasion-dates.repository';
import type { OccasionRepository } from './ports/occasion.repository';

/** What every marketing use case may need; one object built from the same ports. */
export interface MarketingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly campaigns: CampaignRepository;
  readonly occasions: OccasionRepository;
  readonly occasionDates: OccasionDatesRepository;
  readonly offers: CampaignOffers;
  readonly content: CampaignContent;
  readonly zones: DeliveryZones;
  readonly policy: MarketingPolicy;
  /** Spends an admin's fresh two-step proof inside the use case's own unit. */
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly sheetWriter: SheetWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
