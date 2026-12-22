import type { Clock } from '@mondapac/shared-kernel';
import type { ListPhotoPreparer, ListPhotoRuntime } from './ports/list-photo';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { ChangeTrail } from '../../../platform/audit/change-trail';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AssistantBlockedWords } from './ports/blocked-words';
import type { AssistantRuntime } from './ports/assistant-runtime';
import type { AssistantSettingsRepository } from './ports/assistant-settings.repository';
import type { AssistantTools } from './ports/assistant-tools';
import type { ConversationRepository } from './ports/conversation.repository';
import type { FeedbackRepository } from './ports/feedback.repository';
import type { InsightsRepository } from './ports/insights.repository';
import type { GuestTokens } from './ports/guest-tokens';
import type { MarketCalendar } from './ports/market-calendar';
import type { MessageLimits } from './ports/message-limits';
import type { PreviewTokens } from './ports/preview-tokens';
import type { QuickPrompts } from './ports/quick-prompts';
import type { SpendRepository } from './ports/spend.repository';
import type {
  SellerAssistantEntitlements,
  SellerAssistantRuntime,
  SellerFileRuntime,
  SellerAssistantTools,
  SellerSettingsRepository,
  SellerUsageRepository,
} from './ports/seller-assistant';
import type { ChangeSetAccess, ChangeSetRepository } from './ports/change-set.repository';
import type { PriceListSource } from './ports/price-list-source';
import type { SellerTodaySource } from './ports/seller-today';

/** What every assistant use case may need; one object built from the same ports. */
export interface AssistantDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settings: AssistantSettingsRepository;
  readonly runtime: AssistantRuntime;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly conversations: ConversationRepository;
  readonly spend: SpendRepository;
  readonly feedback: FeedbackRepository;
  readonly insights: InsightsRepository;
  readonly tools: AssistantTools;
  readonly limits: MessageLimits;
  readonly guestTokens: GuestTokens;
  readonly calendar: MarketCalendar;
  /** The internal preview token: issued to an admin, verified on the storefront. */
  readonly previewTokens: PreviewTokens;
  /** assistant's own outbox: the spend-cap event, in the unit that counted the turn. */
  readonly outbox: OutboxWriter;
  /** The storefront's fixed quick prompts, in the buyer's language. */
  readonly quickPrompts: QuickPrompts;
  /** "Last changed by" and the history of the settings, from this module's audit rows. */
  readonly trail: ChangeTrail;
  /** The admin's fresh two-step proof, spent when the assistant is switched on (G4d3). */
  readonly stepUp: StepUpProofConsumer;
  /** The live blocked words of the assistant area (unified blocked words, phase 5). */
  readonly blockedWords: AssistantBlockedWords;
  /** The seller assistant (phase 0): the Market's settings, a seller's use, plan and model. */
  readonly sellerSettings: SellerSettingsRepository;
  readonly sellerUsage: SellerUsageRepository;
  readonly sellerEntitlements: SellerAssistantEntitlements;
  readonly sellerRuntime: SellerAssistantRuntime;
  /** The model that reads a picture or PDF of a price list (phase 4). */
  readonly sellerFileRuntime: SellerFileRuntime;
  /** The model that reads a buyer's photo of a shopping list, and the photo's preparer (stage 3). */
  readonly listPhotoRuntime: ListPhotoRuntime;
  readonly listPhotoPreparer: ListPhotoPreparer;
  readonly sellerTools: SellerAssistantTools;
  /** The ChangeSet engine's store and the caller's price, stock and draft rights (phase 1). */
  readonly changeSets: ChangeSetRepository;
  /** The price list reader's reads of catalog and the Market (phase 1, PR 5). */
  readonly priceLists: PriceListSource;
  readonly changeSetAccess: ChangeSetAccess;
  /** The Today card's counts from catalog and inventory (phase 3). */
  readonly sellerToday: SellerTodaySource;
}
