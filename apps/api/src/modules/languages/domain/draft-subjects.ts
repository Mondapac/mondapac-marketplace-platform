import { hasClaimWord, hasClaimWordIn } from '@mondapac/shared-kernel';
import type { DraftDoubt } from '@mondapac/translation-kit';
import { panelSensitiveReasons } from './panel-sensitive';
import { isPanelKind, type KeyKind } from './translation';

// What a person is told about the AI drafts they approve together (ADR-0068 decision 5). It counts and
// marks, and stops nothing: what may be approved is decided by the checks of an approval. Pure: no I/O.

/** `doubt`: a check or the second reading doubts the words. The others say what the text is about. */
export const DRAFT_SUBJECTS = ['doubt', 'money', 'certificate', 'delete'] as const;
export type DraftSubject = (typeof DRAFT_SUBJECTS)[number];

/** These doubts say what the English is about, not that the translation may be wrong. */
const ABOUT_CERTIFICATES: readonly DraftDoubt[] = ['claim', 'certificate-name'];

// The site, the mails and the pages have no list of keys like the panels: their English is read.
const MONEY =
  /\$|\b(?:pay(?:s|ing|ments?|outs?|able)?|paid|pric(?:es?|ed|ing)|refund(?:s|ed|able)?|money|fees?|costs?|charg(?:es?|ed|ing)|commissions?|cash ?back|wallets?|credits?|discounts?|coupons?|vouchers?|invoices?|gst|tax(?:es)?|totals?|bank)\b/iu;
const DELETES = /\b(?:delet(?:es?|ed|ing|ion)|remov(?:es?|ed|ing|al)|eras(?:es?|ed|ing))\b/iu;

const claims = (language: string, english: string, text: string): boolean => {
  try {
    return hasClaimWord(english) || hasClaimWordIn(language, text);
  } catch {
    return true;
  }
};

export function draftSubjects(draft: {
  readonly language: string;
  readonly key: string;
  readonly kind: KeyKind;
  readonly english: string;
  readonly text: string;
  readonly doubts: readonly DraftDoubt[];
}): readonly DraftSubject[] {
  const { key, english, doubts } = draft;
  const panel = isPanelKind(draft.kind);
  const reasons = panelSensitiveReasons(key);
  const is: Readonly<Record<DraftSubject, boolean>> = {
    doubt: doubts.some((doubt) => !ABOUT_CERTIFICATES.includes(doubt)),
    money: panel ? reasons.includes('money') : MONEY.test(english),
    certificate:
      reasons.includes('certificates') ||
      reasons.includes('declarations') ||
      doubts.some((doubt) => ABOUT_CERTIFICATES.includes(doubt)) ||
      claims(draft.language, english, draft.text),
    delete: panel ? reasons.includes('deletes') : DELETES.test(english),
  };
  return DRAFT_SUBJECTS.filter((subject) => is[subject]);
}
