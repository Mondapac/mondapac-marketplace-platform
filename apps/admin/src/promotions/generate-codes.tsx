'use client';

import { Banner, Button, Dialog, TextField, saveFile, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { ApiFailure } from '../api/client.ts';
import { useStepUpProof } from '../step-up/step-up.tsx';
import { promotionPath } from './types.ts';

type Problem = 'network' | 'denied' | 'disabled' | 'changed' | 'unavailable' | 'generic';
const PROBLEM: Readonly<Record<string, Problem>> = {
  'promotions.disabled': 'disabled',
  'promotions.not-found': 'changed',
  'promotions.invalid-state': 'changed',
  'promotions.unavailable': 'unavailable',
};

async function failureOf(response: Response): Promise<ApiFailure> {
  const body = (await response.json().catch((): unknown => null)) as Partial<ApiFailure> | null;
  return {
    status: response.status,
    code: typeof body?.code === 'string' ? body.code : 'unknown',
    ...(body?.details === undefined ? {} : { details: body.details }),
  };
}

/**
 * Makes more single-use codes and saves them as a CSV file. The answer is the only time the codes
 * exist in the clear, so the file is saved before anything else happens; the page keeps none. A
 * promotion with a large platform budget asks for a fresh two-step code first.
 */
export function GenerateCodesDialog({
  id,
  most,
  csrfToken,
  onClose,
  onMade,
}: {
  readonly id: string;
  /** The most codes this call can make: the Market's batch size and what is left of its total. */
  readonly most: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onMade: () => void;
}) {
  const t = useTranslations('promotions.codes.dialog');
  const tp = useTranslations('promotions');
  const prove = useStepUpProof();
  const [count, setCount] = useState('');
  const [error, setError] = useState<'count' | 'too-many' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const send = (amount: number) =>
    fetch(`/api/${promotionPath(id)}/batch-codes`, {
      method: 'POST',
      headers: {
        accept: 'text/csv, application/json',
        'content-type': 'application/json',
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ count: amount }),
      credentials: 'same-origin',
      cache: 'no-store',
    });

  async function run(amount: number): Promise<void> {
    let response = await send(amount);
    if (!response.ok) {
      let failure = await failureOf(response);
      const proof = await prove(failure, csrfToken);
      if (proof === 'cancelled') return;
      if (proof !== 'not-asked') {
        response = await send(amount);
        if (!response.ok) failure = await failureOf(response);
      }
      if (!response.ok) {
        if (failure.status === 401) window.location.assign('/session-ended');
        else if (failure.code === 'validation.failed') setError('too-many');
        else setProblem(PROBLEM[failure.code] ?? (failure.status === 403 ? 'denied' : 'generic'));
        return;
      }
    }
    const text = await response.text();
    saveFile(
      new Blob([text], { type: 'text/csv;charset=utf-8' }),
      `promotion-codes-${new Date().toISOString().slice(0, 10)}.csv`,
    );
    toast.success(t('done', { count: amount }));
    onMade();
  }

  async function submit() {
    if (inFlight.current) return;
    setProblem(null);
    const amount = /^[0-9]{1,7}$/u.test(count.trim()) ? Number(count.trim()) : 0;
    if (amount < 1 || amount > most) {
      setError('count');
      return;
    }
    setError(null);
    inFlight.current = true;
    setBusy(true);
    try {
      await run(amount);
    } catch {
      setProblem('network');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      title={t('title')}
      onClose={() => (busy ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {tp('dialog.cancel')}
          </Button>
          <Button type="submit" form="generate-codes" loading={busy}>
            {t('action')}
          </Button>
        </>
      }
    >
      <form
        id="generate-codes"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p>{t('body')}</p>
        <TextField
          label={t('label')}
          help={t('help', { max: most })}
          inputMode="numeric"
          autoComplete="off"
          value={count}
          error={error === null ? undefined : t(`error.${error}`, { max: most })}
          onChange={(event) => {
            setCount(event.target.value);
            setError(null);
          }}
        />
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </form>
    </Dialog>
  );
}
