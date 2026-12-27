import type { MarketId } from '@mondapac/shared-kernel';
import type { MailFamily } from './layout/email-tokens';
import type { MailId } from './texts/mail-registry';

/**
 * Why an address gets no mail: `bounce`, its mailbox does not exist or refuses for good;
 * `complaint`, its owner marked a mail of ours as spam.
 */
export const MAIL_BLOCK_REASONS = ['bounce', 'complaint'] as const;
export type MailBlockReason = (typeof MAIL_BLOCK_REASONS)[number];

export interface MailToCheck {
  readonly mail: MailId;
  readonly family: MailFamily;
  readonly marketId: MarketId;
  readonly to: string;
}

/**
 * The addresses that bounced or complained, kept by `notifications` (as one-way marks). Asked before
 * each mail that goes out through Amazon SES.
 */
export interface MailBlocks {
  /** What stops this mail to this address now, or null. */
  stopping(mail: MailToCheck): Promise<MailBlockReason | null>;
}

/** Nest token of the {@link MailBlocks}; `app.module.ts` names the module that provides it. */
export const MAIL_BLOCKS = Symbol('MAIL_BLOCKS');
