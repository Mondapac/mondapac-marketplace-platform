'use client';

import { Banner, DataList, Select, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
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
 * it is sent.
 */
export function CorrectDialog({
  member,
  limits,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly member: PointsMember;
  readonly limits: CorrectionLimits;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('points-program.members.correct');
  const text = usePointsText();
  const { run, pending } = useCouponCommand(csrfToken);
  const [direction, setDirection] = useState<Direction>('give');
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const key = useRef<{ readonly value: string; readonly signature: string } | null>(null);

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
    setTried(true);
    setRefusal(null);
    if (pointsProblem !== null || reason === '' || noteWrong) return;
    const request = { points, reason, note: note.trim() };
    // The same request keeps its key (a retry after a lost answer); a changed one gets a new key.
    const signature = JSON.stringify(request);
    if (key.current?.signature !== signature)
      key.current = { value: crypto.randomUUID(), signature };
    const answer = await run<CorrectionOutcome>(correctionsPath(member.accountId), {
      ...request,
      requestKey: key.current.value,
    });
    if (answer.kind === 'silent') return;
    if (answer.kind === 'failed') {
      const { failure } = answer;
      if (failure.code === 'idempotency.key-reused') key.current = null;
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
    onDone();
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
        if (!pending) onClose();
      }}
    >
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
      {second ? <Banner tone="attention">{t('second')}</Banner> : null}
    </DocumentDialog>
  );
}
