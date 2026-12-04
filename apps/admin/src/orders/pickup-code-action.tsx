'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import type { AdminOrderDetail, SellerPart } from './types.ts';

// "Issue a new pickup code…" on the card of a ready pickup part (BUG-016, test G-41). The old code
// stops working and a lock is lifted; the new code goes to the buyer's own order page and is never
// shown here. Needs ordering.order.pickup-code-reissue and a fresh two-step code, asked in place.

/** A pickup part that is ready and not collected or cancelled: the only part with a live code. */
export const hasLivePickupCode = (order: AdminOrderDetail, part: SellerPart): boolean =>
  order.status === 'confirmed' &&
  part.deliveryMethod === 'pickup' &&
  part.fulfilment === 'to-ship' &&
  part.readyAt !== null &&
  part.cancelledAt === null;

const PROBLEMS = [
  'ordering.fulfilment-conflict',
  'ordering.order-not-found',
  'ordering.seller-order-not-found',
  'access.denied',
  'access.unavailable',
  'network',
] as const;

/**
 * The question and the call behind "Issue a new pickup code…", from the order page's card and from
 * a Pickups row: the dialog, the two-step code asked in place, and what a refusal says. `onDone`
 * runs after the code was issued (the dialog is already closed); `onClose` on Keep.
 */
export function PickupCodeDialog({
  orderId,
  sellerOrderId,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly orderId: string;
  readonly sellerOrderId: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('orders.actions.pickup');
  const guarded = useGuardedCall();
  const busy = useRef(false);
  const keep = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function confirm() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await guarded<unknown>(
      'POST',
      `ordering/admin/orders/${orderId}/seller-orders/${sellerOrderId}/pickup-code/reissue`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onDone();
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
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={() => (pending ? undefined : onClose())}
      initialFocus={keep}
      actions={
        <>
          <Button ref={keep} variant="secondary" disabled={pending} onClick={onClose}>
            {t('keep')}
          </Button>
          <Button loading={pending} onClick={() => void confirm()}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>{t('body')}</p>
        {problem === null ? null : (
          <Banner tone="critical">{t(`problem.${problem.replace(/\./g, '-')}`)}</Banner>
        )}
      </div>
    </Dialog>
  );
}

export function PickupCodeButton({
  order,
  part,
  canReissue,
  csrfToken,
}: {
  readonly order: AdminOrderDetail;
  readonly part: SellerPart;
  readonly canReissue: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('orders.actions.pickup');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  if (!canReissue || !hasLivePickupCode(order, part)) return null;

  return (
    <div className="flex flex-col items-start gap-2">
      {done ? <Banner tone="success">{t('done')}</Banner> : null}
      <Button
        variant="secondary"
        onClick={() => {
          setDone(false);
          setOpen(true);
        }}
      >
        {t('open')}
      </Button>
      {open ? (
        <PickupCodeDialog
          orderId={order.orderId}
          sellerOrderId={part.sellerOrderId}
          csrfToken={csrfToken}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            setDone(true);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
