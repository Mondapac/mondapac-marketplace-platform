import type { CallContext, MarketContext, Population, Temporal } from '@mondapac/shared-kernel';
import type { MailDocument } from '../../../../platform/mail/layout/mail-document';
import type { RegisteredMailId } from '../../../../platform/mail/texts/mail-registry';

/**
 * The mails of `identity` in slices 3 to 9 and R-3 (identity design 9; `ux.md` 5, E1 to E8, E11 to
 * E14, E16, E17). What
 * varies is data; the words are the mail's typed parts, in the reader's language where it has one.
 */
export type IdentityMail =
  | {
      readonly template: 'confirm-email';
      readonly population: Population;
      /** The confirmation page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /** E8: the reset link (slice 4). */
      readonly template: 'reset-password';
      readonly population: Population;
      /** The reset page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * E13: the password was changed or reset (slice 4). A notice without a button (`ux.md`
       * 3.4): what changed, when, and "if this wasn't you".
       */
      readonly template: 'password-changed';
      readonly population: Population;
      /** When the password was changed: written in the Market's time zone and locale. */
      readonly changedAt: Temporal.Instant;
    }
  | {
      /**
       * The holder signed out every other session of the account (profile package 4, Hassan's
       * follow-up). A notice without a button: when, and "if this wasn't you". Admin and seller
       * only: a customer has no "Signed-in devices" page.
       */
      readonly template: 'other-sessions-signed-out';
      readonly population: 'admin' | 'seller';
      /** When they were signed out: written in the Market's time zone and locale. */
      readonly changedAt: Temporal.Instant;
    }
  | {
      /**
       * Buyer sign-in phase 1: the six-digit sign-in code, the same mail for an address with or
       * without an account (design v3 section 8). The code is in the body only, never the
       * subject, so a locked screen does not show it; no link (a code, deliberately not a magic
       * link).
       */
      readonly template: 'sign-in-code';
      readonly population: 'customer';
      readonly code: string;
      readonly lifetimeMinutes: number;
      /** When it was requested: written in the Market's time zone and locale. */
      readonly requestedAt: Temporal.Instant;
    }
  | {
      /**
       * The six-digit code of seller sign-up (ADR-0071 decision 6): the same mail for every address,
       * so it never says whether an account exists. The code is in the body only; no link.
       */
      readonly template: 'seller-sign-up-code';
      readonly population: 'seller';
      readonly code: string;
      readonly lifetimeMinutes: number;
      readonly requestedAt: Temporal.Instant;
    }
  | {
      /** The code that confirms a buyer before store credit is spent (marketing 3.1e). */
      readonly template: 'credit-confirmation-code';
      readonly population: 'customer';
      readonly code: string;
      readonly lifetimeMinutes: number;
      readonly requestedAt: Temporal.Instant;
    }
  | {
      readonly template: 'existing-account';
      readonly population: Population;
      /** The sign-in page. */
      readonly url: string;
    }
  | {
      /** E2, to a self-registered seller's owner after the email is confirmed (slice 5). */
      readonly template: 'welcome';
      readonly population: 'seller';
      /** The sign-in page ("Continue your application", or "View your account" without approval). */
      readonly url: string;
      /** Whether the seller needs approval: the body and the button differ (`ux.md` 3.4). */
      readonly approvalRequired: boolean;
    }
  | {
      /**
       * E3, to one admin who may approve, after a seller's submission (identity design 8.7;
       * request R-3). Fixed text: no seller name, store name, email, id or count.
       */
      readonly template: 'reviewer-notice';
      readonly population: 'admin';
      /** The admin panel's "Awaiting review" queue, from configuration: no seller id. */
      readonly url: string;
    }
  | {
      /** The enrolment link of 3.6 (HF6; slice 7b): start a second factor again. */
      readonly template: 'enrol-second-factor';
      readonly population: Population;
      /** The enrolment page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * E15 (slice 12): to the Seller Owner, a link to confirm the reset of their second factor
       * that an admin started. Nothing changes until it is used.
       */
      readonly template: 'confirm-second-factor-reset';
      readonly population: 'seller';
      /** The confirmation page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * Customers admin email change: to the PENDING address, the link that confirms it (with the
       * account's password). The link and its lifetime only (Hassan R9).
       */
      readonly template: 'confirm-email-change';
      readonly population: 'customer';
      /** The storefront's confirmation page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * To the CURRENT address after an admin asked to change it (`email-change-requested`), and
       * to the PREVIOUS address once the change was confirmed (`email-changed`). A notice
       * without a button (Hassan R9): when, the new address masked by code, "not you? contact
       * support".
       */
      readonly template: 'email-change-requested' | 'email-changed';
      readonly population: 'customer';
      /** The new address masked (`maskEmailAddress`): never the full address. */
      readonly maskedEmail: string;
      /** When it was asked for, or changed: written in the Market's time zone and locale. */
      readonly changedAt: Temporal.Instant;
    }
  | {
      /** An invitation (identity design 3.4; slice 7b: the admin kind). No inviter's name. */
      readonly template: 'invitation';
      readonly population: Population;
      /** The acceptance page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * E10, an invitation to join a seller's team (identity design 3.4; slice 11). No inviter's
       * name and no role name: the page shows who invited the invitee, from the token.
       */
      readonly template: 'staff-invitation';
      readonly population: 'seller';
      /** The seller panel's acceptance page, with the token in the fragment. */
      readonly url: string;
      readonly lifetimeMinutes: number;
    }
  | {
      /**
       * A notice that the second factor changed (identity design 3.6, 6.8; slice 7b item C):
       * replaced, reset, or locked after too many wrong codes (HF2). No button; "not you?".
       */
      readonly template: 'second-factor-changed';
      readonly population: Population;
      readonly change: 'replaced' | 'reset' | 'locked';
      /** When it changed: written in the Market's time zone and locale. */
      readonly changedAt: Temporal.Instant;
    }
  | {
      /**
       * E4 approved, E7 reinstated (identity design 3.3, 9; slice 9): to the Seller Owner, with a
       * button to the seller sign-in page. No reason, no token. `seller-reapply-allowed`: one more
       * application (sellers design R-7, E23), the same shape.
       */
      readonly template: 'seller-approved' | 'seller-reinstated' | 'seller-reapply-allowed';
      readonly population: 'seller';
      /** The seller sign-in page. */
      readonly url: string;
    }
  | {
      /**
       * E5 "needs changes" (decision 9; slice 9): to the Seller Owner only, the reason quoted in
       * the body (never the subject), a button to the seller sign-in page.
       */
      readonly template: 'seller-rejected';
      readonly population: 'seller';
      readonly url: string;
      /** The admin's reason, already checked by the domain (no control or bidi character). */
      readonly reason: string;
    }
  | {
      /** E6 suspended (SEL-07; slice 9): to the Seller Owner only, the reason quoted; no button. */
      readonly template: 'seller-suspended';
      readonly population: 'seller';
      readonly reason: string;
    };

/**
 * The family of the Mondapac email standard v1.0 (section 3) a mail of `identity` belongs to; its typed
 * parts name it. Customer mails that sign in, change credentials or contact are `security`; the other
 * customer mails, and every seller and admin mail (the standard: one pill for them), are `account`.
 */
export type IdentityMailFamily = 'account' | 'security';

/**
 * A rendered mail: the composed plain text (identity design 9; HF13). The mail transport lays it
 * out by the email standard and escapes every value it puts in the HTML part. A sender passes it on
 * whole, so that the transport also gets the document.
 */
export interface ComposedMail {
  /** Which mail it is, in the registry of all mails. */
  readonly mail: RegisteredMailId;
  readonly subject: string;
  readonly text: string;
  /** The mail as typed parts. */
  readonly document: MailDocument;
  readonly family: IdentityMailFamily;
  /** The language of the text when it is not the Market's: `lang` and direction of the HTML part. */
  readonly language?: string;
}

/**
 * Who reads a customer mail (email texts plan PR 1.4). `language` is the page's for a mail that a
 * visitor asked for, and the one kept on the account for any other; null means none was named.
 */
export interface MailReader {
  /** The system actor's context of the delivery, to read the translations with. */
  readonly context: CallContext;
  readonly language: string | null;
}

/**
 * Renders a mail of `identity` (identity design 9, translation keys `identity.mail.<template>`):
 * named placeholders, no ICU, the lifetime as a duration so no zone is needed (ADR-0005
 * decision 3). Throws when the Market's locale has no catalogue, which the module checks at boot.
 * Reads the edited texts in force (ADR-0075), so it is called outside a unit of work.
 */
export interface IdentityMailComposer {
  /**
   * In the language of `reader` when the Market publishes it and every part of the mail has an approved
   * translation of the words in force; else whole in the Market's language, else in English. Only
   * customer mails have a reader's language: the panels' mails ignore `reader`.
   */
  compose(market: MarketContext, mail: IdentityMail, reader?: MailReader): Promise<ComposedMail>;
}

/** Nest token of the {@link IdentityMailComposer}. */
export const IDENTITY_MAIL_COMPOSER = Symbol('IDENTITY_MAIL_COMPOSER');
