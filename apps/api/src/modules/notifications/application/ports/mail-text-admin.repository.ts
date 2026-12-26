import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { MailTextRevision, MailTextRow, StoredMailText } from '../../domain/mail-text';

/** Who writes, and when. */
export interface MailTextWrite {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

/** What the text of a mail became with a change of the text in force. */
export type MailTextInForce = Pick<MailTextRow, 'id' | 'mailId' | 'version' | 'revision'>;

/**
 * `notifications.mail_texts` and its history, for the admin who edits them (ADR-0075). Every write names the
 * version it read and answers false when the row is no longer at it; the row stays locked to the end of the
 * unit after a write.
 */
export interface MailTextAdminRepository {
  /** Every text of the Market, also of a mail that the code no longer has. */
  all(market: MarketContext): Promise<readonly MailTextRow[]>;
  find(market: MarketContext, mailId: string, stateId: string | null): Promise<MailTextRow | null>;
  findById(market: MarketContext, id: Id<'MailText'>): Promise<MailTextRow | null>;

  /** The first draft of a mail; false when somebody else wrote one at the same time. */
  create(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'mailId' | 'stateId'> & { readonly draft: StoredMailText },
    write: MailTextWrite,
  ): Promise<boolean>;

  setDraft(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    draft: StoredMailText | null,
    write: MailTextWrite,
  ): Promise<boolean>;

  /** Puts a text in force (null: the default) as the next version and revision. */
  setPublished(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    published: StoredMailText | null,
    keepsDraft: boolean,
    write: MailTextWrite,
  ): Promise<boolean>;

  /** Takes every text out of force, whatever version it is at. Drafts stay. */
  emptyPublished(market: MarketContext, write: MailTextWrite): Promise<readonly MailTextInForce[]>;

  addRevision(
    market: MarketContext,
    id: Id<'MailText'>,
    revision: Omit<MailTextRevision, 'changedAt' | 'changedBy'>,
    write: MailTextWrite,
  ): Promise<void>;

  revision(
    market: MarketContext,
    id: Id<'MailText'>,
    revision: number,
  ): Promise<MailTextRevision | null>;

  /** The history, newest first, from below `before`. */
  revisions(
    market: MarketContext,
    id: Id<'MailText'>,
    page: { readonly before: number | null; readonly limit: number },
  ): Promise<readonly MailTextRevision[]>;

  /**
   * The newest revision up to `upTo` that changed the meaning, or that was written against another
   * default than `baseFingerprint`; 0 when every one was a small fix. An earlier reset counts too, because no
   * revision says which default it went back to.
   */
  lastMeaningChange(
    market: MarketContext,
    id: Id<'MailText'>,
    upTo: number,
    baseFingerprint: string,
  ): Promise<number>;

  /** When the admin last put one text in force, newest first, after `since`; `all-reset` does not count. */
  publishedSince(
    market: MarketContext,
    by: Id<'Account'>,
    since: Temporal.Instant,
    limit: number,
  ): Promise<readonly Temporal.Instant[]>;
}

export const MAIL_TEXT_ADMIN_REPOSITORY = Symbol('MAIL_TEXT_ADMIN_REPOSITORY');
