'use client';

import { toast, type MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ROW_ACTIONS, type ShipmentRow } from './shipments-types.ts';

/**
 * The Actions menu of a shipment row: exactly the actions the row's `actions` array names (the
 * server decides per caller and row), in a fixed order; an id this panel does not know is ignored.
 * View order goes to the order page; Copy tracking reference copies the seller's reference and
 * says so in a toast, or says it could not. On Pickups a ready row also offers Issue a new pickup
 * code (the dialog is the list's).
 */
export function useShipmentRowActions(
  /** Pickups only: the admin may issue a new pickup code; the list opens the dialog for a row. */
  reissue: ((row: ShipmentRow) => void) | null = null,
): (row: ShipmentRow) => readonly MenuItem[] {
  const t = useTranslations('shipments.actions');
  const router = useRouter();

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy-failed'));
    }
  }

  return (row) => [
    ...ROW_ACTIONS.filter((action) => row.actions.includes(action)).flatMap(
      (action): MenuItem[] => {
        switch (action) {
          case 'view-order':
            return [
              {
                id: action,
                label: t('view-order'),
                onSelect: () => router.push(`/orders/${encodeURIComponent(row.orderId)}`),
              },
            ];
          case 'copy-tracking-reference': {
            // The API offers the copy only with a reference; without one there is nothing to copy.
            const reference = row.trackingRef;
            if (reference === null || reference === '') return [];
            return [
              { id: action, label: t('copy-tracking'), onSelect: () => void copy(reference) },
            ];
          }
        }
      },
    ),
    // A pickup that is ready and not collected or cancelled is the only one with a live code.
    ...(reissue !== null && row.deliveryMethod === 'pickup' && row.stage === 'ready'
      ? [{ id: 'reissue-pickup-code', label: t('reissue-code'), onSelect: () => reissue(row) }]
      : []),
  ];
}
