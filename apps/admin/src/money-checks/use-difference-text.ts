import { useTranslations } from 'next-intl';
import { known } from '../sellers/format.ts';
import { isUuid } from '../sales/search-route.ts';
import { shortId } from '../shared/short-id.ts';
import {
  CHECKS,
  CLOSE_REASONS,
  KINDS,
  STATES,
  STATUSES,
  SUBJECT_TYPES,
  type DifferenceRow,
} from './types.ts';

const STRIPE_CHECKS = ['buyer-payments', 'refunds', 'seller-transfers', 'stripe-fees', 'disputes'];
const PAYOUT_KINDS = ['payout-state', 'payout-amount', 'payout-reversed'];

/** The panel's words for a difference; a value this panel does not know yet reads as Unknown. */
export function useDifferenceText() {
  const t = useTranslations('money-checks');
  return {
    check: (check: string) => t(`check.${known(check, CHECKS)}.name` as 'check.refunds.name'),
    kind: (kind: string) => t(`kind.${known(kind, KINDS)}` as 'kind.amount'),
    status: (status: string) => t(`status.${known(status, STATUSES)}` as 'status.open'),
    state: (state: string) => t(`state.${known(state, STATES)}` as 'state.paid'),
    reason: (reason: string) =>
      t(`close.reason.${known(reason, CLOSE_REASONS)}` as 'close.reason.expected'),
    /** What it is about, by the short id: "Payout 000000A1"; an id of Stripe in full. */
    subject: (row: Pick<DifferenceRow, 'subjectType' | 'subjectRef'>) =>
      t(`subject.${known(row.subjectType, SUBJECT_TYPES)}` as 'subject.payout', {
        id: isUuid(row.subjectRef) ? shortId(row.subjectRef) : row.subjectRef,
      }),
    /** The names of the two records that were compared. */
    sides: (row: Pick<DifferenceRow, 'check' | 'kind'>): readonly [string, string] => {
      const pair = PAYOUT_KINDS.includes(row.kind)
        ? 'payout'
        : STRIPE_CHECKS.includes(row.check)
          ? 'stripe'
          : row.kind.startsWith('journal-')
            ? 'journal'
            : (KINDS as readonly string[]).includes(row.kind)
              ? row.kind
              : 'unknown';
      return [
        t(`side.${pair}.ours` as 'side.stripe.ours'),
        t(`side.${pair}.other` as 'side.stripe.other'),
      ];
    },
  };
}
