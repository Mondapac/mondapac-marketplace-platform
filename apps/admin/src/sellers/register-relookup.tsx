'use client';

import { ActionRow, Banner, Button, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { registerCheckPath, type RegisterRelookupRead } from './register-check-types.ts';

/** A message key under `sellers.relookup.error` for each refusal the API names. */
const BY_CODE: Readonly<Record<string, string>> = {
  'lookup.limit': 'daily-limit',
  'request.throttled': 'market-limit',
  'review.no-register-lookup': 'no-lookup',
  'file.incomplete': 'no-number',
  'seller-access.wrong-state': 'approved',
  'file.decision-in-progress': 'in-progress',
  'conflict.stale': 'number-changed',
  'file.not-found': 'not-found',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
};

/**
 * The page no longer shows the seller's file as it is, so it is read again. That can remove this
 * button, so the message is a toast, which outlives it.
 */
const RELOAD = ['no-lookup', 'no-number', 'approved', 'in-progress', 'number-changed'];

export function relookupErrorOf(failure: ApiFailure): string {
  return (
    BY_CODE[failure.code] ??
    (failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown')
  );
}

type Tone = 'info' | 'attention' | 'critical';

/** What an answer that stays on the page says. */
function noteOf({ answer, state }: RegisterRelookupRead): { key: string; tone: Tone } {
  if (answer === 'unavailable') {
    // An earlier answer stays as it was, so the page does not say "unavailable" then.
    return { key: state === 'unavailable' ? 'answer.no-answer' : 'answer.kept', tone: 'attention' };
  }
  if (answer === 'not-found' || answer === 'cancelled') {
    return { key: `answer.${answer}`, tone: 'attention' };
  }
  return { key: 'answer.other', tone: 'info' };
}

/**
 * Asks the business register again for the number the seller's file holds now (sellers design 7.7):
 * the way out of a wrong "not found", which a manual check can't clear. The API limits the calls
 * per admin and per Market, and audits each one.
 */
export function RegisterRelookup({
  sellerId,
  csrfToken,
  disabled = false,
}: {
  readonly sellerId: string;
  readonly csrfToken: string;
  /** A decision is being settled: the API refuses the call until then. */
  readonly disabled?: boolean;
}) {
  const t = useTranslations('sellers.relookup');
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ readonly key: string; readonly tone: Tone } | null>(null);
  const busy = useRef(false);
  const waitId = useId();

  async function ask(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setNote(null);
    const result = await callApi<RegisterRelookupRead>(
      'POST',
      registerCheckPath(sellerId),
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      if (result.body.answer !== 'active') setNote(noteOf(result.body));
      else if (result.body.state === 'active') toast.success(t('answer.active'));
      // The seller's edit can withdraw the application, and this button with it.
      else toast.warning(t('answer.changed'));
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const error = relookupErrorOf(result.failure);
    if (RELOAD.includes(error)) {
      toast.error(t(`error.${error}`));
      router.refresh();
    } else {
      setNote({ key: `error.${error}`, tone: 'critical' });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{t('help')}</p>
      {note === null ? null : <Banner tone={note.tone}>{t(note.key)}</Banner>}
      {disabled ? (
        <p id={waitId} className="text-sm text-fg-muted">
          {t('wait')}
        </p>
      ) : null}
      <ActionRow>
        <Button
          variant="secondary"
          loading={pending}
          softDisabled={disabled}
          {...(disabled ? { 'aria-describedby': waitId } : {})}
          onClick={() => void ask()}
        >
          {t('ask')}
        </Button>
      </ActionRow>
    </div>
  );
}
