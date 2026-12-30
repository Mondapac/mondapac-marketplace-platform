'use client';

import { Badge, Button, Card, toast, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { CaseTextDialog } from './case-text-dialog.tsx';
import type { AnswerCheck, DeliveryCheck, DisputeCaseWork, EvidenceState } from './case-types.ts';

const TONE: Readonly<Record<EvidenceState, BadgeTone>> = {
  ready: 'success',
  missing: 'critical',
  'not-needed': 'neutral',
  'no-record': 'neutral',
  'not-loaded': 'attention',
};

/** One state for several stores: ready only when every store that needs it is. */
export function stateOfAll(states: readonly EvidenceState[]): EvidenceState {
  const needed = states.filter((state) => state !== 'not-needed');
  if (needed.length === 0) return 'not-needed';
  return needed.every((state) => state === 'ready') ? 'ready' : 'missing';
}

function StateBadge({
  state,
  closed,
}: {
  readonly state: EvidenceState;
  readonly closed: boolean;
}) {
  const t = useTranslations('disputes.evidence-list.state');
  return (
    // On a closed case nothing can be sent any more: missing is a fact, not an alarm.
    <Badge tone={closed && state === 'missing' ? 'neutral' : TONE[state]}>{t(state)}</Badge>
  );
}

function Row({
  title,
  state,
  closed,
  children,
}: {
  readonly title: string;
  readonly state: EvidenceState;
  readonly closed: boolean;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 font-semibold text-fg">{title}</h3>
        <StateBadge state={state} closed={closed} />
      </div>
      {children}
    </li>
  );
}

/**
 * What the evidence of a dispute needs and what is already there: the order and its receipt, the
 * delivery proof, the emails the buyer was sent and each seller's answer, which an admin can ask
 * for again and record. What could not be read is "not loaded", never "missing".
 */
export function EvidenceCard({
  work,
  closed,
  zone,
  csrfToken,
  onChanged,
}: {
  readonly work: DisputeCaseWork;
  readonly closed: boolean;
  readonly zone: string;
  readonly csrfToken: string;
  /** Something was saved: read the case's work again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('disputes.evidence-list');
  const locale = useLocale();
  const [recording, setRecording] = useState<AnswerCheck | null>(null);
  const [reminding, setReminding] = useState<string | null>(null);
  const [remindError, setRemindError] = useState<{ id: string; text: string } | null>(null);
  const busy = useRef(false);
  const recordingId = recording?.sellerOrderId ?? '';
  // Remind goes away once it is used: focus then goes to the store it was about.
  const reminded = useRef<string | null>(null);
  const reminders = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (reminded.current === null || document.activeElement !== document.body) return;
    reminders.current
      ?.querySelector<HTMLElement>(`[data-seller-order="${reminded.current}"]`)
      ?.focus();
    reminded.current = null;
  }, [work]);
  const when = (iso: string) => shortInstantInZone(iso, locale, zone);
  const { order, delivery, emails, answers } = work.evidence;
  const storeOf = (part: {
    storeName: string | null;
    sellerId?: string;
    reference: string | null;
  }) =>
    part.storeName?.trim() ||
    (part.sellerId === undefined ? part.reference : t('store', { id: shortId(part.sellerId) }));

  const deliveryText = (part: DeliveryCheck): string => {
    if (part.state === 'not-needed') return t('delivery.cancelled');
    if (part.deliveredAt === null) {
      if (part.pickup) return t('delivery.not-collected');
      return part.shippedAt === null
        ? t('delivery.not-shipped')
        : t('delivery.shipped', { at: when(part.shippedAt) });
    }
    if (part.pickup) return t('delivery.collected', { at: when(part.deliveredAt) });
    const courier = part.hasCourierRecord === true;
    const proof =
      part.hasTracking && courier
        ? 'both'
        : part.hasTracking
          ? 'tracking'
          : courier
            ? 'courier'
            : 'none';
    return t(`delivery.delivered-${proof}`, { at: when(part.deliveredAt) });
  };
  const answerText = (answer: AnswerCheck): string => {
    if (answer.recordedAt !== null) return t('answer.recorded', { at: when(answer.recordedAt) });
    if (answer.state === 'not-needed') return t('answer.not-needed');
    return answer.askedAt === null
      ? t('answer.not-asked')
      : t('answer.asked', { at: when(answer.askedAt) });
  };

  async function remind(answer: AnswerCheck) {
    if (busy.current) return;
    busy.current = true;
    setReminding(answer.sellerOrderId);
    setRemindError(null);
    const result = await callApi(
      'POST',
      `commission-payouts/admin/disputes/${encodeURIComponent(work.disputeId)}/seller-orders/${encodeURIComponent(answer.sellerOrderId)}/reminder`,
      {},
      csrfToken,
    );
    busy.current = false;
    setReminding(null);
    if (result.ok) {
      reminded.current = answer.sellerOrderId;
      toast.success(t('answer.reminded', { store: storeOf(answer) ?? '' }));
      onChanged();
      return;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    // Someone else reminded or recorded meanwhile: the row shows the latest.
    if (
      code === 'commission-payouts.dispute.reminded-recently' ||
      code === 'commission-payouts.dispute.reminder-not-needed'
    ) {
      onChanged();
      setRemindError({ id: answer.sellerOrderId, text: t('answer.remind-stale') });
      return;
    }
    setRemindError({
      id: answer.sellerOrderId,
      text: t(status === 403 ? 'answer.remind-denied' : 'answer.remind-failed'),
    });
  }

  const notLoaded = <p className="text-sm text-fg-muted">{t('not-loaded')}</p>;
  return (
    <Card title={t('title')}>
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      <ul className="flex flex-col divide-y divide-line-row">
        <Row title={t('row.order')} state={order.state} closed={closed}>
          {order.state === 'not-loaded' ? (
            notLoaded
          ) : (
            <p className="text-sm">
              {order.paidAt === null
                ? t('order.not-paid')
                : t('order.paid', { at: when(order.paidAt) })}
            </p>
          )}
        </Row>
        <Row
          title={t('row.delivery')}
          state={delivery === null ? 'not-loaded' : stateOfAll(delivery.map((part) => part.state))}
          closed={closed}
        >
          {delivery === null ? (
            notLoaded
          ) : delivery.length === 1 ? (
            <p className="text-sm">{deliveryText(delivery[0]!)}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {delivery.map((part) => (
                <li key={part.sellerOrderId} className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm wrap-anywhere">
                    <bdi className="font-medium">{storeOf(part)}</bdi>
                    <span className="block">{deliveryText(part)}</span>
                  </p>
                  <StateBadge state={part.state} closed={closed} />
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row title={t('row.emails')} state={emails.state} closed={closed}>
          {emails.state === 'not-loaded' ? (
            notLoaded
          ) : (
            <p className="text-sm">
              {emails.lastSentAt !== null
                ? t('emails.sent', { count: emails.count, at: when(emails.lastSentAt) })
                : t('emails.no-record')}
            </p>
          )}
        </Row>
        <Row
          title={t('row.answers')}
          state={stateOfAll(answers.map((answer) => answer.state))}
          closed={closed}
        >
          {answers.length === 0 ? <p className="text-sm">{t('answer.no-seller')}</p> : null}
          <ul ref={reminders} className="flex flex-col gap-3">
            {answers.map((answer) => (
              <li key={answer.sellerOrderId} className="flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <p
                    tabIndex={-1}
                    data-seller-order={answer.sellerOrderId}
                    className="min-w-0 text-sm outline-none wrap-anywhere"
                  >
                    <bdi className="font-medium">{storeOf(answer)}</bdi>
                    <span className="block">{answerText(answer)}</span>
                  </p>
                  {answers.length > 1 ? <StateBadge state={answer.state} closed={closed} /> : null}
                </div>
                {answer.recordedAt === null ? null : (
                  <p
                    className={`text-sm whitespace-pre-wrap wrap-anywhere ${answer.body === null ? 'text-fg-muted italic' : ''}`}
                  >
                    {answer.body ?? t('answer.unreadable')}
                  </p>
                )}
                {answer.canRemind || answer.canRecord ? (
                  <div className="flex flex-wrap gap-2">
                    {answer.canRemind ? (
                      <Button
                        variant="secondary"
                        aria-label={t('answer.remind-label', { store: storeOf(answer) ?? '' })}
                        loading={reminding === answer.sellerOrderId}
                        onClick={() => void remind(answer)}
                      >
                        {t('answer.remind')}
                      </Button>
                    ) : null}
                    {answer.canRecord ? (
                      <Button
                        variant="secondary"
                        aria-label={t(
                          answer.recordedAt === null ? 'answer.record-label' : 'answer.again-label',
                          { store: storeOf(answer) ?? '' },
                        )}
                        onClick={() => setRecording(answer)}
                      >
                        {t(answer.recordedAt === null ? 'answer.record' : 'answer.again')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {answer.remindedAt !== null && answer.remindAgainAt !== null ? (
                  <p className="text-sm text-fg-muted">
                    {t('answer.wait', {
                      at: when(answer.remindedAt),
                      after: when(answer.remindAgainAt),
                    })}
                  </p>
                ) : null}
                {remindError?.id === answer.sellerOrderId ? (
                  <p role="alert" className="text-sm text-critical-fg">
                    {remindError.text}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </Row>
      </ul>
      <CaseTextDialog
        open={recording !== null}
        title={t('answer.dialog-title')}
        intro={
          recording === null
            ? undefined
            : t.rich('answer.dialog-about', {
                store: storeOf(recording) ?? '',
                name: (text) => <bdi className="font-medium">{text}</bdi>,
              })
        }
        label={t('answer.dialog-label')}
        help={t('answer.dialog-help')}
        saveLabel={t('answer.dialog-save')}
        save={(body) =>
          callApi(
            'POST',
            `commission-payouts/admin/disputes/${encodeURIComponent(work.disputeId)}/seller-orders/${encodeURIComponent(recordingId)}/answer`,
            { body },
            csrfToken,
          )
        }
        onClose={() => setRecording(null)}
        onSaved={() => {
          setRecording(null);
          toast.success(t('answer.saved'));
          onChanged();
        }}
      />
    </Card>
  );
}
