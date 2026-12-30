import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { MarketDefaultLanguage } from './ports/market-default-language';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import type { PanelLanguageRepository } from './ports/panel-language.repository';
import type { PublishGate } from './ports/publish-gate';
import type { SignOffRepository } from './ports/sign-off.repository';

/** What every languages use case may need; one object built from the same ports. */
export interface LanguagesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly languages: MarketLanguageRepository;
  /** The languages' states on the two panels; a language in use there is not removed. */
  readonly panels: PanelLanguageRepository;
  readonly defaults: MarketDefaultLanguage;
  readonly gate: PublishGate;
  /** The native review as it stands inside the publish's own unit. */
  readonly signOffs: Pick<SignOffRepository, 'nativeReview'>;
  readonly audit: AuditWriter;
  /** languages' own outbox: one event per transition, written in the unit of the change. */
  readonly outbox: OutboxWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}
