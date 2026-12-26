import { useTranslations } from 'next-intl';
import { reasonText } from './evidence.ts';

/** Stripe's reason of a dispute in the page's language; a code without a text of its own is spelled out. */
export function useReasonText(): (reason: string) => string {
  const t = useTranslations('disputes.stripe-reason');
  return (reason) => {
    const key = reason.replaceAll('_', '-');
    return t.has(key) ? t(key as 'fraudulent') : reasonText(reason);
  };
}
