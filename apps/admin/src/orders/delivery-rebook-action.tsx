'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import type { AdminOrderDetail, SellerPart } from './types.ts';

// "Book another courier…" on the card of a part whose delivery failed, was cancelled or found no
// fleet (Fulfilment phase 6). The platform pays what the new courier costs above what the buyer
// paid, up to the Market's cap; the buyer is never charged more. Needs
// ordering.order.delivery-rebook and a fresh two-step code, asked in place.

export const REBOOKABLE_ATTENTIONS = [
  'no-carrier',
  'carrier-exception',
  'carrier-cancelled',
] as const;

/** A paid, open, carried part with a flag the admin can rebook from. */
export const canRebookPart = (order: AdminOrderDetail, part: SellerPart): boolean =>
  order.status === 'confirmed' &&
  part.cancelledAt === null &&
  part.deliveryMethod !== 'pickup' &&
  (part.fulfilment === 'to-ship' || part.fulfilment === 'shipped') &&
  part.deliveryAttention !== null &&
  (REBOOKABLE_ATTENTIONS as readonly string[]).includes(part.deliveryAttention);

const OUTCOMES = ['booked', 'no-carrier', 'unknown'] as const;

const PROBLEMS = [
  'ordering.fulfilment-conflict',
  'ordering.order-not-found',
  'ordering.seller-order-not-found',
  'ordering.carrier-unavailable',
  'access.denied',
  'access.unavailable',
  'network',
] as const;

export function DeliveryRebookButton({
  order,
  part,
  canRebook,
  csrfToken,
}: {
  readonly order: AdminOrderDetail;
  readonly part: SellerPart;
  readonly canRebook: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('orders.actions.rebook');
  const router = useRouter();
  const guarded = useGuardedCall();
  const busy = useRef(false);
  const keep = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<(typeof OUTCOMES)[number] | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const eligible = canRebookPart(order, part);
  // After a booking the page refreshes and the flag is gone: the answer stays until then.
  if (!canRebook || (!eligible && outcome === null)) return null;

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await guarded<{ outcome?: string }>(
      'POST',
      `ordering/admin/orders/${order.orderId}/seller-orders/${part.sellerOrderId}/delivery-rebook`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      const answered = OUTCOMES.find((value) => value === result.body.outcome) ?? 'unknown';
      setOpen(false);
      setOutcome(answered);
      router.refresh();
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const code = result.failure.code;
    setProblem((PROBLEMS as readonly string[]).includes(code) ? code : 'unknown');
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {outcome === null ? null : (
        <Banner tone={outcome === 'booked' ? 'success' : 'attention'}>
          {t(`outcome.${outcome}`)}
        </Banner>
      )}
      {eligible ? (
        <Button
          variant="secondary"
          onClick={() => {
            setOutcome(null);
            setProblem(null);
            setOpen(true);
          }}
        >
          {t('open')}
        </Button>
      ) : null}
      {open && eligible ? (
        <Dialog
          open
          size="form"
          title={t('title')}
          onClose={() => (pending ? undefined : setOpen(false))}
          initialFocus={keep}
          actions={
            <>
              <Button
                ref={keep}
                variant="secondary"
                disabled={pending}
                onClick={() => setOpen(false)}
              >
                {t('keep')}
              </Button>
              <Button loading={pending} onClick={() => void confirm()}>
                {t('confirm')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <p>{t(`body.${part.deliveryAttention === 'no-carrier' ? 'no-carrier' : 'failed'}`)}</p>
            <p>{t('cost')}</p>
            {problem === null ? null : (
              <Banner tone="critical">{t(`problem.${problem.replace(/\./g, '-')}`)}</Banner>
            )}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
