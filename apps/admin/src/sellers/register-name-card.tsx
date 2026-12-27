'use client';

import { ActionRow, Button, Card, ConfirmAction, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { registerNameRemovePath } from './register-check-types.ts';

/** A message key under `sellers.register-name.error` for each refusal the API names. */
const BY_CODE: Readonly<Record<string, string>> = {
  'review.no-register-name': 'gone',
  'file.decision-in-progress': 'in-progress',
  'conflict.stale': 'changed',
  'file.not-found': 'not-found',
  'access.denied': 'denied',
  'request.csrf': 'csrf',
};

export function removeNameErrorOf(failure: ApiFailure): string {
  return (
    BY_CODE[failure.code] ??
    (failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown')
  );
}

/**
 * The seller's business name came from the official register (ADR-0071 decision 3). When the register
 * withdraws it, everything of this seller that holds it has to go: this deletes it, after a question.
 * Shown only while there is such a name.
 */
export function RegisterNameCard({
  sellerId,
  csrfToken,
  waiting,
  name,
}: {
  readonly sellerId: string;
  readonly csrfToken: string;
  /** An application waits for a decision: it goes back to the seller, because it holds the name. */
  readonly waiting: boolean;
  /** The name, typed to confirm; null when only an older application or a draft holds one. */
  readonly name: string | null;
}) {
  const t = useTranslations('sellers.register-name');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  async function remove(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const result = await callApi<{ readonly submissionWithdrawn: boolean }>(
      'POST',
      registerNameRemovePath(sellerId),
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      const key = removeNameErrorOf(result.failure);
      if (key !== 'gone') {
        setError(t(`error.${key}`));
        return;
      }
      toast.info(t('error.gone'));
    } else {
      toast.success(t(result.body.submissionWithdrawn ? 'done-withdrawn' : 'done'));
    }
    setOpen(false);
    router.refresh();
  }

  return (
    <Card title={t('title')}>
      <p className="text-sm text-fg-muted">{t('body')}</p>
      <ActionRow>
        <Button
          variant="destructive"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
        >
          {t('delete')}
        </Button>
      </ActionRow>
      <ConfirmAction
        open={open}
        level={name === null ? 2 : 3}
        title={name === null ? t('confirm.title') : t('confirm.title-named', { name })}
        body={
          <>
            <p>{t('confirm.body')}</p>
            {waiting ? <p className="mt-2">{t('confirm.waiting')}</p> : null}
          </>
        }
        rowName={name ?? ''}
        typeLabel={t('confirm.type')}
        confirmLabel={t('delete')}
        cancelLabel={t('confirm.cancel')}
        pending={pending}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setOpen(false)}
      />
    </Card>
  );
}
