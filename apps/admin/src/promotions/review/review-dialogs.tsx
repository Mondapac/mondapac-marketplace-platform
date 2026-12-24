'use client';

import { Banner, Button, Dialog, RadioGroup, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { PromotionProblem } from '../promotion-commands.ts';
import { useReviewDecision } from './review-commands.ts';
import {
  REJECTION_NOTE_MAX,
  REJECTION_REASONS,
  type RejectionReason,
  type ReviewTarget,
} from './types.ts';

/**
 * Rejects one promotion: a reason from the list, and a note the seller reads (required with
 * "Other"). It says first that a rejected promotion cannot be started again.
 */
export function RejectPromotionDialog({
  target,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly target: ReviewTarget;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  /** The seller changed the promotion, or someone decided it, meanwhile. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('promotions.review.reject');
  const tr = useTranslations('promotions.review.rejection');
  const td = useTranslations('promotions.dialog');
  const command = useReviewDecision(csrfToken);
  const [reason, setReason] = useState<RejectionReason | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<PromotionProblem | null>(null);
  const text = note.trim();
  const length = Array.from(text).length;
  const noteError =
    length > REJECTION_NOTE_MAX
      ? t('note-long', { max: REJECTION_NOTE_MAX })
      : tried && reason === 'OTHER' && text === ''
        ? t('note-required')
        : undefined;

  const close = () => {
    if (!command.pending) onClose();
  };
  async function reject() {
    setTried(true);
    setProblem(null);
    if (reason === null || length > REJECTION_NOTE_MAX || (reason === 'OTHER' && text === '')) {
      return;
    }
    const answer = await command.decide(target, {
      decision: 'REJECT',
      rejectionReason: reason,
      ...(text === '' ? {} : { rejectionNote: text }),
    });
    if (answer === null) onDone();
    else if (answer === 'changed') onStale();
    else if (answer !== 'signed-out' && answer !== 'busy') setProblem(answer);
  }

  return (
    <Dialog
      open
      title={t('title', { name: target.name })}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" disabled={command.pending} onClick={close}>
            {td('cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            type="submit"
            form="promotion-reject"
            loading={command.pending}
          >
            {t('action')}
          </Button>
        </>
      }
    >
      <form
        id="promotion-reject"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void reject();
        }}
      >
        <p>{t('body')}</p>
        <RadioGroup
          legend={t('reason')}
          name="rejection-reason"
          value={reason ?? ''}
          options={REJECTION_REASONS.map((value) => ({ value, label: tr(value) }))}
          disabled={command.pending}
          onChange={(value) =>
            setReason(REJECTION_REASONS.find((candidate) => candidate === value) ?? null)
          }
        />
        {tried && reason === null ? (
          <p role="alert" className="text-sm text-critical-fg">
            {t('reason-required')}
          </p>
        ) : null}
        <TextAreaField
          name="rejection-note"
          rows={3}
          label={t('note')}
          {...(reason === 'OTHER' ? {} : { optionalLabel: t('optional') })}
          help={t('note-help')}
          counter={t('counter', { count: length, max: REJECTION_NOTE_MAX })}
          error={noteError}
          value={note}
          disabled={command.pending}
          onChange={(event) => setNote(event.target.value)}
        />
        {problem === null ? null : <Banner tone="critical">{td(`problem.${problem}`)}</Banner>}
      </form>
    </Dialog>
  );
}

interface BulkResult {
  readonly done: number;
  readonly failed: readonly string[];
}
/** The most names the bulk dialog spells out. */
const NAMES_MAX = 10;

/**
 * Approves the ticked promotions, one request after the other, each on the version the list
 * showed: one the seller changed meanwhile is not approved, and the dialog names it. Reject is one
 * at a time, because the seller is told why.
 */
export function BulkApproveDialog({
  targets,
  leftOut,
  elsewhere,
  csrfToken,
  onClose,
  onFinished,
}: {
  /** The ticked entries that wait for a decision. */
  readonly targets: readonly ReviewTarget[];
  /** How many ticked entries were decided already. */
  readonly leftOut: number;
  /** Ticked on other pages of the list, so not in `targets`. */
  readonly elsewhere: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const t = useTranslations('promotions.review.bulk');
  const command = useReviewDecision(csrfToken);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  async function run() {
    if (running) return;
    setRunning(true);
    let done = 0;
    const failed: string[] = [];
    for (const target of targets) {
      const answer = await command.decide(target, { decision: 'APPROVE' });
      if (answer === null) done += 1;
      else if (answer === 'signed-out') return;
      else failed.push(target.name);
    }
    setRunning(false);
    setResult({ done, failed });
    onFinished();
  }

  const names = (list: readonly string[]) => (
    <>
      <ul className="list-disc ps-5 text-sm">
        {list.slice(0, NAMES_MAX).map((name, index) => (
          <li key={index} className="break-words">
            {name}
          </li>
        ))}
      </ul>
      {list.length > NAMES_MAX ? (
        <p className="text-sm text-fg-muted">{t('more', { count: list.length - NAMES_MAX })}</p>
      ) : null}
    </>
  );

  return (
    <Dialog
      open
      initialFocus={cancel}
      title={t('title', { count: targets.length })}
      onClose={() => (running ? undefined : onClose())}
      actions={
        result !== null || targets.length === 0 ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button ref={cancel} variant="secondary" disabled={running} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button loading={running} onClick={() => void run()}>
              {t('action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {targets.length === 0 ? (
          <Banner tone="info">{t('none')}</Banner>
        ) : result === null ? (
          <>
            <p>{t('body')}</p>
            {names(targets.map((target) => target.name))}
            {leftOut === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('left-out', { count: leftOut })}</p>
            )}
            {elsewhere === 0 ? null : (
              <p className="text-sm text-fg-muted">{t('other-pages', { count: elsewhere })}</p>
            )}
          </>
        ) : (
          <>
            <Banner tone={result.failed.length === 0 ? 'success' : 'attention'}>
              {t('result', { done: result.done, failed: result.failed.length })}
            </Banner>
            {result.failed.length === 0 ? null : names(result.failed)}
          </>
        )}
      </div>
    </Dialog>
  );
}
