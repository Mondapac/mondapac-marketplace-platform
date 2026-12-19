'use client';

import { Banner, Button, Dialog, TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../../step-up/step-up.tsx';
import {
  API_ACTIVITY_REQUESTS,
  REASON_MAX,
  decisionErrorOf,
  type ActivityRequestRow,
  type DecisionAnswer,
  type RequestDecision,
} from './types.ts';

/**
 * The decision on one business activity change request, opened from the row's Actions menu
 * (confirmation level 2: it names the store and the change, Cancel holds the focus). Approving
 * replaces the store's activities with the requested set and asks a fresh two-step code; a
 * turn-down needs a reason the seller reads. A refused decision is told in the dialog; one that
 * went stale closes it and the list reads again, with the reason said above the list.
 */
export function RequestDecisionDialog({
  row,
  decision,
  storeName,
  change,
  csrfToken,
  onClose,
  onSettled,
}: {
  readonly row: ActivityRequestRow | null;
  readonly decision: RequestDecision | null;
  /** The store as the list names it. */
  readonly storeName: string;
  /** The change as one line ("Adds Butcher; main becomes Butcher"). */
  readonly change: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The decision was made, or the request turned out stale (`why` names the error key). */
  readonly onSettled: (why?: string) => void;
}) {
  const t = useTranslations('business-activities.requests');
  const call = useGuardedCall();
  const cancel = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setReason('');
    setProblem(null);
  }, [row?.id, decision]);

  if (row === null || decision === null) return null;
  const trimmed = reason.trim();
  const ready = decision === 'approve' || trimmed !== '';

  async function submit() {
    if (busy.current || row === null || decision === null || !ready) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await call<DecisionAnswer>(
      'POST',
      `${API_ACTIVITY_REQUESTS}/${row.id}/${decision}`,
      { version: row.version, ...(trimmed === '' ? {} : { reason: trimmed }) },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(
        t(
          result.body.status === 'approved'
            ? result.body.changed
              ? 'decided.approved'
              : 'decided.approved-unchanged'
            : 'decided.turned-down',
        ),
      );
      onSettled();
      return;
    }
    // The admin closed the code dialog: the decision stays open as it was, with no message.
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const next = decisionErrorOf(
      result.failure.code,
      result.failure.status,
      result.failure.details?.fields,
    );
    if (next.reload) onSettled(next.key);
    else setProblem(next.key);
  }

  return (
    <Dialog
      open
      size="form"
      title={t(`dialog.${decision}.title`)}
      onClose={() => {
        if (!pending) onClose();
      }}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant={decision === 'approve' ? 'primary' : 'destructive-solid'}
            loading={pending}
            disabled={!ready || pending}
            onClick={() => void submit()}
          >
            {t(`dialog.${decision}.confirm`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="wrap-anywhere">{t(`dialog.${decision}.body`, { store: storeName })}</p>
        <p className="wrap-anywhere rounded-md bg-muted p-3 text-sm">{change}</p>
        {row.note === '' ? null : (
          <div className="text-sm">
            <span className="font-medium">{t('dialog.note')}</span>{' '}
            <span className="wrap-anywhere whitespace-pre-line" dir="auto">
              {row.note}
            </span>
          </div>
        )}
        {problem === null ? null : (
          <div role="alert">
            <Banner tone="critical">{t(`error.${problem}`)}</Banner>
          </div>
        )}
        <TextAreaField
          name="reason"
          label={decision === 'approve' ? t('reason-optional') : t('reason')}
          help={decision === 'approve' ? t('reason-approve-help') : t('reason-help')}
          rows={3}
          value={reason}
          maxLength={REASON_MAX}
          dir="auto"
          counter={`${[...reason].length} / ${REASON_MAX}`}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
    </Dialog>
  );
}
