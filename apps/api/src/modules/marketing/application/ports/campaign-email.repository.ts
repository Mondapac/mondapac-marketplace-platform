import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  CampaignEmailRecord,
  EmailCount,
  EmailSample,
  RecipientCounts,
  RecipientState,
} from '../../domain/campaign-email';

/** An email of the Market that nobody else approved, as the limit for one person counts it. */
export interface UnapprovedEmail {
  readonly id: Id<'CampaignEmail'>;
  readonly audience: number;
}

/**
 * The emails of campaigns and what became of each recipient. A change of an email names the version
 * it was decided on: `false` means another change was faster and nothing was written. The count, the
 * sample, the cursor and the counts of a send do not raise the version.
 */
export interface CampaignEmailRepository {
  ofCampaign(
    market: MarketContext,
    campaignId: Id<'Campaign'>,
  ): Promise<readonly CampaignEmailRecord[]>;
  find(market: MarketContext, id: Id<'CampaignEmail'>): Promise<CampaignEmailRecord | null>;
  insert(market: MarketContext, email: CampaignEmailRecord): Promise<void>;
  /** Writes everything but the results and the cursor over the version before it. */
  update(market: MarketContext, email: CampaignEmailRecord): Promise<boolean>;
  deleteDraft(market: MarketContext, id: Id<'CampaignEmail'>, version: number): Promise<boolean>;

  /** Keeps a sample while the draft still has the content it was made of. */
  saveSample(market: MarketContext, id: Id<'CampaignEmail'>, sample: EmailSample): Promise<boolean>;
  /** Keeps a count while the draft still has the content it was made of, and ends the work on it. */
  saveCount(market: MarketContext, id: Id<'CampaignEmail'>, count: EmailCount): Promise<boolean>;
  /** Asks the job to count a draft now. */
  askCount(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    version: number,
    at: Temporal.Instant,
  ): Promise<boolean>;

  /** Emails with a send inside the window that go, or went, out without a second person. */
  unapprovedBetween(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly UnapprovedEmail[]>;

  /** Emails whose next step is due, the longest waiting first. */
  due(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly CampaignEmailRecord[]>;
  /** Moves the cursor of a running send from where the run found it; false when it moved. */
  advance(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    from: Id<'Account'> | null,
    to: Id<'Account'> | null,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** Lets the job look at an email again at a later time, or never. */
  workAgain(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    version: number,
    at: Temporal.Instant | null,
  ): Promise<void>;
  /** The final counts of an ended email. */
  saveResults(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    results: RecipientCounts,
    nextWorkAt: Temporal.Instant,
  ): Promise<void>;

  /** The accounts of a page that already have a row. */
  recipientsAmong(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlySet<Id<'Account'>>>;
  /** Writes the row of a recipient; false when there is one already, so nobody is mailed twice. */
  addRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
    state: RecipientState,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** Settles a TAKEN recipient. */
  settleRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
    state: RecipientState,
  ): Promise<void>;
  /** Gives a TAKEN recipient back: the mail surely did not leave. */
  releaseRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
  ): Promise<void>;
  countRecipients(
    market: MarketContext,
    ids: readonly Id<'CampaignEmail'>[],
  ): Promise<ReadonlyMap<Id<'CampaignEmail'>, RecipientCounts>>;
  /** Deletes up to `limit` rows of an ended email; how many it deleted. */
  purgeRecipients(market: MarketContext, id: Id<'CampaignEmail'>, limit: number): Promise<number>;
}

export const CAMPAIGN_EMAIL_REPOSITORY = Symbol('CAMPAIGN_EMAIL_REPOSITORY');
