import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type { CreditBookCheck, WalletMoneyCheckFacade } from '../../wallet';
import type { BookAnswer, CreditBooks } from '../application/ports/money-books';
import type { BookDifferenceKind } from '../domain/money-check';

const KINDS: Readonly<Record<CreditBookCheck, BookDifferenceKind>> = {
  'postings-vs-available': 'credit-postings',
  'lots-vs-available': 'credit-lots',
  'held-holds-vs-held': 'credit-held',
  'holds-account-vs-held-holds': 'credit-holds-account',
  'journal-unbalanced': 'credit-journal',
};

/** {@link CreditBooks} on wallet's comparison of its own books, called as the system. */
export class WalletCreditBooks implements CreditBooks {
  constructor(private readonly wallet: WalletMoneyCheckFacade) {}

  async compare(
    context: CallContext,
    deadline: Temporal.Instant,
  ): Promise<BookAnswer | 'unavailable'> {
    const result = await this.wallet.compareBooks(context, { deadline });
    if (!result.ok) return 'unavailable';
    const { currency, mismatches, journalsRead, complete, stopped } = result.value;
    // Nothing found in a part of the books says nothing about the rest.
    if (!complete && mismatches.length === 0) {
      const reason = stopped === 'unreadable' ? 'books-unavailable' : (stopped ?? 'too-many');
      return { state: 'not-run', reason };
    }
    // Amounts without a currency cannot be stored: the Market has no wallet settings any more.
    if (currency === null) {
      return mismatches.length === 0
        ? { state: 'done', compared: journalsRead, complete, differences: [] }
        : { state: 'not-run', reason: 'books-unavailable' };
    }
    return {
      state: 'done',
      compared: journalsRead,
      complete,
      differences: mismatches.map(({ check, subject, expected, actual }) => ({
        check: 'store-credit',
        kind: KINDS[check],
        subjectType: check === 'journal-unbalanced' ? 'wallet-journal' : 'wallet-account',
        subjectRef: subject,
        providerRef: null,
        sellerIds: [],
        orderId: null,
        ours: { amountMinor: expected, currency, state: null },
        stripe: { amountMinor: actual, currency, state: null },
      })),
    };
  }
}
