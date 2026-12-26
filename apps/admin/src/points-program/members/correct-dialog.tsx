'use client';

import { Banner, DataList, Select, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ApiFailure } from '../../api/client.ts';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { useCouponCommand } from '../../coupons/coupon-commands.ts';
import {
  CORRECTION_REASONS,
  NOTE_MAX,
  correctionsPath,
  needsSecondAdmin,
  type CorrectionLimits,
  type CorrectionOutcome,
  type PointsMember,
} from './types.ts';
import { usePointsText } from './use-points-text.ts';

const PROBLEMS: Readonly<Record<string, string>> = {
  network: 'network',
  'idempotency.key-reused': 'done-before',
  'loyalty.own-account': 'own-account',
  'loyalty.not-enough-points': 'not-enough',
  'loyalty.correction-waiting': 'waiting',
  'loyalty.correction-limit': 'limit',
  'loyalty.member-not-found': 'gone',
  'loyalty.disabled': 'off',
  'loyalty.unavailable': 'unavailable',
  'access.unavailable': 'unavailable',
  'validation.failed': 'check',
};
const problemOf = ({ code, status }: ApiFailure): string =>
  PROBLEMS[code] ?? (status === 403 ? 'denied' : 'generic');

type Direction = 'give' | 'take';

/**
 * Gives points to one buyer or takes them, with a reason, a note and a fresh two-step code. Over the
 * month's limits of the buyer or of the admin it goes to a second admin, and the dialog says so before
 * it is sent. The key comes from the page and lasts until the page has read the balance again: after a
 * lost answer nothing the admin edits here can correct the points a second time.
 */
export function CorrectDialog({
  member,
  limits,
  requestKey,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly member: PointsMember;
  readonly limits: CorrectionLimits;
  readonly requestKey: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The balance may have changed: read it again. `answered` is false when the answer was lost. */
  readonly onDone: (answered: boolean) => void;
}) {
  const t = useTranslations('points-program.members.correct');
  const text = usePointsText();
  const { run, pending } = useCouponCommand(csrfToken);
  const [direction, setDirection] = useState<Direction>('give');
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [attempts, setAttempts] = useState(0);
  const tried = attempts > 0;
  const [refusal, setRefusal] = useState<string | null>(null);
  const sent = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attempts > 0) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);
  // On a phone the form scrolls under the buttons: a refusal at its top must not stay out of sight.
  useEffect(() => {
    if (refusal !== null) body.current?.closest('form')?.scrollIntoView({ block: 'start' });
  }, [refusal]);

  const whole = /^[0-9]{1,9}$/.test(typed.trim()) ? Number(typed.trim()) : 0;
  const points = direction === 'give' ? whole : -whole;
  const after = BigInt(member.available) + BigInt(points);
  const pointsProblem =
    whole === 0
      ? t('points-error')
      : whole > limits.maxPoints
        ? t('points-max', { max: limits.maxPoints })
        : direction === 'take' && after < 0n
          ? t('points-short', { available: text.count(member.available) })
          : null;
  const noteLength = [...note.trim()].length;
  const noteWrong = noteLength === 0 || noteLength > NOTE_MAX;
  const second = pointsProblem === null && needsSecondAdmin(points, limits);

  async function submit() {
    setAttempts((now) => now + 1);
    setRefusal(null);
    if (pointsProblem !== null || reason === '' || noteWrong) return;
    const answer = await run<CorrectionOutcome>(correctionsPath(member.accountId), {
      points,
      reason,
      note: note.trim(),
      requestKey,
    });
    if (answer.kind === 'silent') return;
    sent.current = true;
    if (answer.kind === 'failed') {
      const { failure } = answer;
      setRefusal(t(`problem.${problemOf(failure)}`, { number: failure.details?.number ?? 0 }));
      return;
    }
    const { request: filed, available } = answer.body;
    if (filed === null)
      toast.success(t('done', { available: text.count(available) }), { id: 'points-correction' });
    else
      toast.info(t('filed', { number: filed.number }), {
        id: 'points-correction',
        action: {
          label: t('open-request'),
          onClick: () => window.location.assign(`/system-requests/${filed.id}`),
        },
      });
    onDone(true);
    onClose();
  }

  return (
    <DocumentDialog
      form
      title={t('title', { name: text.nameOf(member) })}
      confirm={t(second ? 'send' : direction)}
      labels={{ cancel: t('cancel'), reload: t('cancel') }}
      pending={pending}
      refusal={refusal}
      stale={false}
      onConfirm={() => void submit()}
      onClose={() => {
        if (pending) return;
        // An answer that failed may still have changed the points.
        if (sent.current) onDone(false);
        onClose();
      }}
    >
      <div ref={body} className="flex min-w-0 flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('direction')}
            value={direction}
            options={(['give', 'take'] as const).map((value) => ({ value, label: t(value) }))}
            onChange={(event) => setDirection(event.target.value === 'take' ? 'take' : 'give')}
          />
          <TextField
            label={t('points')}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            maxLength={9}
            value={typed}
            error={tried ? (pointsProblem ?? undefined) : undefined}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        {second ? <Banner tone="attention">{t('second')}</Banner> : null}
        <Select
          label={t('reason')}
          value={reason}
          placeholder={t('reason-choose')}
          options={CORRECTION_REASONS.map((value) => ({ value, label: t(`reason-name.${value}`) }))}
          error={tried && reason === '' ? t('reason-error') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <TextAreaField
          label={t('note')}
          help={t('note-help')}
          rows={3}
          maxLength={NOTE_MAX}
          value={note}
          error={tried && noteWrong ? t('note-error', { max: NOTE_MAX }) : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
        <DataList
          missing="-"
          rows={[
            {
              label: t('balance'),
              value:
                pointsProblem === null
                  ? t('balance-after', {
                      before: text.count(member.available),
                      after: text.count(after.toString()),
                    })
                  : text.count(member.available),
            },
            ...(['buyerMonth', 'staffMonth'] as const).map((name) => ({
              label: t(`limit.${name}`),
              value: t('limit-used', {
                used: text.count(limits[name].used),
                limit: text.count(limits[name].limit),
              }),
            })),
          ]}
        />
      </div>
    </DocumentDialog>
  );
}
