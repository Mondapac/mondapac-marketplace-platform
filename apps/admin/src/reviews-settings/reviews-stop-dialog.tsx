'use client';

import { Banner, Button, Dialog, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { REVIEW_NOTE_MAX, useSentForReview } from '../shared/review-note.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { reviewsProblemOf } from './errors.ts';
import { REVIEWS_STOP_PATH, STOP_CODE, type ReviewsSetting } from './types.ts';

/**
 * The reviews emergency stop, switched on its own (never with the page's Save): it says what it
 * does, takes a reason every time, then the shared step-up dialog asks a fresh two-step code. The
 * answer is the stop's new row; nothing is optimistic.
 */
export function ReviewsStopDialog({
  open,
  stop,
  csrfToken,
  onClose,
  onSwitched,
}: {
  readonly open: boolean;
  readonly stop: ReviewsSetting;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The stop's row as saved, or null when the page must reload it (a stale version). */
  readonly onSwitched: (row: ReviewsSetting | null) => void;
}) {
  const t = useTranslations('reviews-settings.stop');
  const guarded = useGuardedCall();
  const sentForReview = useSentForReview();
  const cancel = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const on = stop.value === 'on';

  function close() {
    setReason('');
    setReasonError(false);
    setProblem(null);
    onClose();
  }

  async function confirm() {
    const note = reason.trim();
    if (note.length === 0 || note.length > REVIEW_NOTE_MAX) {
      setReasonError(true);
      return;
    }
    setBusy(true);
    setProblem(null);
    const answer = await guarded<{
      settings?: readonly (ReviewsSetting & { request?: unknown })[];
    }>(
      'PUT',
      REVIEWS_STOP_PATH,
      { value: on ? 'off' : 'on', expectedVersion: stop.version, note },
      csrfToken,
    );
    setBusy(false);
    if (answer.ok) {
      const row = (answer.body.settings ?? []).find((setting) => setting.code === STOP_CODE);
      if (row !== undefined) {
        const { request, ...saved } = row;
        sentForReview({ request });
        onSwitched(saved);
      } else onSwitched(null);
      close();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const kind = reviewsProblemOf(answer.failure);
    if (kind === 'conflict') onSwitched(null);
    if (kind === 'invalid') setReasonError(true);
    else setProblem(kind);
  }

  return (
    <Dialog
      open={open}
      title={on ? t('off-title') : t('confirm-on-title')}
      onClose={close}
      initialFocus={cancel}
      size="form"
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            variant={on ? 'primary' : 'destructive-solid'}
            disabled={busy}
            onClick={() => void confirm()}
          >
            {on ? t('confirm-off') : t('confirm-on')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm">{on ? t('off-body') : t('on-body')}</p>
        <TextAreaField
          label={t('reason-label')}
          help={t('reason-help')}
          error={reasonError ? t('reason-required') : undefined}
          rows={3}
          value={reason}
          maxLength={REVIEW_NOTE_MAX}
          onChange={(event) => {
            setReason(event.target.value);
            setReasonError(false);
          }}
        />
        {problem === null ? null : (
          <Banner tone="critical">
            <p>{t(`problem.${problem}`)}</p>
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
