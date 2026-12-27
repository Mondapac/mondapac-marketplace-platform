'use client';

import { Banner, Button, DataList, Dialog, TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useInstant } from '../shared/panel-zone.tsx';
import { limitReasonProblem } from './amounts.ts';
import { isOutdated, limitProblemOf } from './errors.ts';
import {
  LIMIT_REASON_MAX,
  LIMIT_REASON_MIN,
  LIMIT_WAIT_HOURS,
  type Limit,
  type LimitActions,
  type LimitPending,
  type LimitWords,
} from './types.ts';
import { useLimitCall } from './use-limit-call.ts';
import { useLimitText } from './use-limit-text.ts';

/**
 * The change of a limit that waits: what it changes, who asked and why. From here a second admin
 * approves it, and any admin who may change limits cancels it before its start, with a reason. Both
 * ask for a two-step code that works for this change only.
 */
export function PendingLimitDialog({
  limit,
  pending: change,
  words,
  currency,
  path,
  actions,
  canManage,
  csrfToken,
  onClose,
  onReload,
  onDone,
}: {
  readonly limit: Limit;
  readonly pending: LimitPending;
  readonly words: LimitWords;
  readonly currency: string;
  readonly path: string;
  readonly actions: LimitActions;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Reads the list again and leaves this dialog open; false when that failed. */
  readonly onReload: () => Promise<boolean>;
  /** The change was made: closes this dialog and reads the list again. */
  readonly onDone: () => void;
}) {
  const t = useTranslations('limits.pending');
  const all = useTranslations('limits');
  const former = useTranslations('settings.history')('who-unnamed');
  const instant = useInstant();
  const text = useLimitText(currency);
  const { send, pending, problem, clear, refresh } = useLimitCall(csrfToken);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  const wrongReason = limitReasonProblem(reason, LIMIT_REASON_MIN, LIMIT_REASON_MAX);
  const waitsForApproval = change.startsAt === null;
  const canApprove = waitsForApproval && change.blockedBy === null && actions.approve !== undefined;
  const blocked =
    canManage && waitsForApproval && change.blockedBy !== null
      ? change.blockedBy === 'access.unavailable'
        ? 'approver-unknown'
        : limitProblemOf({ code: change.blockedBy, status: 409 })
      : null;

  useEffect(() => {
    if (cancelling) form.current?.querySelector<HTMLElement>('textarea')?.focus();
  }, [cancelling, tries]);

  async function decide(kind: 'approve' | 'cancel') {
    const actionKey = actions[kind];
    if (actionKey === undefined) return;
    if (kind === 'cancel') {
      setTries((n) => n + 1);
      if (wrongReason !== null) return;
    }
    const done = await send(
      `${path}/${encodeURIComponent(change.id)}/${kind}`,
      kind === 'cancel' ? { reason: reason.trim() } : {},
      { actionKey, subject: change.id },
    );
    if (!done) return;
    onDone();
    toast.success(t(`${kind}-done`, { name: words.name }));
  }

  const buttons = () => {
    if (isOutdated(problem)) {
      return (
        <Button loading={pending} onClick={() => void refresh(onReload)}>
          {all('reload')}
        </Button>
      );
    }
    if (!canManage) return null;
    if (cancelling) {
      return (
        <Button variant="destructive-solid" loading={pending} onClick={() => void decide('cancel')}>
          {t('cancel')}
        </Button>
      );
    }
    return (
      <>
        {change.cancellable ? (
          <Button variant="destructive" disabled={pending} onClick={() => setCancelling(true)}>
            {t('cancel')}
          </Button>
        ) : null}
        {canApprove ? (
          <Button loading={pending} onClick={() => void decide('approve')}>
            {t('approve')}
          </Button>
        ) : null}
      </>
    );
  };

  return (
    <Dialog
      open
      size="form"
      title={
        cancelling ? t('cancel-title', { name: words.name }) : t('title', { name: words.name })
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => {
              clear();
              if (cancelling) setCancelling(false);
              else onClose();
            }}
          >
            {cancelling ? t('back') : all('close')}
          </Button>
          {buttons()}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{all(`error.${problem}`)}</Banner>}
        {problem === null && blocked !== null && !cancelling ? (
          <Banner tone="attention">{all(`error.${blocked}`)}</Banner>
        ) : null}
        {cancelling ? (
          <>
            <p className="m-0">{t('cancel-body', { amount: text(limit.amount, limit.unit) })}</p>
            <TextAreaField
              label={t('cancel-reason')}
              help={all('reason-help')}
              rows={3}
              value={reason}
              required
              autoComplete="off"
              error={
                wrongReason === 'long' || (tries > 0 && wrongReason !== null)
                  ? all(`reason-${wrongReason}`, { min: LIMIT_REASON_MIN, max: LIMIT_REASON_MAX })
                  : undefined
              }
              onChange={(event) => setReason(event.target.value)}
            />
          </>
        ) : (
          <DataList
            missing="-"
            rows={[
              { label: all('col.now'), value: <bdi>{text(limit.amount, limit.unit)}</bdi> },
              { label: t('new'), value: <bdi>{text(change.amount, limit.unit)}</bdi> },
              {
                label: t('starts'),
                value:
                  change.startsAt === null
                    ? t('starts-after-approval', { hours: LIMIT_WAIT_HOURS })
                    : instant(change.startsAt),
              },
              {
                label: t('asked'),
                value: (
                  <bdi>
                    {t('who-when', {
                      who: change.requestedBy ?? former,
                      when: instant(change.requestedAt),
                    })}
                  </bdi>
                ),
              },
              ...(limit.secondAdmin && !waitsForApproval
                ? [{ label: t('approved'), value: <bdi>{change.approvedBy ?? former}</bdi> }]
                : []),
              {
                label: all('reason'),
                value: <span className="whitespace-pre-line wrap-anywhere">{change.reason}</span>,
              },
            ]}
          />
        )}
        {canManage && (cancelling || canApprove) ? (
          <p className="m-0 text-sm text-fg-muted">{all('code-note')}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
