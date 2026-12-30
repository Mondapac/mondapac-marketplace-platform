'use client';

import { Banner, Button, Dialog, Select } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useFleetName } from '../sales/delivery-costs/use-fleet-name.ts';
import { useShortInstant } from '../shared/panel-zone.tsx';
import type { AdminOrderDetail, SellerPart } from './types.ts';

// "Mark as checked…" on the card of a part whose carrier state or cancel the system could not
// confirm (Fulfilment phase 6). It clears the flag with a reason; it books and cancels nothing. With
// "the courier has no booking" the part needs a courier again, and Book another courier shows.
// Needs ordering.order.delivery-check.

/** The flags an admin can clear by checking: the system could not settle them. */
export const CHECKABLE_ATTENTIONS = ['carrier-unknown', 'cancel-unknown'] as const;

export const DELIVERY_CHECK_REASONS = [
  'delivered-confirmed',
  'cancelled-confirmed',
  'handled-outside',
  'false-alarm',
] as const;

/** Also offered when nobody knows whether the courier took the delivery: it may be booked again after. */
const NOT_BOOKED = 'not-booked';

export const hasCheckableFlag = (part: SellerPart): boolean =>
  part.deliveryAttention !== null &&
  (CHECKABLE_ATTENTIONS as readonly string[]).includes(part.deliveryAttention);

const PROBLEMS = [
  'ordering.fulfilment-conflict',
  'ordering.carrier-delivery-active',
  'ordering.order-not-found',
  'ordering.seller-order-not-found',
  'ordering.carrier-unavailable',
  'access.denied',
  'access.unavailable',
  'network',
] as const;

/** The courier that never answered, as `ordering.carrier-try-open` names it. */
type CourierTry = NonNullable<NonNullable<ApiFailure['details']>['openTry']>;

export function DeliveryCheckButton({
  order,
  part,
  canCheck,
  csrfToken,
}: {
  readonly order: AdminOrderDetail;
  readonly part: SellerPart;
  readonly canCheck: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('orders.actions.check');
  const router = useRouter();
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<'checked' | 'not-booked' | null>(null);
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  // The admin confirms for this one try: when another took its place, the server names that one.
  const [asked, setAsked] = useState<CourierTry | null>(null);
  const [newer, setNewer] = useState(false);
  const fleetName = useFleetName();
  const when = useShortInstant();
  const flagged = hasCheckableFlag(part);
  // After a success the page refreshes and the flag is gone: the confirmation stays until then.
  if (!canCheck || (!flagged && done === null)) return null;

  async function confirm() {
    if (busy.current || reason === '') return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'POST',
      `ordering/admin/orders/${order.orderId}/seller-orders/${part.sellerOrderId}/delivery-check`,
      asked === null ? { reason } : { reason, attempt: asked },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setOpen(false);
      setDone(reason === NOT_BOOKED ? 'not-booked' : 'checked');
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const code = result.failure.code;
    const openTry =
      code === 'ordering.carrier-try-open' ? (result.failure.details?.openTry ?? null) : null;
    setNewer(asked !== null);
    setAsked(openTry);
    if (openTry !== null) return;
    setProblem((PROBLEMS as readonly string[]).includes(code) ? code : 'unknown');
  }

  return (
    <div className="flex flex-col items-start gap-2">
      {done === null ? null : (
        <Banner tone="success">{t(done === 'checked' ? 'done' : 'done-not-booked')}</Banner>
      )}
      {flagged ? (
        <Button
          variant="secondary"
          onClick={() => {
            setDone(null);
            setProblem(null);
            setReason('');
            setAsked(null);
            setOpen(true);
          }}
        >
          {t('open')}
        </Button>
      ) : null}
      {open && flagged ? (
        <Dialog
          open
          size="form"
          title={t('title')}
          onClose={() => (pending ? undefined : setOpen(false))}
          actions={
            <>
              <Button variant="secondary" disabled={pending} onClick={() => setOpen(false)}>
                {t('keep')}
              </Button>
              <Button loading={pending} disabled={reason === ''} onClick={() => void confirm()}>
                {asked === null
                  ? t('confirm')
                  : t('confirm-courier', { courier: fleetName(asked.fleet) })}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <p>{t(`body.${part.deliveryAttention === 'cancel-unknown' ? 'cancel' : 'carrier'}`)}</p>
            <Select
              label={t('reason')}
              placeholder={t('reason-placeholder')}
              value={reason}
              disabled={pending}
              required
              options={[
                ...(part.deliveryAttention === 'carrier-unknown' ? [NOT_BOOKED] : []),
                ...DELIVERY_CHECK_REASONS,
              ].map((value) => ({
                value,
                label: t(`reason-option.${value}`),
              }))}
              onChange={(event) => {
                setReason(event.target.value);
                setAsked(null);
              }}
            />
            {reason === NOT_BOOKED ? <p>{t('not-booked-hint')}</p> : null}
            {asked === null ? null : (
              <Banner tone="attention">
                {t(newer ? 'try-newer' : 'try-open', {
                  courier: fleetName(asked.fleet),
                  time: when(asked.askedAt),
                })}
              </Banner>
            )}
            {problem === null ? null : (
              <Banner tone="critical">{t(`problem.${problem.replace(/\./g, '-')}`)}</Banner>
            )}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
