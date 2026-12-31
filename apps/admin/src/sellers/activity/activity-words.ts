import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { actionWords } from './activity-types.ts';

/**
 * The words of the actions this tab can show. The panel has the words of every audited action; the
 * seller's page sends the browser these sections only (docs/design/panel-messages.md).
 * `code-words.spec.tsx` reads the API's list and fails for an action of the tab outside them.
 */
const SECTIONS = [
  'code-words.action.catalog.seller-review',
  'code-words.action.commission-payouts.commission-rate',
  'code-words.action.commission-payouts.payout-terms',
  'code-words.action.identity.seller-access',
  'code-words.action.identity.seller-member',
  'code-words.action.identity.seller-panel',
  'code-words.action.identity.seller-step-up-policy',
  'code-words.action.identity.team-access',
  'code-words.action.memberships.seller-plan',
  'code-words.action.payments.connected-account',
  'code-words.action.payments.payout-account-reminder',
  'code-words.action.payments.payout-change',
  'code-words.action.payments.payout-change-report',
  'code-words.action.payments.payout-pause',
  'code-words.action.payments.payout-page',
  'code-words.action.payments.payout-schedule',
  'code-words.action.reporting.seller-goal',
  'code-words.action.sellers',
  'code-words.action.shipping.seller-delivery-methods',
] as const;
const BEFORE_ACTION = 'code-words.action.'.length;

/** What was done in the panel's words; an action without them by its own code. */
export function useSellerActionWords(): (action: string) => string {
  const t = useTranslations();
  return useCallback(
    (action: string) => {
      const section = SECTIONS.find((item) => action.startsWith(`${item.slice(BEFORE_ACTION)}.`));
      if (section === undefined) return actionWords(action);
      const path = section + action.slice(section.length - BEFORE_ACTION);
      const key = path as 'code-words.action.sellers.store-hours.changed';
      // messages: code-words.action.sellers
      return t.has(key) ? t(key) : actionWords(action);
    },
    [t],
  );
}
