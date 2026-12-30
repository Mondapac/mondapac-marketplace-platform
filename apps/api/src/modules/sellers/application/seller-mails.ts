import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { STATE_PARTS } from '../../../platform/mail/texts/english-parts/store-mails';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import { STEPS_TOTAL, type ReminderStanding } from '../domain/application-reminder';

// The mails of this module to a seller's Owner (docs/modules/notifications/mail-texts.md): each function
// gives the values of one mail; its words are in platform/mail/texts/english-parts/store-mails.ts, or are
// the ones an admin put in force (`edited`). English only (sellers get English, john 11 Nov); no markup.

/** What became of the seller's business activity change request (business activities v2 phase 3). */
export const activityRequestMail = (
  facts: {
    readonly outcome: 'approved' | 'turned-down';
    /** The main activity's name after the decision; null when the store has none. */
    readonly main: string | null;
    /** The other activities' names after the decision. */
    readonly others: readonly string[];
    /** The admin's reason (a turn-down always has one). */
    readonly reason: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    `sellers.activity-request.${facts.outcome}`,
    null,
    {
      mainActivity: facts.main ?? 'none',
      otherActivities: facts.others.length === 0 ? 'none' : facts.others.join(', '),
      reason: facts.reason ?? '',
    },
    edited,
  );

/** An admin switched AI on for the seller (Hassan L4 on PR 860). It holds no value of the seller. */
export const aiAccessEnabledMail = (edited: EditedMailTexts): EnglishMail =>
  englishMail('sellers.ai-access-enabled', null, {}, edited);

/**
 * The receipt once an application is really submitted (seller sign-up journey, PR 0.1). It holds no value
 * of the seller's file: no name, no store, no business number, no phone, no address. It says by when we
 * answer only when the application holds a due time (ADR-0071 decision 5).
 */
export const applicationReceiptMail = (
  facts: {
    /** The file had an earlier submission (withdrawn or not approved): the seller submitted again. */
    readonly resubmission: boolean;
    /** When it was submitted, written out in the seller's own zone. */
    readonly submittedAt: string;
    /** The day by which it is answered, in the same zone; null when no time is promised. */
    readonly answerBy: string | null;
    /** The seller panel's sign-in page; without one the mail has no button. */
    readonly signInPage: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'sellers.application-receipt',
    facts.resubmission ? 'again' : 'first',
    {
      submittedAt: facts.submittedAt,
      answerBy: facts.answerBy ?? '',
      signInPage: facts.signInPage ?? '',
    },
    edited,
  );

/**
 * The business register gives another answer about the seller's GST than the seller did (ADR-0073
 * decisions 3.3 and 3.8). It says what the seller panel's own notice says, and neither answer.
 */
export const taxDifferenceMail = (
  facts: {
    /** Buying: open whatever happens, closed at the date if it is not settled, or closed already. */
    readonly buying: 'warns' | 'may-close' | 'closed';
    /** The day to settle it by, in the seller's own zone; null when that day is over. */
    readonly settleBy: string | null;
    /** The seller panel's sign-in page; without one the mail has no button. */
    readonly signInPage: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'sellers.tax-difference',
    facts.buying,
    { settleBy: facts.settleBy ?? '', signInPage: facts.signInPage ?? '' },
    edited,
  );

/**
 * A reviewer asked for changes on the application (ADR-0071 decision 1.7). It says that changes are
 * needed, never which part or why: that is on the seller's own page, after signing in.
 */
export const changesRequestedMail = (
  facts: {
    /** The seller panel's sign-in page; without one the mail has no button. */
    readonly signInPage: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail('sellers.changes-requested', null, { signInPage: facts.signInPage ?? '' }, edited);

/**
 * Confirms an address of the waiting list for areas that are not open (seller sign-up journey PR 1.4). It
 * goes to an address that anybody may have typed, so it repeats nothing they typed but the postcode.
 */
export const areaWaitingConfirmMail = (
  facts: {
    readonly postcode: string;
    /** The page that confirms the address and takes it off the list, with the entry's token. */
    readonly link: string;
  },
  edited: EditedMailTexts,
): EnglishMail => englishMail('sellers.area-waiting-confirm', null, facts, edited);

/** The one mail the waiting list is for: the area takes sellers now. */
export const areaOpenMail = (
  facts: { readonly postcode: string; readonly signUpPage: string },
  edited: EditedMailTexts,
): EnglishMail => englishMail('sellers.area-open', null, facts, edited);

/**
 * The reminder of an application that is not finished, or not submitted (seller sign-up journey PR 4.1).
 * It holds no value of the seller's file, only the step to go on with.
 */
export const applicationReminderMail = (
  facts: {
    readonly standing: ReminderStanding;
    readonly signInPage: string;
    /** The page that stops the reminders, with the application's token. */
    readonly stopPage: string;
  },
  edited: EditedMailTexts,
): EnglishMail => {
  const { standing, signInPage, stopPage } = facts;
  const pages = { signInPage, stopPage };
  return standing.kind === 'ready'
    ? englishMail('sellers.application-reminder', 'ready', pages, edited)
    : englishMail(
        'sellers.application-reminder',
        'unfinished',
        { ...pages, step: String(standing.step), steps: String(STEPS_TOTAL) },
        edited,
      );
};

export type SellerTermsMailState = keyof (typeof STATE_PARTS)['sellers.seller-terms'];

/** A new version of the Seller terms waits for the owner, or was not accepted in time (lawyer's answer 10). */
export const sellerTermsMail = (
  facts: {
    readonly state: SellerTermsMailState;
    /** The last day to accept, in the seller's own zone; a text that names no day leaves it out. */
    readonly lastDay: string;
    /** The seller panel's sign-in page; without one the mail has no button. */
    readonly signInPage: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'sellers.seller-terms',
    facts.state,
    { lastDay: facts.lastDay, signInPage: facts.signInPage ?? '' },
    edited,
  );

export type PayoutAccountMailState = keyof (typeof STATE_PARTS)['sellers.payout-account'];

/** A seller with paid orders has no payout account (lawyer's answer 8). */
export const payoutAccountMail = (
  facts: {
    readonly state: PayoutAccountMailState;
    /** The last day to finish, in the seller's own zone; a text that names no day leaves it out. */
    readonly lastDay: string;
    /** The seller panel's sign-in page; without one the mail has no button. */
    readonly signInPage: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'sellers.payout-account',
    facts.state,
    { lastDay: facts.lastDay, signInPage: facts.signInPage ?? '' },
    edited,
  );
