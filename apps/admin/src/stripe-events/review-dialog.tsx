'use client';

import { Banner, Button, Dialog, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { REVIEW_NOTE_MAX, type EventRow } from './types.ts';
import { useEventText } from './use-event-text.ts';

type Problem = 'already-reviewed' | 'not-reviewable' | 'not-found' | 'denied' | 'unknown';

/** The refusals that asking again cannot change. */
const FINAL: readonly Problem[] = ['already-reviewed', 'not-reviewable', 'not-found', 'denied'];

function problemOf(status: number, code: string): Problem {
  if (code === 'payments.stripe-event.already-reviewed') return 'already-reviewed';
  if (code === 'payments.stripe-event.not-reviewable') return 'not-reviewable';
  if (status === 404) return 'not-found';
  if (code === 'access.denied') return 'denied';
  return 'unknown';
}

/**
 * Marks one refused card payment as reviewed, with a note. It says first what to check: nothing here
 * moves money, so the admin has to have looked at the payment in the Stripe Dashboard before.
 */
export function ReviewDialog({
  event,
  csrfToken,
  onClose,
  onReviewed,
  onStale,
}: {
  readonly event: EventRow | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReviewed: () => void;
  /** It needs no review any more: the page reads it again; the dialog stays with its message. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('stripe-events.review');
  const text = useEventText();
  const locale = useLocale();
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState<'required' | 'too-long' | 'format' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const field = useRef<HTMLDivElement>(null);
  const id = event?.eventId ?? null;

  // Every opening starts clean.
  useEffect(() => {
    if (id === null) return;
    setNote('');
    setWrong(null);
    setProblem(null);
  }, [id]);

  const over = problem !== null && FINAL.includes(problem);
  const length = Array.from(note.trim()).length;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);

  function refuse(why: 'required' | 'too-long' | 'format') {
    setWrong(why);
    field.current?.querySelector('textarea')?.focus();
  }

  async function send() {
    if (id === null || busy.current) return;
    setProblem(null);
    if (length === 0) return refuse('required');
    if (length > REVIEW_NOTE_MAX) return refuse('too-long');
    setWrong(null);
    busy.current = true;
    setPending(true);
    const result = await callApi(
      'POST',
      `payments/admin/stripe-events/${encodeURIComponent(id)}/review`,
      { note: note.trim() },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onReviewed();
      return;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (code === 'validation.failed') return refuse('format');
    const found = problemOf(status, code);
    setProblem(found);
    if (FINAL.includes(found) && found !== 'denied') onStale();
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
          <Button variant="secondary" onClick={onClose} disabled={pending}>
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
            <bdi>{event.objectId}</bdi>
          </p>
          {problem === null ? null : <Banner tone="critical">{t(`error.${problem}`)}</Banner>}
          {over ? null : (
            <>
              <p>{t('check-first')}</p>
              <div ref={field}>
                <TextAreaField
                  label={t('note')}
                  help={t('note-help')}
                  rows={3}
                  dir="auto"
                  value={note}
                  readOnly={pending}
                  counter={t('note-counter', {
                    count: number(length),
                    max: number(REVIEW_NOTE_MAX),
                  })}
                  error={wrong === null ? undefined : t(`note-error.${wrong}`)}
                  onChange={(change) => {
                    setNote(change.target.value);
                    setWrong(null);
                  }}
                />
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
