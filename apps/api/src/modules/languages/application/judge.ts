import type { Result } from '@mondapac/shared-kernel';
import {
  isProtectedMailText,
  mailTranslationProblems,
} from '../../../platform/mail/texts/translation-rules';
import {
  judgeReviewed as judgeReviewedText,
  judgeSave as judgeText,
  type KeyKind,
  type MailTextFacts,
  type SaveInput,
  type SaveJudgement,
  type SaveProblem,
  type TakenBack,
} from '../domain/translation';

// The rules of the translation store with what only the list of mails knows (email texts plan PR 1.3): every
// save, import, approval, carry-over and second look at a stored text goes through here.

/** What the rules of the mails say about a translation; null for a text that is not a mail's. */
function mailFacts(input: {
  readonly kind: KeyKind;
  readonly key: string;
  readonly language: string;
  readonly english: string;
  readonly text: string;
}): MailTextFacts | null {
  return input.kind !== 'email'
    ? null
    : {
        isProtected: isProtectedMailText(input.key, input.english),
        problems: mailTranslationProblems(input.language, input.english, input.text),
      };
}

export const judgeSave = (
  input: Omit<SaveInput, 'mail'>,
): Result<SaveJudgement, readonly SaveProblem[]> => judgeText({ ...input, mail: mailFacts(input) });

export const judgeReviewed = (
  key: Parameters<typeof judgeReviewedText>[0],
  row: Parameters<typeof judgeReviewedText>[1],
): TakenBack | null =>
  judgeReviewedText(key, row, mailFacts({ ...key, language: row.language, text: row.text }));

/** Whether a person approves the text with a two-step code. */
export const needsApprovalCode = (key: {
  readonly key: string;
  readonly kind: KeyKind;
  readonly english: string;
}): boolean => key.kind === 'email' && isProtectedMailText(key.key, key.english);
