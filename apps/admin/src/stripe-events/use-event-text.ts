import { useTranslations } from 'next-intl';
import { known } from '../sellers/format.ts';
import { KINDS, OUTCOMES, STATES } from './types.ts';

/** The panel's words for a Stripe event; a value this panel does not know yet reads as Unknown. */
export function useEventText() {
  const t = useTranslations('stripe-events');
  return {
    kind: (kind: string) => t(`kind.${known(kind, KINDS)}` as 'kind.dispute'),
    state: (state: string) => t(`state.${known(state, STATES)}` as 'state.failed'),
    outcome: (outcome: string) => t(`outcome.${known(outcome, OUTCOMES)}` as 'outcome.confirmed'),
  };
}
