import { englishMail, type EnglishMail } from '../../../platform/mail/texts/compose-in-force';
import type { EditedMailTexts } from '../../../platform/mail/texts/mail-texts-in-force';
import type { IssuerRequestOutcome } from '../domain/issuer-request';
import type { DecisionOutcome } from '../domain/review';

// The mails of this module to a seller's Owner (certification design 12; docs/modules/notifications/
// mail-texts.md): each function gives the values of one mail; its words are in
// platform/mail/texts/english-parts/certificate-mails.ts, or are the ones an admin put in force
// (`edited`) for the few parts that are open. English in every Market, as the panels; no markup.
//
// A reason is the Market's own plain label of the reason code. The reviewer's free text, the
// certificate number, a file or an id never go into a mail.

/** One line of plain text: no control or format characters (the code of a type is data). */
const line = (value: string): string =>
  value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A review decision on a submission, or the revoke of the record (CERT-16: "the seller is told"). */
export type MailedDecision = DecisionOutcome | 'revoked';

export const certificateDecisionMail = (
  facts: {
    readonly decision: MailedDecision;
    readonly typeCode: string;
    /** Null when there is none; an approval never shows one. */
    readonly reasonLabel: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    `certification.decision.${facts.decision}`,
    null,
    { type: line(facts.typeCode), reason: line(facts.reasonLabel ?? '') },
    edited,
  );

/**
 * The answer to a seller's "my issuer is not listed" request. It repeats neither the issuer's name the
 * seller typed (request text, never a registry value) nor the added issuer's: the seller picks it in the
 * form, where the registry shows it.
 */
export const issuerRequestMail = (
  facts: {
    readonly outcome: IssuerRequestOutcome;
    readonly typeCode: string;
    /** Null when there is none; an added issuer never shows one. */
    readonly reasonLabel: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    `certification.issuer-request.${facts.outcome}`,
    null,
    { type: line(facts.typeCode), reason: line(facts.reasonLabel ?? '') },
    edited,
  );

/**
 * The expiry warning (brief s4 c 2): the consequence and the date by which a renewal should be submitted.
 * Dates are the seller's local dates as written on the certificate (ISO form), never an instant.
 */
export const expiryWarningMail = (
  facts: {
    readonly typeCode: string;
    readonly expiryDate: string;
    /** The renewal submit-by date; null when it is not ahead of the warning (submit now). */
    readonly submitBy: string | null;
  },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'certification.expiry.warning',
    null,
    {
      type: line(facts.typeCode),
      expiryDate: line(facts.expiryDate),
      submitWhen: facts.submitBy === null ? 'now' : `by ${line(facts.submitBy)}`,
    },
    edited,
  );

/** The notice that the certificate has expired. */
export const expiredMail = (
  facts: { readonly typeCode: string; readonly expiryDate: string },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'certification.expiry.expired',
    null,
    { type: line(facts.typeCode), expiryDate: line(facts.expiryDate) },
    edited,
  );

/**
 * The mail of deactivation form 2 (design 3.5, 12; Q6): the issuer of an approved certificate is no longer
 * recognised. The issuer's public name is registry data (the badge shows it); nothing else about the
 * issuer or the decision is told.
 */
export const issuerDerecognisedMail = (
  facts: { readonly typeCode: string; readonly issuerName: string },
  edited: EditedMailTexts,
): EnglishMail =>
  englishMail(
    'certification.issuer-derecognised',
    null,
    { type: line(facts.typeCode), issuer: line(facts.issuerName) },
    edited,
  );
