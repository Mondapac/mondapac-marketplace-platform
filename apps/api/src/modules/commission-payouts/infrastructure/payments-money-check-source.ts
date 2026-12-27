import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type {
  MoneyCheckAnswer as Answer,
  MoneyDifference,
  PaymentsMoneyCheckFacade,
} from '../../payments';
import type {
  LookAgainAnswer,
  MoneyCheckAnswer,
  MoneyCheckDay,
  MoneyCheckSource,
} from '../application/ports/money-check-source';
import {
  isBookCheck,
  STRIPE_KINDS,
  STRIPE_SUBJECTS,
  type FoundDifference,
  type MoneyDifferenceKind,
  type MoneySubjectType,
  type StripeCheckName,
} from '../domain/money-check';

const toFound = (difference: MoneyDifference): FoundDifference => ({
  ...difference,
  sellerIds: difference.sellerIds.flatMap((raw): Id<'Seller'>[] => {
    const id = parseId<'Seller'>(raw);
    return id.ok ? [id.value] : [];
  }),
});

const toAnswer = (answer: Answer): MoneyCheckAnswer =>
  answer.state === 'done' ? { ...answer, differences: answer.differences.map(toFound) } : answer;

const isStripeKind = (kind: MoneyDifferenceKind): kind is (typeof STRIPE_KINDS)[number] =>
  (STRIPE_KINDS as readonly string[]).includes(kind);

const isStripeSubject = (type: MoneySubjectType): type is (typeof STRIPE_SUBJECTS)[number] =>
  (STRIPE_SUBJECTS as readonly string[]).includes(type);

/** {@link MoneyCheckSource} on payments' money check, called as the system. */
export class PaymentsMoneyCheckSource implements MoneyCheckSource {
  constructor(private readonly payments: PaymentsMoneyCheckFacade) {}

  async checkDay(
    context: CallContext,
    request: Parameters<MoneyCheckSource['checkDay']>[1],
  ): Promise<MoneyCheckDay | 'unavailable'> {
    const result = await this.payments.checkDay(context, request);
    if (!result.ok) return 'unavailable';
    const checks: Partial<Record<StripeCheckName, MoneyCheckAnswer>> = {};
    for (const check of request.checks) {
      const answer = result.value.checks[check];
      if (answer !== undefined) checks[check] = toAnswer(answer);
    }
    const { movedTransferKeys, learnableTransfers } = result.value;
    return { checks, movedTransferKeys, learnableTransfers };
  }

  async lookAgain(
    context: CallContext,
    differences: readonly FoundDifference[],
    deadline: Temporal.Instant,
  ): Promise<readonly LookAgainAnswer[] | 'unavailable'> {
    const result = await this.payments.lookAgain(context, {
      subjects: differences.flatMap(({ check, kind, subjectType, subjectRef, providerRef }) =>
        isStripeKind(kind) && !isBookCheck(check) && isStripeSubject(subjectType)
          ? [{ check, kind, subjectType, subjectRef, providerRef }]
          : [],
      ),
      deadline,
    });
    if (!result.ok || result.value.length !== differences.length) return 'unavailable';
    return result.value.map((answer) =>
      answer.state === 'judged'
        ? {
            differences: answer.differences.map(toFound),
            learnableTransfer: answer.learnableTransfer,
          }
        : 'unknown',
    );
  }

  async recordTransfers(
    context: CallContext,
    transfers: readonly string[],
    deadline: Temporal.Instant,
  ): Promise<number | 'unavailable'> {
    const result = await this.payments.recordTransfers(context, { transfers, deadline });
    return result.ok ? result.value.recorded : 'unavailable';
  }
}
