'use client';

import { ConfirmAction, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { EMAILS_PATH } from './types.ts';

/**
 * The emergency return: every edited email goes back to its default at once, without a draft and also while
 * editing is switched off. The number is there to judge by; when it cannot be read the return still works.
 */
export function ReturnAllDialog({
  csrfToken,
  onClose,
  onReturned,
}: {
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReturned: () => void;
}) {
  const t = useTranslations('emails.return-all');
  const guarded = useGuardedCall();
  const [edited, setEdited] = useState<number | 'loading' | 'unknown'>('loading');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    let isGone = false;
    void callApi<{ readonly counts: { readonly edited: number } }>(
      'GET',
      `${EMAILS_PATH}/counts`,
    ).then((read) => {
      if (!isGone) setEdited(read.ok ? read.body.counts.edited : 'unknown');
    });
    return () => {
      isGone = true;
    };
  }, []);

  async function run() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const result = await guarded<{ readonly mails: number }>(
      'POST',
      `${EMAILS_PATH}/return-all`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('done', { count: result.body.mails }));
      onReturned();
      return onClose();
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) return window.location.assign('/session-ended');
    const { code, status } = result.failure;
    setError(
      t(
        code === 'access.denied'
          ? 'error.denied'
          : status === 0 || status >= 500
            ? 'error.unknown'
            : 'error.failed',
      ),
    );
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('title')}
      body={
        <div className="flex flex-col gap-3">
          <p className="m-0">
            {edited === 'loading'
              ? t('counting')
              : edited === 'unknown'
                ? t('unknown')
                : t('count', { count: edited })}
          </p>
          {edited === 0 ? null : (
            <>
              <p className="m-0">{t('at-once')}</p>
              <p className="m-0">{t('keeps')}</p>
              <p className="m-0">{t('translations')}</p>
            </>
          )}
        </div>
      }
      rowName=""
      confirmLabel={t('confirm')}
      cancelLabel={t('cancel')}
      stepUpNote={t('code-next')}
      pending={pending}
      confirmDisabled={edited === 0}
      error={error}
      onConfirm={() => void run()}
      onCancel={onClose}
    />
  );
}
