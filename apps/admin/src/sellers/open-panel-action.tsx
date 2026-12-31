'use client';

import { Banner, Button, Dialog, LinkButton, RadioGroup } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';

/** The two-step action; its code is given for this one seller. */
const OPEN_PANEL_ACTION = 'identity.seller-panel.open';
/** The reasons of the API, in the order of the dialog. */
const REASONS = ['support-request', 'fault-check', 'compliance-check', 'other'] as const;
/** The refusals the dialog words itself; every other one is `failed`. */
const ERRORS: Readonly<Record<string, string>> = {
  'reason.invalid': 'reason-invalid',
  'seller.unknown': 'unknown',
  'seller-panel.not-approved': 'not-approved',
  'seller-panel.no-owner': 'no-owner',
  'seller-panel.too-many': 'too-many',
  'access.denied': 'denied',
};
/** The address works for 60 seconds; the button goes a little earlier, so no late press is refused. */
export const LINK_SECONDS = 55;

/**
 * "Open seller panel" (Login as Seller, SEL-08, ADR-0088): a reason and a two-step code, then a
 * button that opens the seller's panel in a new tab, to look at it only. The address holds a secret
 * that works once: it is never shown, stored or logged. A real button, not a window opened by the
 * page, so a pop-up blocker cannot stop it.
 */
export function OpenPanelAction({
  sellerId,
  storeName,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly storeName: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.open-panel');
  const guarded = useGuardedCall();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const busy = useRef(false);
  const linkRef = useRef<HTMLSpanElement>(null);
  const reasonRef = useRef<HTMLDivElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (url === null) return;
    linkRef.current?.querySelector('a')?.focus();
    const timer = setTimeout(() => {
      setUrl(null);
      setError('link-expired');
    }, LINK_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [url]);
  // The button that had the focus is gone: the one that makes a new address takes it.
  useEffect(() => {
    if (error === 'link-expired') continueRef.current?.focus();
  }, [error]);

  function close() {
    if (busy.current) return;
    setOpen(false);
    setUrl(null);
  }

  async function send() {
    if (busy.current) return;
    if (reason === '') {
      setError('reason-invalid');
      reasonRef.current?.querySelector('input')?.focus();
      return;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    const answer = await guarded<{ readonly url: string }>(
      'POST',
      `identity/admin/sellers/${sellerId}/panel`,
      { reason },
      csrfToken,
      { actionKey: OPEN_PANEL_ACTION, subject: sellerId },
    );
    busy.current = false;
    setPending(false);
    if (answer.ok) {
      setUrl(answer.body.url);
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setError(ERRORS[answer.failure.code] ?? 'failed');
  }

  const reasonMissing = error === 'reason-invalid';
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setReason('');
          setError(null);
          setUrl(null);
          setOpen(true);
        }}
      >
        {t('action')}
      </Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={close}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={close}>
              {t('cancel')}
            </Button>
            {url === null ? (
              <Button
                key="continue"
                ref={continueRef}
                loading={pending}
                onClick={() => void send()}
              >
                {t('continue')}
              </Button>
            ) : (
              <span ref={linkRef} key="open" className="inline-flex">
                <LinkButton
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  // After the browser took the address for the new tab.
                  onClick={() => setTimeout(close, 0)}
                >
                  {t('open')}
                </LinkButton>
              </span>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error === null || reasonMissing ? null : (
            <Banner tone={error === 'link-expired' ? 'attention' : 'critical'}>
              {t(`error.${error}`)}
            </Banner>
          )}
          {url === null ? (
            <>
              <p className="m-0">
                {t.rich('body', { store: storeName, name: (name) => <bdi>{name}</bdi> })}
              </p>
              <div ref={reasonRef}>
                <RadioGroup
                  legend={t('reason')}
                  name="open-panel-reason"
                  value={reason}
                  disabled={pending}
                  options={REASONS.map((value) => ({ value, label: t(`reasons.${value}`) }))}
                  error={reasonMissing ? t('error.reason-invalid') : undefined}
                  onChange={(value) => {
                    setReason(value);
                    if (reasonMissing) setError(null);
                  }}
                />
              </div>
            </>
          ) : (
            <p className="m-0" role="status">
              {t('ready')}
            </p>
          )}
        </div>
      </Dialog>
    </>
  );
}
