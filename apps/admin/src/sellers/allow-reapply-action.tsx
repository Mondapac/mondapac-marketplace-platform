'use client';

import { Banner, Button, Dialog, TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  accessProblemOf,
  SUSPEND_REASON_MAX as REASON_MAX,
  type AccessProblem,
} from './seller-access-card.tsx';

/** The refusals this action words itself; every other one reads as on the access dialog. */
const OWN_ERRORS = ['reason-required', 'reason-invalid', 'wrong-state', 'denied'] as const;

/**
 * "Allow one more application" (sellers ux F18 step 6, dialog D3): a rejected seller that used all
 * its applications may submit once more. The reason is a note for other admins, never for the
 * seller. Shown only to a holder of `identity.seller-access.approve`; the API checks again.
 */
export function AllowReapplyAction({
  sellerId,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.reapply');
  const shared = useTranslations('sellers.access');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<AccessProblem | null>(null);
  const busy = useRef(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const leaving = useRef(false);

  // The button leaves the page once the seller may apply again, and the focus on it would be lost:
  // it moves to the title of the page.
  useEffect(
    () => () => {
      if (!leaving.current || document.activeElement !== document.body) return;
      const title = document.querySelector('h1');
      title?.setAttribute('tabindex', '-1');
      title?.focus();
    },
    [],
  );

  function close() {
    if (pending) return;
    setOpen(false);
    setProblem(null);
  }

  async function send() {
    if (busy.current) return;
    if (reason.trim() === '') {
      setProblem({ key: 'reason-required', reload: false, reasonInvalid: true });
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'POST',
      `identity/admin/sellers/${sellerId}/allow-reapply`,
      { reason: reason.trim() },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      leaving.current = true;
      setOpen(false);
      setReason('');
      toast.success(t('done'));
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(accessProblemOf(result.failure));
  }

  const own = OWN_ERRORS.find((key) => key === problem?.key);
  const problemText =
    problem === null
      ? undefined
      : own === undefined
        ? shared(`error.${problem.key}`)
        : t(`error.${own}`);
  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
      >
        {t('action')}
      </Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={close}
        initialFocus={cancelRef}
        actions={
          <>
            <Button ref={cancelRef} variant="secondary" disabled={pending} onClick={close}>
              {shared('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={pending}
              // A changed state needs a fresh read first; a retry would only be refused again.
              disabled={problem?.reload === true && !pending}
              onClick={() => void send()}
            >
              {t('confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p>{t('body')}</p>
          {problem !== null && !problem.reasonInvalid ? (
            <Banner tone="critical">
              {problemText}
              {problem.reload ? (
                <>
                  {' '}
                  <Button
                    variant="link"
                    onClick={() => {
                      leaving.current = true;
                      router.refresh();
                    }}
                  >
                    {shared('reload')}
                  </Button>
                </>
              ) : null}
            </Banner>
          ) : null}
          <TextAreaField
            name="reason"
            label={t('reason')}
            help={t('reason-help')}
            value={reason}
            rows={4}
            maxLength={REASON_MAX}
            counter={shared('counter', { count: reason.length, max: REASON_MAX })}
            error={problem?.reasonInvalid === true ? problemText : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </Dialog>
    </>
  );
}
