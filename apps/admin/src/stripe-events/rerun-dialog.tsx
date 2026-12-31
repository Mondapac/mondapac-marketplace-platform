'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import type { EventRow } from './types.ts';
import { useEventText } from './use-event-text.ts';

type Problem = 'not-failed' | 'not-found' | 'not-ours' | 'stripe' | 'denied' | 'unknown';

/** The refusals that asking again cannot change. */
const FINAL: readonly Problem[] = ['not-failed', 'not-found', 'not-ours', 'denied'];

function problemOf(status: number, code: string): Problem {
  if (code === 'payments.stripe-event.not-failed') return 'not-failed';
  if (code === 'payments.stripe-event.not-ours') return 'not-ours';
  if (code === 'payments.stripe-unavailable') return 'stripe';
  if (status === 404) return 'not-found';
  if (code === 'access.denied') return 'denied';
  return 'unknown';
}

/**
 * Puts one failed event back in the queue. It says what will happen for the kind of the event; the
 * server reads Stripe first and does only what is still to be done. The code is not asked for here:
 * the guarded call lets the shared step-up dialog ask for it, and a cancelled code leaves this
 * dialog as it was.
 */
export function RerunDialog({
  event,
  csrfToken,
  onClose,
  onQueued,
  onStale,
}: {
  readonly event: EventRow | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onQueued: () => void;
  /** It is no longer failed: the page reads it again; the dialog stays with its message. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('stripe-events.rerun');
  const text = useEventText();
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const id = event?.eventId ?? null;

  // Every opening starts clean.
  useEffect(() => {
    if (id !== null) setProblem(null);
  }, [id]);

  const over = problem !== null && FINAL.includes(problem);
  const end = useRef<HTMLButtonElement>(null);
  // The button that had the focus is gone then: the one that is left takes it.
  useLayoutEffect(() => {
    if (over) end.current?.focus();
  }, [over]);

  async function send() {
    if (id === null || busy.current) return;
    setProblem(null);
    busy.current = true;
    setPending(true);
    const result = await guarded(
      'POST',
      `payments/admin/stripe-events/${encodeURIComponent(id)}/rerun`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onQueued();
      return;
    }
    if (isStepUpCancelled(result)) return;
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const found = problemOf(status, code);
    setProblem(found);
    if (found === 'not-failed' || found === 'not-found') onStale();
  }

  return (
    <Dialog
      open={event !== null}
      title={t('title')}
      onClose={() => {
        if (!busy.current) onClose();
      }}
      actions={
        <>
          <Button ref={end} variant="secondary" onClick={onClose} disabled={pending}>
            {t(over ? 'done-button' : 'cancel')}
          </Button>
          {over ? null : (
            <Button loading={pending} onClick={() => void send()}>
              {t('submit')}
            </Button>
          )}
        </>
      }
    >
      {event === null ? null : (
        <div className="flex flex-col gap-4">
          <p className="[overflow-wrap:anywhere]">
            <span className="font-medium">{text.kind(event.kind)}</span>
            <br />
            {event.eventId}
          </p>
          {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
          {over ? null : (
            <>
              <p>{t('effect')}</p>
              {event.kind === 'card-payment' ? (
                <Banner tone="attention">
                  <ul className="flex list-disc flex-col gap-1 ps-4">
                    <li>{t('card-payment-held')}</li>
                    <li>{t('card-payment-released')}</li>
                    <li>{t('card-payment-taken')}</li>
                  </ul>
                </Banner>
              ) : event.kind === 'payout-account' ? (
                <Banner tone="attention">{t('payout-account')}</Banner>
              ) : null}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
