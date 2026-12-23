'use client';

import { Banner, Button, Dialog, RadioGroup, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { ordersAnswered } from '../notifications/orders-answered.ts';
import { useEffect, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { UNAVAILABLE_STALE, unavailableProblemOf } from './errors.ts';
import { REJECT_REASONS, type SellerOrderView } from './types.ts';

/**
 * "Reject order": the shop cannot take an order that waits for its answer. It names a reason from
 * the API's fixed list; MondaPac cancels the order and refunds the customer in full at once, and
 * the refund comes out of the shop's earnings. A protected action (it moves money): the step-up
 * dialog may ask for a code. The refund amount is worked out by the API.
 */
export function RejectDialog({
  open,
  onClose,
  order,
  csrfToken,
  onDone,
  counter,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly order: Pick<SellerOrderView, 'sellerOrderId' | 'reference'>;
  readonly csrfToken: string;
  /** The order was rejected: the screen reads its data again. */
  readonly onDone?: () => void;
  /**
   * Set on the Counter screen: the answer then holds no customer or amount. `onStale`: the order was
   * answered or cancelled meanwhile, so there is nothing left to reject.
   */
  readonly counter?: { readonly onStale: () => void };
}) {
  const t = useTranslations('orders.reject');
  const router = useRouter();
  const callGuarded = useGuardedCall();
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);

  // A closed dialog starts clean next time.
  useEffect(() => {
    if (!open) {
      setReason('');
      setProblem(null);
    }
  }, [open]);

  async function submit() {
    if (busy.current || reason === '') return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await (counter === undefined
      ? callGuarded<unknown>(
          'POST',
          `ordering/seller/orders/${order.sellerOrderId}/reject`,
          { reason },
          csrfToken,
        )
      : callGuarded<unknown>(
          'POST',
          `ordering/seller/orders/counter/${order.sellerOrderId}/reject`,
          { reason },
          csrfToken,
        ));
    busy.current = false;
    setPending(false);
    if (isStepUpCancelled(result)) return;
    if (result.ok) {
      ordersAnswered();
      onClose();
      toast.success(t('done', { id: order.reference }));
      if (onDone === undefined) router.refresh();
      else onDone();
      return;
    }
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = unavailableProblemOf(failure);
    if (UNAVAILABLE_STALE.has(key)) {
      onClose();
      if (counter !== undefined) {
        counter.onStale();
        return;
      }
      toast.error(t(`error.${key}`));
      if (onDone === undefined) router.refresh();
      else onDone();
      return;
    }
    setProblem(key);
  }

  return (
    <Dialog
      open={open}
      title={t('title', { id: order.reference })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('keep')}
          </Button>
          <Button
            variant="destructive-solid"
            loading={pending}
            disabled={reason === ''}
            onClick={() => void submit()}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : (
          <div aria-live="polite">
            <Banner tone="critical">{t(`error.${problem}`)}</Banner>
          </div>
        )}
        <p>{t('body')}</p>
        <RadioGroup
          legend={t('reason')}
          name="reject-reason"
          value={reason}
          onChange={setReason}
          disabled={pending}
          options={REJECT_REASONS.map((value) => ({ value, label: t(`reasons.${value}`) }))}
        />
        <p className="text-sm text-fg-muted">{t('final')}</p>
      </div>
    </Dialog>
  );
}
