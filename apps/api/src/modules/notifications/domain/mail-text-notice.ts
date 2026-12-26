// The mail to the publishers of email texts when a text in force changed (email texts plan PR 1.1). It
// says which email, who and when, and what to do when nobody meant it; the words themselves stay in the
// panel. Its own text is view-only: whoever takes over an admin's account cannot disarm it.
import type { Temporal } from '@mondapac/shared-kernel';
import type { MailTextAction } from './mail-text';
import { renderTemplate } from './message-templates';
import type { ComposedMail } from './order-mail';

const SUMMARY: Readonly<Record<MailTextAction, string>> = {
  published: 'An admin published a new text for an email. It is sent from now on.',
  reset: 'An admin put an email back on its default text. It is sent from now on.',
  'all-reset': 'An admin put every edited email back on its default text at once.',
};

export interface MailTextNotice {
  readonly action: MailTextAction;
  /** The email, by the name the panel gives it, or how many of them. */
  readonly emails: string;
  readonly changedByName: string | null;
  readonly at: Temporal.Instant;
  readonly timezone: string;
  readonly marketId: string;
  readonly locale: string;
}

export function mailTextNotice(notice: MailTextNotice): ComposedMail {
  const local = notice.at.toZonedDateTimeISO(notice.timezone);
  return renderTemplate('mail-text-changed', notice.locale, {
    summary: SUMMARY[notice.action],
    emails: notice.emails,
    // On one line whatever an admin is called, and never a link.
    changedBy: (notice.changedByName ?? 'An admin').replace(/[^\p{L}\p{M}\p{N}' -]+/gu, ' ').trim(),
    at: `${local.toPlainDate().toString()} ${local.toPlainTime().toString({ smallestUnit: 'minute' })} (${notice.timezone})`,
    marketId: notice.marketId,
  });
}
