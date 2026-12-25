import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { RequirementAnswer } from '../../domain/requirement-answer';
import type { CertificateFieldCipher, SellerKeyDestroyed } from '../ports/document-ports';
import type { StoredAnswer } from '../ports/seller-certificate.repository';

// The answers to a type's requirements between the store and the clear (data design 3.5a, 4.2):
// only the text of a `short-text` answer is sealed, under the seller's key, as the certificate
// number is. Both run outside any unit: no crypto inside one.

type AnswerField = 'draft-answer-text' | 'submission-answer-text';

export async function sealAnswers(
  cipher: CertificateFieldCipher,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  field: AnswerField,
  answers: readonly RequirementAnswer[],
): Promise<Result<readonly StoredAnswer[], SellerKeyDestroyed>> {
  const sealed: StoredAnswer[] = [];
  for (const answer of answers) {
    if (answer.kind !== 'short-text') {
      sealed.push(answer);
      continue;
    }
    const text = await cipher.seal(market, sellerId, field, answer.text);
    if (!text.ok) return text;
    sealed.push({ key: answer.key, kind: answer.kind, textCiphertext: text.value });
  }
  return ok(sealed);
}

export async function openAnswers(
  cipher: CertificateFieldCipher,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  field: AnswerField,
  answers: readonly StoredAnswer[],
): Promise<Result<readonly RequirementAnswer[], SellerKeyDestroyed>> {
  const opened: RequirementAnswer[] = [];
  for (const answer of answers) {
    if (answer.kind !== 'short-text') {
      opened.push(answer);
      continue;
    }
    const text = await cipher.open(market, sellerId, field, answer.textCiphertext);
    if (!text.ok) return text;
    opened.push({ key: answer.key, kind: answer.kind, text: text.value });
  }
  return ok(opened);
}
