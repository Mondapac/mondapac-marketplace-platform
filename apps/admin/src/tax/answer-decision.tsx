'use client';

import { Banner, Button, Dialog, TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  ANSWER_RECORD_ACTION,
  ANSWER_WITHDRAW_ACTION,
  ANSWERS_PATH,
  isOpen,
  TOPICS_ON_HOLD,
  type AdviserAnswer,
  type AdviserTopic,
} from './answers-types.ts';
import { blockedText, isOutdated } from './errors.ts';
import { reasonProblem } from './rates.ts';
import { LetterDownload } from './adviser-letter.tsx';
import { REASON_MAX, REASON_MIN } from './types.ts';
import { useAnswerWords } from './use-answer-words.ts';
import { useTaxCall } from './use-tax-call.ts';

/** What recording or withdrawing does to the topic; the answer in force stays the one it is. */
function effectOf(
  kind: 'record' | 'withdraw',
  { state, topic }: AdviserTopic,
  { verdict }: AdviserAnswer,
): 'opens' | 'stays-open' | 'closes' | 'stays-closed' {
  const opens = kind === 'record' && verdict === 'confirmed' && !TOPICS_ON_HOLD.includes(topic);
  if (opens) return isOpen(state) ? 'stays-open' : 'opens';
  return isOpen(state) ? 'closes' : 'stays-closed';
}

/**
 * Record a prepared answer, or withdraw the recorded one (ADR-0073 decision 4): what it does to the
 * topic, the reason, then a two-step code that works for this answer only. A refusal or a wrong code
 * keeps the reason; when another admin was first the page is read again and the dialog shows it anew.
 */
export function AnswerDecision({
  kind,
  topic,
  answer,
  csrfToken,
  reason,
  onReason,
  onClose,
  onReload,
}: {
  readonly kind: 'record' | 'withdraw';
  readonly topic: AdviserTopic;
  readonly answer: AdviserAnswer;
  readonly csrfToken: string;
  /** Held by the page, so closing the dialog loses nothing. */
  readonly reason: string;
  readonly onReason: (reason: string) => void;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('tax-answers');
  const td = useTranslations('tax-answers.decision');
  const tk = useTranslations(`tax-answers.${kind}`);
  const { dayText, errorOf } = useAnswerWords();
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  const name = t(`topic.${topic.topic}`);
  const wrong = reasonProblem(reason);
  const outdated = isOutdated(problem);
  // While a second admin is required, the one who prepared the answer cannot record it.
  const blocked =
    kind === 'record' && answer.blockedBy !== null ? blockedText(answer.blockedBy) : null;
  const shown = problem ?? blocked;
  const effect = effectOf(kind, topic, answer);

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function confirm() {
    setTries((n) => n + 1);
    if (wrong !== null) return;
    const done = await send(
      'POST',
      `${ANSWERS_PATH}/${encodeURIComponent(answer.id)}/${kind}`,
      {
        version: answer.version,
        reason: reason.trim(),
        ...(kind === 'record' ? { replacesId: topic.recorded?.id ?? null } : {}),
      },
      {
        actionKey: kind === 'record' ? ANSWER_RECORD_ACTION : ANSWER_WITHDRAW_ACTION,
        subject: answer.subject,
      },
    );
    if (done === null) return;
    onReason('');
    onClose();
    toast.success(tk('done', { name }));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={tk('title', { name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {tk('back')}
          </Button>
          {outdated ? (
            <Button onClick={() => void onReload().then((read) => read && clear())}>
              {td('reload')}
            </Button>
          ) : (
            <Button
              variant={kind === 'withdraw' ? 'destructive-solid' : 'primary'}
              loading={pending}
              disabled={blocked !== null}
              onClick={() => void confirm()}
            >
              {tk('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {shown === null ? null : (
          <Banner tone={shown === blocked ? 'attention' : 'critical'}>{errorOf(shown)}</Banner>
        )}
        <dl className="m-0 flex flex-col gap-3 wrap-anywhere">
          <div>
            <dt className="text-sm text-fg-muted">{td('happens')}</dt>
            <dd className="m-0" data-testid="tax-answer-effect">
              {td(`effect.${effect}`)}
              {kind === 'record' &&
              answer.verdict === 'confirmed' &&
              TOPICS_ON_HOLD.includes(topic.topic) ? (
                <p className="m-0 mt-1 text-sm">{t('state-about.on-hold')}</p>
              ) : null}
              {effect === 'opens' || effect === 'closes' ? (
                <p className="m-0 mt-1 text-sm text-fg-muted">
                  {td('covers', { what: t(`unlocks.${topic.topic}`) })}
                </p>
              ) : null}
              <p className="m-0 mt-1 text-sm text-fg-muted">{td('before')}</p>
              {kind === 'record' && topic.recorded !== null ? (
                <p className="m-0 mt-1 text-sm text-fg-muted">
                  {td('replaces', { day: dayText(topic.recorded.answeredOn) })}
                </p>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{td('answer')}</dt>
            <dd className="m-0">
              {t(`verdict.${answer.verdict}`)}
              <p className="m-0 mt-1 max-h-40 overflow-y-auto whitespace-pre-line">
                <bdi>{answer.answer}</bdi>
              </p>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{td('adviser')}</dt>
            <dd className="m-0">
              <bdi>{answer.adviserName}</bdi> · <bdi>{answer.adviserNumber}</bdi> ·{' '}
              {dayText(answer.answeredOn)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">{td('letter')}</dt>
            <dd className="m-0">
              {answer.letterId === null ? (
                t('letter.none')
              ) : answer.letterStored ? (
                <LetterDownload
                  letterId={answer.letterId}
                  answeredOn={answer.answeredOn}
                  name={name}
                />
              ) : (
                t('letter.deleted')
              )}
            </dd>
          </div>
        </dl>
        <TextAreaField
          label={td('reason')}
          help={tk('reason-help')}
          rows={3}
          value={reason}
          required
          autoComplete="off"
          error={
            wrong === 'long' || (tries > 0 && wrong !== null)
              ? td(`reason-${wrong}`, { min: REASON_MIN, max: REASON_MAX })
              : undefined
          }
          onChange={(event) => onReason(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{td('code-note')}</p>
      </div>
    </Dialog>
  );
}
