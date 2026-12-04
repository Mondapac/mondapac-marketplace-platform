'use client';

import type { MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ROW_ACTIONS, type DeliveryCostRow } from './delivery-costs-types.ts';

/**
 * The Actions menu of a row: exactly the actions the row's `actions` array names (the server
 * decides per caller and row); an id this panel does not know is ignored.
 */
export function useDeliveryCostRowActions(): (row: DeliveryCostRow) => readonly MenuItem[] {
  const t = useTranslations('delivery-costs.actions');
  const router = useRouter();
  return (row) =>
    ROW_ACTIONS.filter((action) => row.actions.includes(action)).map((action): MenuItem => ({
      id: action,
      label: t('view-order'),
      onSelect: () => router.push(`/orders/${encodeURIComponent(row.orderId)}`),
    }));
}
