import type { MarketContext } from '@mondapac/shared-kernel';
import type { StoredAnswer } from '../application/ports/seller-certificate.repository';
import { fromDay, toDay } from './certificate-dates';

// The rows of the answers to a type's requirements (data design 3.5a): one shape on the draft and
// on the submission, exactly one value column set, the one of the answer's kind.

export interface AnswerRow {
  readonly requirementKey: string;
  readonly kind: string;
  readonly confirmed: boolean | null;
  readonly textCiphertext: string | null;
  readonly answerDate: Date | null;
  readonly choiceKey: string | null;
}

/** An answer. A row whose value is not of its kind is a fault and throws (fail closed). */
export function toAnswer(row: AnswerRow): StoredAnswer {
  const key = row.requirementKey;
  if (row.kind === 'confirmation' && row.confirmed === true) return { key, kind: 'confirmation' };
  if (row.kind === 'short-text' && row.textCiphertext !== null) {
    return { key, kind: 'short-text', textCiphertext: row.textCiphertext };
  }
  if (row.kind === 'date' && row.answerDate !== null) {
    return { key, kind: 'date', date: fromDay(row.answerDate)! };
  }
  if (row.kind === 'choice' && row.choiceKey !== null) {
    return { key, kind: 'choice', choice: row.choiceKey };
  }
  throw new Error('certification requirement answer has an invalid value');
}

/** The columns of an answer given under a type revision. */
export function answerColumns(market: MarketContext, typeRevisionId: string, answer: StoredAnswer) {
  return {
    marketId: market.marketId,
    tenantId: market.tenantId,
    typeRevisionId,
    requirementKey: answer.key,
    kind: answer.kind,
    confirmed: answer.kind === 'confirmation' ? true : null,
    textCiphertext: answer.kind === 'short-text' ? answer.textCiphertext : null,
    answerDate: answer.kind === 'date' ? toDay(answer.date) : null,
    choiceKey: answer.kind === 'choice' ? answer.choice : null,
  };
}
